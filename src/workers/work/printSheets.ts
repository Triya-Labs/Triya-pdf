// The sheet PDF (D-97, ADR-039 Amendment 3; spike S39, moved here by M16-08).
// One file whose pages are the sheets of a print job, built in the Work worker
// (rule 1) in three steps:
//
// 1. Flatten (PDFium, ADR-013 decision 6). On the print copy (the document's
//    bytes, unsaved edits and the layer patch for print, as `docs.openCandidate`
//    opens it), each page that will be printed has its printable annotations
//    and form fields burned in with FPDFPage_Flatten(FLAT_PRINT), by the Print
//    what choice; then one full rewrite. Encryption stays as it is. Form fields
//    print with markups on too (1.2.0's band renders dropped them: PDFium's
//    FPDF_ANNOT never draws widgets).
// 2. Sheets (our object layer, ADR-007). Each printed page becomes ONE form
//    XObject (its content, its resources by reference, its crop box as BBox),
//    shared by every sheet that shows it. Each sheet is a new page of the
//    paper's size whose content draws its placements: `q <matrix> cm <clip> re
//    W n <page→display> cm /A Do Q`. Grayscale draws all of a sheet's
//    placements in one isolated transparency group, painted with
//    /BM /Luminosity over white (vector). The catalog's page tree is replaced
//    by the sheets.
// 3. Compact (Print through the viewer, Save as PDF). PDFium writes the file
//    once more in full (one xref section, encryption kept), then
//    `prunePrintReady` drops every object nothing reaches any more (the old
//    pages, their annotations, /AcroForm). The preview and the picture route
//    draw the uncompacted file: the same objects.
//
// An encrypted document stays encrypted with the same keys and permissions:
// new objects are encrypted with their own object keys (as the layer patch
// does). The browser's viewer gets `viewerCopy` instead (no open password).
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { RpcError } from '../../engine/errors';
import { allows } from '../../model/permissions';
import {
  D,
  N,
  PdfName,
  PdfRef,
  PdfStream,
  isDict,
  numOf,
  serialize,
  serializeIndirect,
  type PdfDict,
  type PdfValue,
} from '../../model/pdf/objects';
import { PdfReader, inflateStream } from '../../model/pdf/reader';
import type { StandardCrypt } from '../../model/pdf/security/standard';
import { displayFromUser, type Affine, type Sheet } from '../../model/print/layout';
import { prunePrintReady, PrintReadyFormatError } from '../../model/printReady';
import { fontParts } from '../render/commentFonts/appearance';
import type { FaceStore } from '../render/commentFonts/faces';
import { rawCall } from '../render/pdfium';
import { concatBytes, encodeLatin1, latin1 } from '../render/save/bytes';
import { narrowTail, type ExtraObject } from '../render/save/narrowTail';
import { FPDF_NO_INCREMENTAL, saveWithFlags } from '../render/save/writer';
import { saveBaseOf } from '../render/save/xref';
import type { JobSlice } from './scheduler';
import { drawListSheet, drawNumbers, numberFaces, type LaidList } from './commentList';
import { SheetText, layoutLabels } from './sheetLabels';

const FLAT_PRINT = 1;
const FLATTEN_FAIL = 0;
const FPDF_ANNOT_WIDGET = 20;
const FPDF_ANNOT = 0x01;
const FPDF_REVERSE_BYTE_ORDER = 0x10; // RGBA
const FPDF_PRINTING = 0x800;
const FPDFBitmap_BGRA = 4;
const WHITE = 0xffffffff;

/** Print what: document and markups, document only (form fields print), markups only. */
export type PrintWhat = 'on' | 'off' | 'only';

interface Heap {
  wasmExports: { malloc(n: number): number; free(p: number): void };
  HEAPU8: Uint8Array;
}
const heapOf = (mod: WrappedPdfiumModule): Heap => mod.pdfium as unknown as Heap;

// ------------------------------------------------------------ 1. flatten

/**
 * Burns printable annotations into `pages` of the open copy at `docPtr` (it
 * is changed) and returns a full rewrite. Cancellable between pages; progress
 * counts pages. Throws `print-denied` when the document forbids printing.
 */
export async function flattenForSheets(
  mod: WrappedPdfiumModule,
  docPtr: number,
  pages: readonly number[],
  what: PrintWhat,
  slice: JobSlice,
  progress: (p: { done: number; total: number }) => void,
): Promise<Uint8Array<ArrayBuffer>> {
  // Rule 9: printing, and so the sheets, needs the print permission.
  const security = {
    permissions: rawCall(mod, 'FPDF_GetDocPermissions', docPtr) >>> 0,
    revision: rawCall(mod, 'FPDF_GetSecurityHandlerRevision', docPtr),
  };
  if (!allows(security, 'print'))
    throw new RpcError('print-denied', 'The document does not allow printing');
  const count = rawCall(mod, 'FPDF_GetPageCount', docPtr);
  const list = [...new Set(pages)].filter((i) => i >= 0 && i < count).sort((a, b) => a - b);
  if (list.length === 0) throw new RpcError('page-out-of-range', 'No pages to print');
  let done = 0;
  progress({ done, total: list.length });
  for (const i of list) {
    await slice.checkpoint();
    const page = rawCall(mod, 'FPDF_LoadPage', docPtr, i);
    if (!page) throw new RpcError('page-not-loaded', 'The page could not be loaded');
    try {
      if (what !== 'on') {
        // Off: form fields only (they print with the document). Only: markups without fields.
        for (let k = rawCall(mod, 'FPDFPage_GetAnnotCount', page) - 1; k >= 0; k--) {
          const annot = rawCall(mod, 'FPDFPage_GetAnnot', page, k);
          if (!annot) continue;
          const widget = rawCall(mod, 'FPDFAnnot_GetSubtype', annot) === FPDF_ANNOT_WIDGET;
          rawCall(mod, 'FPDFPage_CloseAnnot', annot);
          if (widget === (what === 'only')) rawCall(mod, 'FPDFPage_RemoveAnnot', page, k);
        }
      }
      if (rawCall(mod, 'FPDFPage_Flatten', page, FLAT_PRINT) === FLATTEN_FAIL)
        throw new RpcError('flatten-failed', 'The page could not be flattened');
    } finally {
      rawCall(mod, 'FPDF_ClosePage', page);
    }
    progress({ done: ++done, total: list.length });
  }
  await slice.checkpoint();
  return saveWithFlags(mod, docPtr, FPDF_NO_INCREMENTAL);
}

// ------------------------------------------------------------ 2. sheets

export interface BuildOptions {
  /** Grayscale: the sheet's placements in a Luminosity group over white. */
  gray: boolean;
  /** Print what = markups only: each page keeps only the flattened markups. */
  markupsOnly: boolean;
  /** Each sheet's label, localized by the caller (tiles, M16-11); null: none. */
  labels?: readonly (string | null)[];
  /** The shipped fonts labels, comment numbers and the comment list are drawn with (none: no text). */
  faces?: FaceStore;
  /** The laid-out comment list a sheet names (M16-12). */
  list?: (id: string) => LaidList | undefined;
  /** The document's password (encrypted files). */
  password?: string | undefined;
  /** The flattened copy already read (kept by the print session). */
  reader?: PdfReader;
  /** Skip step 3: the flattened copy with the sheets appended (preview, pictures). */
  raw?: boolean;
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const s = new Blob([data.slice()]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

const fmt = (n: number): string => {
  const r = Math.round(n * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
};
const mtx = (m: Affine): string => m.map(fmt).join(' ');

/** A page attribute, inherited from the page tree (ISO 32000-1 7.7.3.4). */
async function inherited(r: PdfReader, page: PdfDict, key: string): Promise<PdfValue | undefined> {
  let node: PdfDict | undefined = page;
  for (let depth = 0; node && depth < 64; depth++) {
    const v = node.get(key);
    if (v !== undefined) return v;
    const parent = await r.resolve(node.get('Parent'));
    node = isDict(parent) ? parent : undefined;
  }
  return undefined;
}

async function rectOf(
  r: PdfReader,
  v: PdfValue | undefined,
): Promise<[number, number, number, number] | null> {
  const a = await r.resolve(v);
  if (!Array.isArray(a) || a.length !== 4) return null;
  const n = await Promise.all(a.map((x) => r.resolve(x)));
  if (!n.every((x) => typeof x === 'number')) return null;
  const [x0, y0, x1, y1] = n;
  return [
    Math.min(x0 ?? 0, x1 ?? 0),
    Math.min(y0 ?? 0, y1 ?? 0),
    Math.max(x0 ?? 0, x1 ?? 0),
    Math.max(y0 ?? 0, y1 ?? 0),
  ];
}

/** The text PDFium's flatten appends: `q 1 0 0 1 0 0 cm /FFT… Do Q`. */
const FLAT_STREAM = /^\s*q\s+1 0 0 1 0 0\s+cm\s+\/FFT\w+\s+Do\s+Q\s*$/;

interface PageForm {
  /** The page's own content (null: nothing of it prints, markups only). */
  content: PdfRef | null;
  /** The flattened markups drawn after it (null: none). */
  markups: PdfRef | null;
  toDisplay: Affine;
}

class Writer {
  readonly extra: ExtraObject[] = [];
  private next: number;
  private readonly crypt: StandardCrypt | null;
  constructor(crypt: StandardCrypt | null, max: number) {
    this.crypt = crypt;
    this.next = max;
  }

  alloc(): number {
    return ++this.next;
  }

  put(num: number, value: PdfValue): void {
    const v = this.crypt ? this.crypt.mapStrings(value, num, 0, true) : value;
    this.extra.push({ num, gen: 0, bytes: serializeIndirect(num, 0, v) });
  }

  /** A stream object; `encoded` = data already Flate-compressed (and not encrypted). */
  async putStream(num: number, dict: PdfDict, data: Uint8Array, encoded = false): Promise<void> {
    let z = encoded ? data : await deflate(data);
    if (this.crypt) z = this.crypt.encryptStream(num, 0, z);
    const d = new Map(dict);
    d.delete('DecodeParms');
    d.set('Filter', N('FlateDecode'));
    d.set('Length', z.length);
    const dd = this.crypt ? (this.crypt.mapStrings(d, num, 0, true) as PdfDict) : d;
    this.extra.push({
      num,
      gen: 0,
      bytes: concatBytes([
        encodeLatin1(`${String(num)} 0 obj\n${serialize(dd)}\nstream\n`),
        z,
        encodeLatin1('\nendstream\nendobj'),
      ]),
    });
  }
}

/** Content streams of a page, with the q / Q wrappers PDFium's flatten adds taken off. */
async function contentParts(
  r: PdfReader,
  page: PdfDict,
): Promise<{ own: { ref: PdfRef | null; s: PdfStream }[]; flat: PdfStream | null }> {
  const c = page.get('Contents');
  const arr = await r.resolve(c);
  const refs: PdfValue[] = Array.isArray(arr) ? arr : c === undefined ? [] : [c];
  const list: { ref: PdfRef | null; s: PdfStream }[] = [];
  for (const v of refs) {
    const s = await r.resolve(v);
    if (s instanceof PdfStream) list.push({ ref: v instanceof PdfRef ? v : null, s });
  }
  const text = async (k: number): Promise<string> => {
    const e = list[k];
    return e ? latin1(await r.decode(e.s)) : '';
  };
  let flat: PdfStream | null = null;
  if (list.length >= 2 && FLAT_STREAM.test(await text(list.length - 1))) {
    flat = list.pop()?.s ?? null;
    if (
      list.length >= 2 &&
      (await text(0)).trim() === 'q' &&
      (await text(list.length - 1)).trim() === 'Q'
    ) {
      list.shift();
      list.pop();
    }
  }
  return { own: list, flat };
}

const isPlainFlate = (s: PdfStream): boolean => {
  const f = s.dict.get('Filter');
  const one = Array.isArray(f) ? (f.length === 1 ? f[0] : undefined) : f;
  return one instanceof PdfName && one.name === 'FlateDecode' && !s.dict.has('DecodeParms');
};

/** Reads a flattened copy (our object layer); an encrypted one with its password. */
export async function readFlat(bytes: Uint8Array, password: string | undefined) {
  const reader = await PdfReader.open(
    bytes,
    inflateStream,
    password === undefined ? {} : { password },
  );
  if (reader.encrypted && !reader.crypt)
    throw new RpcError('print-sheets', 'The encrypted document could not be read');
  return reader;
}

/** Steps 2 and 3: the sheet PDF from the flattened copy. Progress counts sheets. */
export async function buildSheetPdf(
  mod: WrappedPdfiumModule,
  flat: Uint8Array,
  sheets: readonly Sheet[],
  o: BuildOptions,
  checkpoint: () => Promise<void> = () => Promise.resolve(),
  progress: (p: { done: number; total: number }) => void = () => undefined,
): Promise<Uint8Array<ArrayBuffer>> {
  const reader = o.reader ?? (await readFlat(flat, o.password));
  const pages = await reader.pages();
  const w = new Writer(reader.crypt, reader.maxObjNum());

  // Forms, one per printed page, made on first use.
  const forms = new Map<number, PageForm>();
  const formOf = async (pi: number): Promise<PageForm> => {
    const hit = forms.get(pi);
    if (hit) return hit;
    const pg = pages[pi];
    if (!pg) throw new RpcError('page-out-of-range', 'No such page');
    const media = (await rectOf(reader, await inherited(reader, pg.dict, 'MediaBox'))) ?? [
      0, 0, 612, 792,
    ];
    const cropRaw = (await rectOf(reader, await inherited(reader, pg.dict, 'CropBox'))) ?? media;
    const crop: [number, number, number, number] = [
      Math.max(cropRaw[0], media[0]),
      Math.max(cropRaw[1], media[1]),
      Math.min(cropRaw[2], media[2]),
      Math.min(cropRaw[3], media[3]),
    ];
    const rotate = numOf(await reader.resolve(await inherited(reader, pg.dict, 'Rotate'))) ?? 0;
    const res = (await inherited(reader, pg.dict, 'Resources')) ?? D({});
    const group = pg.dict.get('Group');
    const base: Record<string, PdfValue> = {
      Type: N('XObject'),
      Subtype: N('Form'),
      BBox: [...crop],
      Resources: res,
      ...(group !== undefined ? { Group: group } : {}),
    };
    const { own, flat: flatPart } = await contentParts(reader, pg.dict);
    let content: PdfRef | null = null;
    if (!o.markupsOnly && own.length) {
      const num = w.alloc();
      const one = own.length === 1 ? own[0] : undefined;
      if (one && isPlainFlate(one.s) && (!reader.crypt || one.ref)) {
        // One Flate stream: its bytes as they are (decrypted with its own key, encrypted with the form's).
        const raw =
          reader.crypt && one.ref
            ? reader.crypt.decryptStream(one.ref.num, one.ref.gen, one.s.raw)
            : one.s.raw;
        await w.putStream(num, D(base), raw, true);
      } else {
        const parts: Uint8Array[] = [];
        for (const p of own) parts.push(await reader.decode(p.s), encodeLatin1('\n'));
        await w.putStream(num, D(base), concatBytes(parts));
      }
      content = new PdfRef(num);
    }
    let markups: PdfRef | null = null;
    if (flatPart) {
      const num = w.alloc();
      await w.putStream(num, D(base), await reader.decode(flatPart));
      markups = new PdfRef(num);
    }
    const f: PageForm = { content, markups, toDisplay: displayFromUser(crop, rotate) };
    forms.set(pi, f);
    return f;
  };

  // Text in a shipped font, one subset per face for the whole file: tile labels (M16-11),
  // the numbers beside comments and the comment list (M16-12).
  const text = new SheetText();
  const labels = o.faces && o.labels ? await layoutLabels(o.faces, sheets, o.labels, text) : null;
  const digits = o.faces ? await numberFaces(o.faces, sheets) : null;
  const fontRefs = new Map<string, PdfRef>();
  const fontsOf = (names: ReadonlySet<string>): PdfDict => {
    const fonts: PdfDict = new Map();
    for (const name of names) {
      let ref = fontRefs.get(name);
      if (!ref) {
        // A face's five objects in a row, the Type0 first; written once every sheet is drawn.
        ref = new PdfRef(w.alloc());
        for (let k = 0; k < 4; k++) w.alloc();
        fontRefs.set(name, ref);
      }
      fonts.set(name, ref);
    }
    return fonts;
  };
  // The sheets' own numbers, known before they are written: the list links to them.
  const pageNums = sheets.map(() => w.alloc());
  const firstSheetOf = new Map<number, number>();
  sheets.forEach((sh, i) => {
    for (const p of sh.placements)
      if (!firstSheetOf.has(p.pageIndex)) firstSheetOf.set(p.pageIndex, i);
  });
  const lum = w.alloc();
  w.put(lum, D({ Type: N('ExtGState'), BM: N('Luminosity') }));
  const pagesRoot = w.alloc();
  const kids: PdfRef[] = [];
  for (let i = 0; i < sheets.length; i++) {
    await checkpoint();
    const sh = sheets[i];
    if (!sh) continue;
    const xo: PdfDict = new Map();
    const draw: string[] = [];
    for (const p of sh.placements) {
      const f = await formOf(p.pageIndex);
      const names: string[] = [];
      if (f.content) {
        xo.set(`A${String(p.pageIndex)}`, f.content);
        names.push(`/A${String(p.pageIndex)} Do`);
      }
      if (f.markups) {
        xo.set(`M${String(p.pageIndex)}`, f.markups);
        names.push(`/M${String(p.pageIndex)} Do`);
      }
      if (!names.length) continue;
      const c = p.clip;
      draw.push(
        `q ${mtx(p.matrix)} cm ${fmt(c.x)} ${fmt(c.y)} ${fmt(c.width)} ${fmt(c.height)} re W n ${mtx(f.toDisplay)} cm ${names.join(' ')} Q`,
      );
    }
    const lines: string[] = [];
    const res: PdfDict = new Map();
    if (o.gray) {
      // One isolated group per sheet, painted with Luminosity over white.
      const g = w.alloc();
      await w.putStream(
        g,
        D({
          Type: N('XObject'),
          Subtype: N('Form'),
          BBox: [0, 0, sh.width, sh.height],
          Group: D({ S: N('Transparency'), I: true, CS: N('DeviceRGB') }),
          Resources: D({ XObject: xo }),
        }),
        encodeLatin1(draw.join('\n')),
      );
      lines.push(`q 1 g 0 0 ${fmt(sh.width)} ${fmt(sh.height)} re f Q`, 'q /Lum gs /G Do Q');
      res.set('XObject', D({ G: new PdfRef(g) }));
      res.set('ExtGState', D({ Lum: new PdfRef(lum) }));
    } else {
      lines.push(...draw);
      res.set('XObject', xo);
    }
    if (sh.borders.length)
      lines.push(
        `q 0 G 0.5 w ${sh.borders.map((b) => `${fmt(b.x)} ${fmt(b.y)} ${fmt(b.width)} ${fmt(b.height)} re`).join(' ')} S Q`,
      );
    if (sh.cutMarks.length)
      lines.push(
        `q 0 G 0.4 w ${sh.cutMarks.map((l) => `${fmt(l[0])} ${fmt(l[1])} m ${fmt(l[2])} ${fmt(l[3])} l`).join(' ')} S Q`,
      );
    const used = new Set<string>();
    const label = labels?.[i];
    if (label) {
      lines.push(label.ops);
      for (const name of label.fonts) used.add(name);
    }
    if (digits && sh.numbers?.length)
      lines.push(drawNumbers(sh.numbers, digits, o.gray, text, used));
    // A sheet of the comment list: its text, and each number a link to the sheet of its page.
    const annots: PdfRef[] = [];
    if (sh.list) {
      const laid = o.list?.(sh.list.id)?.sheets[sh.list.index];
      if (!laid) throw new RpcError('print-sheets', 'The comment list is not laid out');
      lines.push(drawListSheet(laid, text, used));
      for (const link of laid.links) {
        const target = pageNums[firstSheetOf.get(link.page) ?? -1];
        if (target === undefined) continue;
        const num = w.alloc();
        w.put(
          num,
          D({
            Type: N('Annot'),
            Subtype: N('Link'),
            Rect: link.rect.map((v) => Math.round(v * 100) / 100),
            Border: [0, 0, 0],
            Dest: [new PdfRef(target), N('Fit')],
          }),
        );
        annots.push(new PdfRef(num));
      }
    }
    if (used.size) res.set('Font', fontsOf(used));
    const contentNum = w.alloc();
    await w.putStream(contentNum, new Map(), encodeLatin1(lines.join('\n')));
    const pageNum = pageNums[i] ?? w.alloc();
    w.put(
      pageNum,
      D({
        Type: N('Page'),
        Parent: new PdfRef(pagesRoot),
        MediaBox: [0, 0, sh.width, sh.height],
        Resources: res,
        Contents: new PdfRef(contentNum),
        ...(annots.length ? { Annots: annots } : {}),
        ...(o.gray ? { Group: D({ S: N('Transparency'), CS: N('DeviceRGB') }) } : {}),
      }),
    );
    kids.push(new PdfRef(pageNum));
    progress({ done: i + 1, total: sheets.length });
  }
  for (const [face, used] of text.usage) {
    const ref = fontRefs.get(text.names.get(face) ?? '');
    if (!ref || !used.size || !text.sub) continue;
    const f = fontParts(face, used, ref.num, text.sub, { italic: false });
    for (const part of f.parts)
      if (part.data) await w.putStream(part.num, part.dict, part.data, true);
      else w.put(part.num, part.dict);
  }
  w.put(pagesRoot, D({ Type: N('Pages'), Kids: kids, Count: kids.length }));
  // The catalog: the sheets; layers (as shown, from the print patch), language and output intents kept.
  const rootRef = reader.trailer.get('Root');
  const cat = await reader.resolve(rootRef);
  if (!(rootRef instanceof PdfRef) || !isDict(cat))
    throw new RpcError('print-sheets', 'No catalog');
  const keep: PdfDict = D({ Type: N('Catalog'), Pages: new PdfRef(pagesRoot) });
  for (const k of ['OCProperties', 'Lang', 'OutputIntents']) {
    const v = cat.get(k);
    if (v !== undefined) keep.set(k, v);
  }
  w.put(rootRef.num, keep);

  await checkpoint();
  w.extra.sort((a, b) => a.num - b.num);
  const tail = narrowTail(saveBaseOf(flat), flat, flat.length, [], {
    extra: w.extra,
    onlyExtra: true,
  }).tail;
  const whole = concatBytes([flat, tail]);
  if (o.raw) return whole;
  const compacted = compact(mod, whole, o.password ?? '');
  try {
    return prunePrintReady(compacted).bytes;
  } catch (err) {
    if (err instanceof PrintReadyFormatError)
      throw new RpcError('print-ready-format', 'The sheet file could not be finished');
    throw err;
  }
}

// ------------------------------------------------------------ 3. files

/** A PDF opened from bytes copied into the WASM heap; `close` frees both. */
export interface MemDoc {
  doc: number;
  close(): void;
}

export function openMem(mod: WrappedPdfiumModule, bytes: Uint8Array, password: string): MemDoc {
  const heap = heapOf(mod);
  const p = heap.wasmExports.malloc(bytes.length);
  heap.HEAPU8.set(bytes, p);
  const doc = rawCall(mod, 'FPDF_LoadMemDocument', p, bytes.length, password);
  if (!doc) {
    heap.wasmExports.free(p);
    throw new RpcError('print-sheets', 'The sheet file could not be opened');
  }
  return {
    doc,
    close: () => {
      rawCall(mod, 'FPDF_CloseDocument', doc);
      heap.wasmExports.free(p);
    },
  };
}

/** Opens bytes in PDFium and writes them once more in full (`flags`), then closes. */
export function compact(
  mod: WrappedPdfiumModule,
  bytes: Uint8Array,
  password: string,
  flags = FPDF_NO_INCREMENTAL,
): Uint8Array<ArrayBuffer> {
  const m = openMem(mod, bytes, password);
  try {
    return saveWithFlags(mod, m.doc, flags);
  } finally {
    m.close();
  }
}

/**
 * The copy the browser's viewer prints (hidden frame) of a sheet PDF with an
 * open password: the viewer cannot be given the password, and 1.2.0's hidden
 * "Password required" prompt made that print fail. The copy drops ONLY the
 * open password: it is encrypted again with an empty open password, a random
 * owner password and the same permission flags, so the viewer still honours
 * every restriction (rule 9). It lives in memory only; Save as PDF keeps the
 * file's own security.
 */
export function viewerCopy(
  mod: WrappedPdfiumModule,
  bytes: Uint8Array,
  password: string,
): Uint8Array<ArrayBuffer> {
  const m = openMem(mod, bytes, password);
  try {
    const flags = rawCall(mod, 'FPDF_GetDocPermissions', m.doc) >>> 0;
    const owner = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('');
    if (!rawCall(mod, 'EPDF_SetEncryption', m.doc, '', owner, flags))
      throw new RpcError('print-sheets', 'The viewer copy could not be encrypted');
    return saveWithFlags(mod, m.doc, FPDF_NO_INCREMENTAL);
  } finally {
    m.close();
  }
}

// ------------------------------------------------------------ pictures

/**
 * Rows `top` … `top + rows` of sheet `index` of an open sheet PDF, drawn at
 * `scale` pixels per point as it prints (FPDF_PRINTING), RGBA on white. The
 * preview draws a whole sheet; Print as image draws it in bands.
 */
export function renderSheetRows(
  mod: WrappedPdfiumModule,
  doc: number,
  index: number,
  scale: number,
  top: number,
  rows: number,
): { data: Uint8ClampedArray<ArrayBuffer>; width: number; height: number } {
  const page = rawCall(mod, 'FPDF_LoadPage', doc, index);
  if (!page) throw new RpcError('page-not-loaded', 'The sheet could not be loaded');
  try {
    const pw = rawCall(mod, 'FPDF_GetPageWidthF', page);
    const ph = rawCall(mod, 'FPDF_GetPageHeightF', page);
    const width = Math.max(1, Math.round(pw * scale));
    const height = Math.max(1, Math.round(ph * scale));
    const bmp = rawCall(mod, 'FPDFBitmap_CreateEx', width, rows, FPDFBitmap_BGRA, 0, 0);
    if (!bmp) throw new RpcError('print-memory', 'The sheet is too large to print');
    try {
      rawCall(mod, 'FPDFBitmap_FillRect', bmp, 0, 0, width, rows, WHITE);
      rawCall(
        mod,
        'FPDF_RenderPageBitmap',
        bmp,
        page,
        0,
        -top,
        width,
        height,
        0,
        FPDF_ANNOT | FPDF_PRINTING | FPDF_REVERSE_BYTE_ORDER,
      );
      const buf = rawCall(mod, 'FPDFBitmap_GetBuffer', bmp);
      const stride = rawCall(mod, 'FPDFBitmap_GetStride', bmp);
      // HEAPU8 is read after the render (the heap may have grown).
      const heap = heapOf(mod).HEAPU8;
      const out = new Uint8ClampedArray(width * rows * 4);
      for (let y = 0; y < rows; y++)
        out.set(heap.subarray(buf + y * stride, buf + y * stride + width * 4), y * width * 4);
      for (let i = 3; i < out.length; i += 4) out[i] = 255;
      return { data: out, width, height: rows };
    } finally {
      rawCall(mod, 'FPDFBitmap_Destroy', bmp);
    }
  } finally {
    rawCall(mod, 'FPDF_ClosePage', page);
  }
}
