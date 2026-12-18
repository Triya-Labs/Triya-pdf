// M16-08 (D-97, ADR-039 Amendment 3): the sheet PDF on real PDFium, as the
// Work worker builds it. Flatten by Print what (form fields print with
// markups on: the 1.2.0 bug), one form per page on its sheets, grayscale, the
// document's security kept, the viewer's copy without the open password, and
// the print-ready copy (Match page size, actual size) as before.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PdfiumNative } from '@embedpdf/engines/pdfium';
import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import { beforeAll, describe, expect, it } from 'vitest';
import { hasQpdf, qpdfEncrypt } from '../../e2e/fixtures/encrypted';
import { fullFormPdf, printPdf } from '../../e2e/fixtures/generate';
import { isDict, type PdfValue } from '../../src/model/pdf/objects';
import { PdfReader } from '../../src/model/pdf/reader';
import { PAPERS, layoutSheets, type LayoutOptions } from '../../src/model/print/layout';
import { prunePrintReady, PrintReadyFormatError, removeKey } from '../../src/model/printReady';
import { docPtrOf, rawCall } from '../../src/workers/render/pdfium';
import {
  buildSheetPdf,
  flattenForSheets,
  openMem,
  renderSheetRows,
  viewerCopy,
  type PrintWhat,
} from '../../src/workers/work/printSheets';

const require = createRequire(import.meta.url);
let mod: WrappedPdfiumModule;
let native: PdfiumNative;
let seq = 0;

beforeAll(async () => {
  mod = await init({ wasmBinary: readFileSync(require.resolve('@embedpdf/pdfium/pdfium.wasm')) });
  native = new PdfiumNative(mod, { fontFallback: null });
});

const slice = { checkpoint: () => Promise.resolve(), signal: new AbortController().signal };
const text = (u: Uint8Array) => Buffer.from(u).toString('latin1');

const MATCH: LayoutOptions = {
  paper: 'match',
  orientation: 'auto',
  margins: { top: 0, right: 0, bottom: 0, left: 0 },
  handling: { mode: 'size', size: 'actual' },
  autoRotate: true,
  autoCentre: true,
};
const A4_FIT: LayoutOptions = {
  ...MATCH,
  paper: PAPERS.A4,
  handling: { mode: 'size', size: 'fit' },
};

/** Flattens the pages of `bytes` by `what` and builds the sheets (as Save as PDF does). */
async function sheetPdf(
  bytes: Uint8Array,
  layout: LayoutOptions,
  what: PrintWhat = 'on',
  o: { gray?: boolean; password?: string; raw?: boolean } = {},
) {
  const doc = await native
    .openDocumentBuffer(
      { id: `d${String(++seq)}`, content: bytes.slice().buffer },
      o.password ? { password: o.password } : {},
    )
    .toPromise();
  const ptr = docPtrOf(native, doc.id);
  const sizes = doc.pages.map((p) => ({ pageIndex: p.index, ...p.size }));
  const steps: number[] = [];
  try {
    const flat = await flattenForSheets(
      mod,
      ptr,
      sizes.map((p) => p.pageIndex),
      what,
      slice,
      (p) => steps.push(p.done),
    );
    const sheets = layoutSheets(sizes, layout);
    const out = await buildSheetPdf(mod, flat, sheets, {
      gray: o.gray ?? false,
      markupsOnly: what === 'only',
      password: o.password,
      raw: o.raw ?? false,
    });
    return { out, sheets, steps };
  } finally {
    await native.closeDocument(doc).toPromise();
  }
}

/** Sheet `i` of a sheet PDF as it prints, RGBA at 1 px per point. */
function printed(bytes: Uint8Array, i = 0, password = '') {
  const m = openMem(mod, bytes, password);
  try {
    const page = rawCall(mod, 'FPDF_LoadPage', m.doc, i);
    const h = Math.round(rawCall(mod, 'FPDF_GetPageHeightF', page));
    rawCall(mod, 'FPDF_ClosePage', page);
    const r = renderSheetRows(mod, m.doc, i, 1, 0, h);
    return {
      ...r,
      at: (x: number, y: number) => [
        ...r.data.subarray((y * r.width + x) * 4, (y * r.width + x) * 4 + 4),
      ],
      /** Dark pixels in a box (points from the top left). */
      ink: (x0: number, y0: number, x1: number, y1: number) => {
        let n = 0;
        for (let y = y0; y < y1; y++)
          for (let x = x0; x < x1; x++) {
            const k = (y * r.width + x) * 4;
            if ((r.data[k] ?? 255) < 128 && (r.data[k + 1] ?? 255) < 128) n++;
          }
        return n;
      },
    };
  } finally {
    m.close();
  }
}

/** Annotations per sheet and the form type of a file. */
function facts(bytes: Uint8Array, password = '') {
  const m = openMem(mod, bytes, password);
  try {
    const n = rawCall(mod, 'FPDF_GetPageCount', m.doc);
    const annots: number[] = [];
    for (let i = 0; i < n; i++) {
      const page = rawCall(mod, 'FPDF_LoadPage', m.doc, i);
      annots.push(rawCall(mod, 'FPDFPage_GetAnnotCount', page));
      rawCall(mod, 'FPDF_ClosePage', page);
    }
    return {
      sheets: n,
      annots,
      formType: rawCall(mod, 'FPDF_GetFormType', m.doc),
      permissions: rawCall(mod, 'FPDF_GetDocPermissions', m.doc) >>> 0,
    };
  } finally {
    m.close();
  }
}

/**
 * Indexes of pages with no /Resources, on the page or a /Pages ancestor. The
 * key is required (ISO 32000-1 Table 30); qpdf 12's --check warns without it.
 */
async function pagesWithoutResources(bytes: Uint8Array): Promise<number[]> {
  const reader = await PdfReader.open(bytes);
  const out: number[] = [];
  for (const [i, { dict }] of (await reader.pages()).entries()) {
    let node: PdfValue | undefined = dict;
    for (let depth = 0; isDict(node) && !node.has('Resources') && depth < 64; depth++)
      node = await reader.resolve(node.get('Parent'));
    if (!isDict(node) || !node.has('Resources')) out.push(i);
  }
  return out;
}

function qpdfCheck(bytes: Uint8Array, password?: string): number | null {
  if (!hasQpdf()) return null;
  const dir = mkdtempSync(join(tmpdir(), 'pdftools-pr-'));
  const f = join(dir, 'out.pdf');
  writeFileSync(f, bytes);
  const args = password ? [`--password=${password}`, '--check', f] : ['--check', f];
  return spawnSync('qpdf', args).status;
}

const RED = [255, 0, 0, 255];
const BLACK = [0, 0, 0, 255];
const WHITE = [255, 255, 255, 255];

describe('sheet PDF', () => {
  it('a filled form prints its fields with Document and markups (the 1.2.0 bug), vector, no form left', async () => {
    const { out, steps } = await sheetPdf(fullFormPdf(), MATCH, 'on');
    expect(steps).toEqual([0, 1]);
    expect(facts(out)).toMatchObject({ sheets: 1, annots: [0], formType: 0 });
    expect(text(out)).not.toContain('/AcroForm');
    expect(text(out)).not.toContain('(Initial)'); // the field objects are gone, burned in
    expect(text(out)).not.toMatch(/\/Subtype\s*\/Image/);
    // The "name" field's value (x 62–120, y 118–142 from the top) and the page heading print.
    const p = printed(out);
    expect(p.ink(62, 120, 120, 140)).toBeGreaterThan(20);
    expect(p.ink(60, 36, 300, 56)).toBeGreaterThan(50);
    expect(await pagesWithoutResources(out)).toEqual([]);
    expect(qpdfCheck(out)).toBe(hasQpdf() ? 0 : null);
  });

  it('Print what: markups only drop the page and the fields; document only drops the markups', async () => {
    const on = printed((await sheetPdf(printPdf(), MATCH, 'on')).out);
    expect(on.at(100, 90)).toEqual(RED); // printable square
    expect(on.at(450, 740)).toEqual(WHITE); // screen-only square: never printed
    expect(on.at(100, 220)).toEqual(BLACK);
    const off = printed((await sheetPdf(printPdf(), MATCH, 'off')).out);
    expect(off.at(100, 90)).toEqual(WHITE);
    expect(off.at(100, 220)).toEqual(BLACK);
    const only = printed((await sheetPdf(printPdf(), MATCH, 'only')).out);
    expect(only.at(100, 90)).toEqual(RED);
    expect(only.at(100, 220)).toEqual(WHITE);
    const fields = printed((await sheetPdf(fullFormPdf(), MATCH, 'only')).out);
    expect(fields.ink(62, 120, 120, 140)).toBe(0);
  });

  it('Match page size at actual size is the print-ready copy: each page its own size, turned pages as shown', async () => {
    const { out, sheets } = await sheetPdf(printPdf(), MATCH);
    expect(sheets.map((s) => [s.width, s.height])).toEqual([
      [595, 842],
      [842, 595],
      [842, 595],
    ]);
    expect(facts(out).sheets).toBe(3);
    // Page 3 (/Rotate 90): its black square (x 50–150, y 50–150 stored) lands top left as shown.
    expect(printed(out, 2).at(100, 100)).toEqual(BLACK);
    expect(qpdfCheck(out)).toBe(hasQpdf() ? 0 : null);
  });

  it('grayscale keeps vector and prints no colour', async () => {
    const { out } = await sheetPdf(printPdf(), A4_FIT, 'on', { gray: true });
    expect(text(out)).toMatch(/\/BM\s*\/Luminosity/);
    const p = printed(out);
    let colour = 0;
    for (let i = 0; i < p.data.length; i += 4)
      if (p.data[i] !== p.data[i + 1] || p.data[i + 1] !== p.data[i + 2]) colour++;
    expect(colour).toBe(0);
    expect(p.at(100, 90)).not.toEqual(WHITE); // the red square is there, in gray
  });

  it.runIf(hasQpdf())(
    'an open password: the saved file keeps it; the viewer copy opens without it and keeps the restrictions (rule 9)',
    async () => {
      const src = qpdfEncrypt(printPdf(), 'u', 'o', ['256', '--modify=none', '--extract=n']);
      const { out } = await sheetPdf(src, A4_FIT, 'on', { password: 'u' });
      expect(text(out)).toContain('/Encrypt');
      expect(() => openMem(mod, out, '')).toThrow();
      const saved = facts(out, 'u');
      expect(saved.sheets).toBe(3);
      expect(qpdfCheck(out, 'u')).toBe(0);
      const viewer = viewerCopy(mod, out, 'u');
      const v = facts(viewer, '');
      expect(v.sheets).toBe(3);
      expect(v.permissions).toBe(saved.permissions);
      expect(printed(viewer).at(100, 220)).not.toEqual(WHITE);
    },
  );

  it.runIf(hasQpdf())('print denied: refused (rule 9)', async () => {
    const src = qpdfEncrypt(fullFormPdf(), 'u', 'o', ['256', '--print=none']);
    await expect(sheetPdf(src, MATCH, 'on', { password: 'u' })).rejects.toMatchObject({
      code: 'print-denied',
    });
  });

  it.runIf(hasQpdf())('a source with object streams and an xref stream', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pdftools-os-'));
    writeFileSync(join(dir, 'in.pdf'), fullFormPdf());
    spawnSync('qpdf', ['--object-streams=generate', join(dir, 'in.pdf'), join(dir, 'os.pdf')]);
    const src = new Uint8Array(readFileSync(join(dir, 'os.pdf')));
    expect(text(src)).toContain('/ObjStm');
    const { out } = await sheetPdf(src, A4_FIT);
    expect(facts(out)).toMatchObject({ sheets: 1, annots: [0], formType: 0 });
    expect(qpdfCheck(out)).toBe(0);
  });
});

describe('prunePrintReady', () => {
  const pdf = (objs: string[], trailer = '/Root 1 0 R'): Uint8Array => {
    let body = '%PDF-1.7\n';
    const offs: number[] = [];
    objs.forEach((o, i) => {
      offs.push(body.length);
      body += `${String(i + 1)} 0 obj\n${o}\nendobj\n`;
    });
    const xref = body.length;
    body += `xref\n0 ${String(objs.length + 1)}\n0000000000 65535 f\r\n`;
    for (const o of offs) body += `${String(o).padStart(10, '0')} 00000 n\r\n`;
    body += `trailer\n<< /Size ${String(objs.length + 1)} ${trailer} >>\nstartxref\n${String(xref)}\n%%EOF\n`;
    return Buffer.from(body, 'latin1');
  };

  it('drops /AcroForm (a reference) and what only it reached; keeps streams verbatim', async () => {
    const src = pdf([
      '<< /Type /Catalog /Pages 2 0 R /AcroForm 4 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 99 99] /Resources << >> /Contents 6 0 R >>',
      '<< /Fields [5 0 R] >>',
      '<< /T (secret) >>',
      '<< /Length 13 >>\nstream\n(7 0 R) Tj xx\nendstream',
      '<< /Unused true >>',
    ]);
    const { bytes, dropped } = prunePrintReady(src);
    const t = text(bytes);
    expect(dropped).toBe(3);
    expect(t).not.toContain('AcroForm');
    expect(t).not.toContain('secret');
    expect(t).not.toContain('Unused'); // "7 0 R" inside stream data is not a reference
    expect(t).toContain('(7 0 R) Tj xx');
    expect(t).toMatch(/xref\n0 8\n/);
    expect(await pagesWithoutResources(bytes)).toEqual([]);
    if (hasQpdf()) expect(qpdfCheck(bytes)).toBe(0);
  });

  it('drops an inline /AcroForm dictionary and keeps /Info', () => {
    const src = pdf(
      [
        '<< /Type /Catalog /AcroForm << /Fields [3 0 R] /DR << /Font << >> >> >> /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [] /Count 0 >>',
        '<< /T (x) >>',
        '<< /Title (kept) >>',
      ],
      '/Root 1 0 R /Info 4 0 R',
    );
    const t = text(prunePrintReady(src).bytes);
    expect(t).toContain('/Pages 2 0 R');
    expect(t).toContain('(kept)');
    expect(t).not.toContain('/T (x)');
  });

  it('removeKey handles references, dictionaries, arrays and tokens', () => {
    expect(removeKey('<< /A 1 0 R /B 2 >>', 'A')).toBe('<<   /B 2 >>');
    expect(removeKey('<< /A << /X (>>) >> /B 2 >>', 'A')).toBe('<<   /B 2 >>');
    expect(removeKey('<< /A [1 [2]] /B 2 >>', 'A')).toBe('<<   /B 2 >>');
    expect(removeKey('<< /A true /B 2 >>', 'A')).toBe('<<   /B 2 >>');
    expect(removeKey('<< /AB 1 >>', 'A')).toBe('<< /AB 1 >>');
  });

  it('refuses files it does not understand', () => {
    expect(() => prunePrintReady(Buffer.from('%PDF-1.7\nno xref'))).toThrow(PrintReadyFormatError);
    const prev = pdf(['<< /Type /Catalog >>'], '/Root 1 0 R /Prev 5');
    expect(() => prunePrintReady(prev)).toThrow(PrintReadyFormatError);
  });
});
