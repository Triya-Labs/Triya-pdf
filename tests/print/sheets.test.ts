// M16-08 (D-97, ADR-039 Amendment 3): the sheet PDF on real PDFium, as the
// Work worker builds it. Flatten by Print what (form fields print with
// markups on: the 1.2.0 bug), one form per page on its sheets, grayscale, the
// document's security kept, the viewer's copy without the open password, and
// the print-ready copy (Match page size, actual size) as before. M16-11: tiles
// with cut marks and labels in a shipped font, several pages per sheet, on
// turned and cropped pages.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PdfiumNative } from '@embedpdf/engines/pdfium';
import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import { beforeAll, describe, expect, it } from 'vitest';
import { hasQpdf, qpdfEncrypt } from '../../e2e/fixtures/encrypted';
import { buildPdf, fullFormPdf, printPdf } from '../../e2e/fixtures/generate';
import { isDict, type PdfValue } from '../../src/model/pdf/objects';
import { PdfReader } from '../../src/model/pdf/reader';
import {
  PAPERS,
  applyAffine,
  layoutSheets,
  mm,
  type LayoutOptions,
} from '../../src/model/print/layout';
import {
  listSheetSize,
  listSheets,
  withNumbers,
  type ListEntry,
  type PageMark,
} from '../../src/model/print/commentList';
import { prunePrintReady, PrintReadyFormatError, removeKey } from '../../src/model/printReady';
import { FaceStore } from '../../src/workers/render/commentFonts/faces';
import { docPtrOf, rawCall } from '../../src/workers/render/pdfium';
import { layoutList } from '../../src/workers/work/commentList';
import { extractPageText } from '../../src/workers/work/search';
import {
  buildSheetPdf,
  flattenForSheets,
  openMem,
  renderSheetRows,
  viewerCopy,
  type PrintWhat,
} from '../../src/workers/work/printSheets';

const require = createRequire(import.meta.url);
const VENDOR = join(import.meta.dirname, '..', '..', 'vendor', 'fonts', 'files');
const faces = new FaceStore({
  harfbuzz: () => import('harfbuzzjs'),
  subsetWasm: () =>
    Promise.resolve(readFileSync(require.resolve('harfbuzzjs/dist/harfbuzz-subset.wasm'))),
  fontFile: (file) => Promise.resolve(new Uint8Array(readFileSync(join(VENDOR, file)))),
});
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
  o: {
    gray?: boolean;
    password?: string;
    raw?: boolean;
    label?: (s: { pageIndex: number; row: number; col: number }) => string;
    /** Summarize comments (M16-12): the numbers on the pages and the list's entries. */
    summary?: { marks: Map<number, PageMark[]>; entries: ListEntry[] };
  } = {},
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
    let sheets = layoutSheets(sizes, layout);
    let list: Awaited<ReturnType<typeof layoutList>> | undefined;
    if (o.summary) {
      const size = listSheetSize(layout, sheets[sheets.length - 1]);
      list = await layoutList(
        faces,
        {
          ...size,
          title: 'Comments',
          continued: 'Comments (continued)',
          columns: {
            number: 'No.',
            page: 'Page',
            author: 'Author',
            comment: 'Comment',
            status: 'Status',
          },
          entries: o.summary.entries,
        },
        () => Promise.resolve(),
      );
      sheets = [
        ...withNumbers(
          sheets,
          o.summary.marks,
          doc.pages.map((p) => ({ ...p.size, rotation: p.rotation })),
        ),
        ...listSheets('list1', list.sheets.length, size),
      ];
    }
    const label = o.label;
    const out = await buildSheetPdf(mod, flat, sheets, {
      ...(list ? { faces, list: () => list } : {}),
      gray: o.gray ?? false,
      markupsOnly: what === 'only',
      password: o.password,
      raw: o.raw ?? false,
      ...(label ? { labels: sheets.map((s) => (s.tile ? label(s.tile) : null)), faces } : {}),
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

/** Each sheet's text as PDFium extracts it. */
async function sheetTexts(bytes: Uint8Array, password = ''): Promise<string[]> {
  const doc = await native
    .openDocumentBuffer(
      { id: `t${String(++seq)}`, content: bytes.slice().buffer },
      password ? { password } : {},
    )
    .toPromise();
  try {
    return doc.pages.map((p) => extractPageText(mod, native, doc, p.index));
  } finally {
    await native.closeDocument(doc).toPromise();
  }
}

describe('M16-11 tiles and several pages per sheet', () => {
  const margins = { top: mm(10), right: mm(10), bottom: mm(10), left: mm(10) };
  const TILE_A5: LayoutOptions = {
    paper: PAPERS.A5,
    orientation: 'auto',
    margins,
    handling: { mode: 'tile', percent: 100, overlap: mm(10), cutMarks: true, labels: true },
    autoRotate: true,
    autoCentre: true,
  };
  const label = (t: { pageIndex: number; row: number; col: number }) =>
    `Page ${String(t.pageIndex + 1)}, row ${String(t.row)}, column ${String(t.col)}`;

  it('tiles the turned page as shown, with cut marks and labels set in a shipped font', async () => {
    const { out, sheets } = await sheetPdf(printPdf(), TILE_A5, 'on', { label });
    // Every page is larger than A5: four tiles each. Page 3 (/Rotate 90) is shown 842 × 595.
    expect(sheets).toHaveLength(12);
    expect(
      sheets.slice(8).map((s) => s.tile && [s.tile.pageIndex, s.tile.row, s.tile.col]),
    ).toEqual([
      [2, 1, 1],
      [2, 1, 2],
      [2, 2, 1],
      [2, 2, 2],
    ]);
    // Its black square, top left as shown, lands top left of its first tile, inside the margin.
    const first = printed(out, 8);
    expect(first.width).toBe(Math.round(PAPERS.A5.height));
    const m = Math.round(mm(10));
    expect(first.at(m + 100, m + 100)).toEqual(BLACK);
    // A cut mark in the top margin, at the tile's left edge.
    expect(sheets[8]?.cutMarks.length).toBeGreaterThan(0);
    expect(first.at(Math.round(mm(10)), Math.round(mm(5)))).not.toEqual(WHITE);
    const texts = await sheetTexts(out);
    expect(texts.slice(8).map((t) => t.trim())).toEqual([
      'Page 3, row 1, column 1',
      'Page 3, row 1, column 2',
      'Page 3, row 2, column 1',
      'Page 3, row 2, column 2',
    ]);
    const raw = text(out);
    expect(raw).toMatch(/\/BaseFont\s*\/[A-Z]{6}\+NotoSans/);
    expect(raw).not.toContain('Helvetica');
    // One font for the whole file.
    expect(raw.match(/\/Subtype\s*\/Type0/g)).toHaveLength(1);
    expect(qpdfCheck(out)).toBe(hasQpdf() ? 0 : null);
  });

  it.runIf(hasQpdf())(
    'an encrypted file keeps its security with the label font in it',
    async () => {
      const src = qpdfEncrypt(printPdf(), 'u', 'o', ['256', '--modify=none']);
      const { out } = await sheetPdf(src, TILE_A5, 'on', { password: 'u', label });
      expect(text(out)).toContain('/Encrypt');
      expect(qpdfCheck(out, 'u')).toBe(0);
      expect((await sheetTexts(out, 'u'))[11]?.trim()).toBe('Page 3, row 2, column 2');
    },
  );

  it('puts a cropped page and a turned page two to a sheet, each in its cell with a border', async () => {
    // A page cropped to 300 × 400 pt with a black square in the crop's top-left corner.
    const cropped = buildPdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /CropBox [100 100 400 500] /Contents 4 0 R /Resources << >> >>',
      { dict: '<< >>', stream: '0 g 100 450 50 50 re f 0 0 600 80 re f' },
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Rotate 90 /Contents 6 0 R /Resources << >> >>',
      { dict: '<< >>', stream: '0 g 50 50 100 100 re f' },
    ]);
    const { out, sheets } = await sheetPdf(cropped, {
      ...A4_FIT,
      handling: { mode: 'multiple', perSheet: 2, order: 'across', border: true },
    });
    expect(sheets).toHaveLength(1);
    expect(facts(out).sheets).toBe(1);
    const p = printed(out);
    const [left, right] = sheets[0]?.placements ?? [];
    if (!left || !right) throw new Error('two pages');
    /** The printed pixel at a point of a page as shown (points, y up). */
    const at = (pl: typeof left, x: number, y: number) => {
      const [sx, sy] = applyAffine(pl.matrix, x, y);
      return p.at(Math.round(sx), Math.round(p.height - sy));
    };
    // The cropped page fills its cell's width; its square is in the crop's top-left corner.
    expect(left.cell.width).toBeCloseTo(300 * left.scale, 1);
    expect(at(left, 25, 375)).toEqual(BLACK);
    expect(at(left, 150, 200)).toEqual(WHITE);
    // The strip below the crop box is not drawn.
    expect(p.ink(0, p.height - 15, Math.round(left.cell.width) - 2, p.height)).toBe(0);
    // The turned page (shown 842 × 595) is turned again to fit its portrait cell.
    expect(right.turned).toBe(true);
    expect(at(right, 100, 495)).toEqual(BLACK);
    // A thin border round each page as placed: here along the foot of the cropped page.
    expect(sheets[0]?.borders).toHaveLength(2);
    expect(at(left, 150, 0)).not.toEqual(WHITE);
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

describe('M16-12 Summarize comments', () => {
  const LONG =
    'The pump schedule lists P-101 at 45 m³/h, the datasheet says 54 m³/h. Please confirm which one governs and update the other. ';
  // 50 comments over the three pages, as a review leaves them: short notes, a few long ones, replies.
  const entries: ListEntry[] = Array.from({ length: 50 }, (_, i) => ({
    number: String(i + 1),
    page: i < 20 ? 0 : i < 35 ? 1 : 2,
    where: String(i < 20 ? 1 : i < 35 ? 2 : 3),
    author: i % 2 ? 'Asha Rao' : 'Björn Åkesson',
    status: i % 5 === 0 ? 'Accepted' : '',
    text: i % 7 === 0 ? LONG.repeat(6) : `Check dimension ${String(i + 1)} against the model.`,
    replies:
      i % 4 === 0
        ? [
            { depth: 0, meta: 'Bo Lindqvist, 12/18/2026', text: 'Agreed, updated in rev C.' },
            { depth: 1, meta: 'Asha Rao, 12/19/2026', text: 'Thanks.' },
          ]
        : [],
  }));
  const marks = new Map<number, PageMark[]>([
    [0, [{ x: 300, y: 400, text: '1' }]],
    [2, [{ x: 200, y: 300, text: '36' }]],
  ]);

  it('numbers beside the comments, then the list on the same paper, each number a link to its sheet', async () => {
    const { out, sheets } = await sheetPdf(printPdf(), A4_FIT, 'on', {
      summary: { marks, entries },
    });
    const listed = sheets.filter((s) => s.list);
    expect(listed.length).toBeGreaterThan(1);
    expect(sheets).toHaveLength(3 + listed.length);
    expect(listed.every((s) => s.width === sheets[0]?.width && s.height === sheets[0].height)).toBe(
      true,
    );
    // The badge on the sheet where the model put it (page 3 is shown turned).
    for (const i of [0, 2]) {
      const n = sheets[i]?.numbers?.[0];
      expect(n).toBeDefined();
      const px = printed(out, i).at(
        Math.round((n?.x ?? 0) - 4),
        Math.round((sheets[i]?.height ?? 0) - (n?.y ?? 0)),
      );
      expect(px[2]).toBeGreaterThan(200);
      expect(px[0]).toBeLessThan(140);
    }
    const texts = await sheetTexts(out);
    expect(texts[0]).toContain('1');
    // A table: the heading and the column headings on every sheet, then one row per comment.
    expect(texts[3]?.trim().startsWith('Comments')).toBe(true);
    expect(texts[4]?.trim().startsWith('Comments (continued)')).toBe(true);
    for (const t of texts.slice(3))
      for (const h of ['No.', 'Page', 'Author', 'Comment', 'Status']) expect(t).toContain(h);
    expect(texts[3]).toContain('Björn Åkesson');
    expect(texts[3]).toContain('Accepted');
    expect(texts[3]).toContain('54 m³/h');
    expect(texts[3]).toContain('Bo Lindqvist, 12/18/2026');
    expect(texts[3]).toContain('Agreed, updated in rev C.');
    const all = texts.slice(3).join('\n');
    for (const e of entries) if (e.text.startsWith('Check')) expect(all).toContain(e.text);
    // One regular and one bold subset for the whole file, no system font.
    const raw = text(out);
    expect(raw.match(/\/Subtype\s*\/Type0/g)).toHaveLength(2);
    expect(raw).not.toContain('Helvetica');
    // Every comment's number links to the sheet that shows its page.
    const reader = await PdfReader.open(out);
    const pages = await reader.pages();
    const dests: number[] = [];
    for (const pg of pages.slice(3)) {
      const annots = (await reader.resolve(pg.dict.get('Annots'))) as PdfValue[] | undefined;
      for (const a of annots ?? []) {
        const d = await reader.resolve(a);
        if (!isDict(d)) continue;
        const dest = (await reader.resolve(d.get('Dest'))) as PdfValue[];
        dests.push(pages.findIndex((p) => p.num === (dest[0] as { num: number }).num));
      }
    }
    expect(dests).toEqual(entries.map((e) => e.page));
    expect(qpdfCheck(out)).toBe(hasQpdf() ? 0 : null);
  });

  it('no comments: no list sheets and no font in the file', async () => {
    const { out, sheets } = await sheetPdf(printPdf(), A4_FIT, 'on', {
      summary: { marks: new Map(), entries: [] },
    });
    expect(sheets).toHaveLength(3);
    expect(text(out)).not.toContain('/Type0');
  });
});
