// Fit Box by Text Content (M16-05, D-94, ADR-039) on the Render side: how a
// text comment's text is wrapped now, measured where it is drawn (D-52), and
// the width and height its text area needs to keep that wrap.
//
// - A library font: our own layout (commentFonts/layout.ts), the code that
//   draws it, with the line height of the editor (1.18).
// - A standard font (Helvetica, Times, Courier): PDFium's own layout, read
//   back from the appearance PDFium writes for the same text in a scratch
//   text box, upright, with no border, in a scratch document of this worker
//   (never the user's): a turned or bordered box wraps at its text width just
//   the same. PDFium breaks a line where its text and the space after it no
//   longer fit, so a wrapped line needs that space too (`fitWidth`).
import type { PdfiumNative } from '@embedpdf/engines/pdfium';
import {
  PdfAnnotationSubtype,
  type PdfDocumentObject,
  type PdfFreeTextAnnoObject,
  type PdfPageObject,
} from '@embedpdf/models';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { libraryFamily, standardStyle } from '../../model/fonts/library';
import { fitWidth, type FitLine } from '../../model/textBoxFit';
import { LINE_HEIGHT } from './commentFonts/apply';
import type { FaceStore } from './commentFonts/faces';
import { layout } from './commentFonts/layout';
import { acquirePage, rawCall, withWideString } from './pdfium';

/** What the main thread sends for one text comment. */
export interface TextFitSpec {
  id: string;
  contents: string;
  fontSize: number;
  /** PdfStandardFont: the face, and bold and italic of a library font. */
  fontFamily: number;
  /** A library family's id ('' for a standard font). */
  libraryFont: string;
  /** The width its text wraps at now (points). */
  innerWidth: number;
}

/** The text area it needs; null for a comment with no text to fit. */
export interface TextFitResult {
  id: string;
  /** null: no narrower width keeps the wrap (the width stays). */
  width: number | null;
  height: number;
  lines: number;
}

/** Space advance of the standard faces, in em (Courier 600, Helvetica 278, Times 250 per 1000). */
function spaceEm(font: number): number {
  if (font >= 0 && font <= 3) return 0.6;
  if (font >= 8 && font <= 11) return 0.25;
  return 0.278;
}

const SCRATCH_ID = 'triya-text-fit';
/** Room for any text box: the scratch page and box are this tall. */
const SCRATCH_SIZE = 14400;
const SCRATCH_ANNOT = 'triya-text-fit-box';

/** A one-page PDF the worker opens for itself (never saved, never shown). */
function scratchPdf(): Uint8Array {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${String(SCRATCH_SIZE)} ${String(SCRATCH_SIZE)}] >>`,
  ];
  let out = '%PDF-1.7\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${String(i + 1)} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R >>\nstartxref\n${String(xref)}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

interface Heap {
  wasmExports: { malloc(n: number): number; free(p: number): void };
  HEAPF32: Float32Array;
  HEAPF64: Float64Array;
}

interface Measured {
  lines: FitLine[];
  /** From the text area's top to the last line's bottom. */
  height: number;
}

export class TextFitter {
  private scratch: Promise<{ doc: PdfDocumentObject; page: PdfPageObject }> | null = null;

  private readonly mod: WrappedPdfiumModule;
  private readonly native: PdfiumNative;
  private readonly faces: FaceStore;

  constructor(mod: WrappedPdfiumModule, native: PdfiumNative, faces: FaceStore) {
    this.mod = mod;
    this.native = native;
    this.faces = faces;
  }

  async measure(spec: TextFitSpec): Promise<TextFitResult | null> {
    const text = spec.contents;
    if (!text.trim() || !(spec.fontSize > 0) || !(spec.innerWidth > 0)) return null;
    const family = libraryFamily(spec.libraryFont || undefined);
    if (family?.group) {
      const { bold, italic } = standardStyle(spec.fontFamily);
      const faces = await this.faces.prepare(family, bold, italic, text);
      const at = (w: number) => layout(text, faces.primary, faces.fallbacks, spec.fontSize, w);
      const now = at(spec.innerWidth).map((l) => ({ text: l.text, width: l.width }));
      return {
        id: spec.id,
        width: fitWidth(now, (w) => at(w).map((l) => l.text), 0),
        height: now.length * LINE_HEIGHT * spec.fontSize,
        lines: now.length,
      };
    }
    const s = await this.scratchPage();
    const at = (w: number): Measured => this.standard(s.doc, s.page, spec, w);
    const now = at(spec.innerWidth);
    if (now.lines.length === 0) return null;
    return {
      id: spec.id,
      width: fitWidth(
        now.lines,
        (w) => at(w).lines.map((l) => l.text),
        spaceEm(spec.fontFamily) * spec.fontSize,
      ),
      height: now.height,
      lines: now.lines.length,
    };
  }

  private scratchPage(): Promise<{ doc: PdfDocumentObject; page: PdfPageObject }> {
    this.scratch ??= this.native
      .openDocumentBuffer({ id: SCRATCH_ID, content: scratchPdf().buffer as ArrayBuffer }, {})
      .toPromise()
      .then((doc) => {
        const page = doc.pages[0];
        if (!page) throw new Error('scratch page');
        return { doc, page };
      });
    this.scratch.catch(() => {
      this.scratch = null;
    });
    return this.scratch;
  }

  /** The text as PDFium wraps it at `width` in a standard font: its lines, and their height. */
  private standard(
    doc: PdfDocumentObject,
    page: PdfPageObject,
    spec: TextFitSpec,
    width: number,
  ): Measured {
    const box: PdfFreeTextAnnoObject = {
      id: SCRATCH_ANNOT,
      type: PdfAnnotationSubtype.FREETEXT,
      pageIndex: 0,
      rect: { origin: { x: 0, y: 0 }, size: { width, height: SCRATCH_SIZE } },
      contents: spec.contents,
      fontFamily: spec.fontFamily,
      fontSize: spec.fontSize,
      fontColor: '#000000',
      strokeColor: '#000000',
      strokeWidth: 0,
      opacity: 1,
      textAlign: 0,
      verticalAlign: 0,
    } as unknown as PdfFreeTextAnnoObject;
    // Synchronous in the executor (PdfTaskHelper resolves at once).
    const done = { made: false };
    this.native.createPageAnnotation(doc, page, box).wait(
      () => {
        done.made = true;
      },
      () => undefined,
    );
    if (!done.made) return { lines: [], height: 0 };
    try {
      return this.readLines();
    } finally {
      this.native.removePageAnnotation(doc, page, box).wait(
        () => undefined,
        () => undefined,
      );
    }
  }

  /** The scratch box's lines from PDFium's text page of its appearance. */
  private readLines(): Measured {
    const m = this.mod;
    const ref = acquirePage(this.native, SCRATCH_ID, 0);
    try {
      const annot = withWideString(m, SCRATCH_ANNOT, (p) =>
        rawCall(m, 'EPDFPage_GetAnnotByName', ref.pagePtr, p),
      );
      if (!annot) return { lines: [], height: 0 };
      try {
        const ex = rawCall(m, 'EPDFAnnot_ExportAppearanceAsDocument', annot);
        if (!ex) return { lines: [], height: 0 };
        try {
          return textLines(m, ex);
        } finally {
          rawCall(m, 'FPDF_CloseDocument', ex);
        }
      } finally {
        rawCall(m, 'FPDFPage_CloseAnnot', annot);
      }
    } finally {
      ref.release();
    }
  }
}

/** Lines of the exported appearance's one page (upright, no border): text, width and height. */
function textLines(m: WrappedPdfiumModule, ex: number): Measured {
  const page = rawCall(m, 'FPDF_LoadPage', ex, 0);
  if (!page) return { lines: [], height: 0 };
  const top = rawCall(m, 'FPDF_GetPageHeightF', page);
  const tp = rawCall(m, 'FPDFText_LoadPage', page);
  const heap = m.pdfium as unknown as Heap;
  const buf = heap.wasmExports.malloc(32);
  try {
    if (!tp) return { lines: [], height: 0 };
    const n = rawCall(m, 'FPDFText_CountChars', tp);
    const rows: { y: number; text: string; left: number; right: number; bottom: number }[] = [];
    for (let i = 0; i < n; i++) {
      const u = rawCall(m, 'FPDFText_GetUnicode', tp, i);
      // PDFium's own line ends (\r\n) between the lines it laid out.
      if (u === 13 || u === 10) continue;
      if (!rawCall(m, 'FPDFText_GetCharOrigin', tp, i, buf, buf + 8)) continue;
      const y = Math.round((heap.HEAPF64[(buf >> 3) + 1] ?? 0) * 100) / 100;
      if (!rawCall(m, 'FPDFText_GetLooseCharBox', tp, i, buf)) continue;
      const f = (k: number): number => heap.HEAPF32[(buf >> 2) + k] ?? 0;
      const [l, , r, b] = [f(0), f(1), f(2), f(3)];
      const ch = String.fromCodePoint(u);
      let row = rows.find((x) => Math.abs(x.y - y) < 0.05);
      if (!row) {
        row = { y, text: '', left: Infinity, right: -Infinity, bottom: Infinity };
        rows.push(row);
      }
      row.text += ch;
      row.bottom = Math.min(row.bottom, b);
      if (ch.trim()) {
        row.left = Math.min(row.left, l);
        row.right = Math.max(row.right, r);
      }
    }
    rows.sort((p, q) => q.y - p.y);
    const lines = rows.map((x) => ({
      text: x.text.trimEnd(),
      // From the text area's left edge (no border: x 0), leading spaces included.
      width: x.right > x.left ? Math.max(0, x.right) : 0,
    }));
    const lowest = rows.reduce((lo, x) => Math.min(lo, x.bottom), top);
    return { lines, height: Math.max(0, top - lowest) };
  } finally {
    heap.wasmExports.free(buf);
    if (tp) rawCall(m, 'FPDFText_ClosePage', tp);
    rawCall(m, 'FPDF_ClosePage', page);
  }
}
