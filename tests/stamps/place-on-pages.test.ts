// M16-15 on real PDFium (D-98, ADR-039 Amendment 2 decisions 5 and 7): Place
// on Pages writes one drawing for pages whose stamp reads the same, a wrapper
// and a standard Stamp per page, upright in the corner the reader sees on
// turned and cropped pages; From Page Area keeps a trimmed copy that carries
// nothing from the rest of the page, or a picture.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PdfiumNative } from '@embedpdf/engines/pdfium';
import type { PdfDocumentObject } from '@embedpdf/models';
import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildPdf } from '../../e2e/fixtures/generate';
import { PdfRef, PdfStream, PdfString, isDict, nameOf } from '../../src/model/pdf/objects';
import { PdfReader, inflateStream } from '../../src/model/pdf/reader';
import type { StampDesign } from '../../src/model/stamps/design';
import { sniffPicture } from '../../src/model/stamps/picture';
import { FaceStore } from '../../src/workers/render/commentFonts/faces';
import { docPtrOf, rawCall } from '../../src/workers/render/pdfium';
import { concatBytes } from '../../src/workers/render/save/bytes';
import { SaveTracker } from '../../src/workers/render/save/tracker';
import { Edit } from '../../src/workers/work/pageContent/edit';
import { encodePng } from '../../src/workers/work/png';
import { stampPages, type StampPagesJob } from '../../src/workers/work/stampPages';
import { areaSource, pdfPageSource } from '../../src/workers/work/stampSource';

const require = createRequire(import.meta.url);
const VENDOR = fileURLToPath(new URL('../../vendor/fonts/files/', import.meta.url));
const hasQpdf = spawnSync('qpdf', ['--version']).status === 0;
let mod: WrappedPdfiumModule;
let native: PdfiumNative;
let tracker: SaveTracker;
let faces: FaceStore;
let seq = 0;

beforeAll(async () => {
  mod = await init({ wasmBinary: readFileSync(require.resolve('@embedpdf/pdfium/pdfium.wasm')) });
  native = new PdfiumNative(mod, { fontFallback: null });
  tracker = new SaveTracker(mod, native);
  faces = new FaceStore({
    harfbuzz: () => import('harfbuzzjs'),
    subsetWasm: () =>
      Promise.resolve(readFileSync(require.resolve('harfbuzzjs/dist/harfbuzz-subset.wasm'))),
    fontFile: (file) => Promise.resolve(new Uint8Array(readFileSync(join(VENDOR, file)))),
  });
});

/** Six sheets: A4, A4, A3 landscape, A4 turned a quarter, a cropped A4, A4 turned three quarters. */
function sheets(): Uint8Array {
  const pages = [
    '/MediaBox [0 0 595 842]',
    '/MediaBox [0 0 595 842]',
    '/MediaBox [0 0 1191 842]',
    '/MediaBox [0 0 595 842] /Rotate 90',
    '/MediaBox [0 0 595 842] /CropBox [50 60 450 700]',
    '/MediaBox [0 0 595 842] /Rotate 270',
  ];
  const font = 3 + pages.length * 2;
  const objs: (string | { dict: string; stream: string })[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${String(3 + i * 2)} 0 R`).join(' ')}] /Count ${String(pages.length)} >>`,
  ];
  pages.forEach((p, i) => {
    objs.push(
      `<< /Type /Page /Parent 2 0 R ${p} /Resources << /Font << /F1 ${String(font)} 0 R >> >> /Contents ${String(4 + i * 2)} 0 R >>`,
      {
        dict: '<< >>',
        // A title, hidden words far from it, and a box near the title.
        stream: `BT /F1 20 Tf 80 500 Td (Sheet ${String(i + 1)}) Tj ET\nBT /F1 9 Tf 300 120 Td (SECRETWORDS elsewhere) Tj ET\n0 0.4 0 RG 70 480 120 60 re S`,
      },
    );
  });
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  return buildPdf(objs);
}

type Decoder = Parameters<typeof stampPages>[6];

class Doc {
  doc!: PdfDocumentObject;
  saved: Uint8Array;
  constructor(bytes: Uint8Array) {
    this.saved = bytes;
  }
  async open(): Promise<this> {
    const id = `pop-${String(++seq)}`;
    this.doc = await native
      .openDocumentBuffer({ id, content: this.saved.slice().buffer })
      .toPromise();
    tracker.opened(id, this.saved);
    await tracker.securityReady(id);
    return this;
  }
  async reader(): Promise<PdfReader> {
    const snap = await tracker.snapshot(this.doc.id);
    return PdfReader.open(concatBytes([this.saved, snap.tail]), inflateStream);
  }
  async stamp(job: Omit<StampPagesJob, 'now' | 'subject' | 'author'>, decode?: Decoder) {
    const e = new Edit(await this.reader());
    const placed = await stampPages(
      e,
      faces,
      inflateStream,
      { ...job, subject: 'Approved', author: 'S. Patil', now: 'D:20261219080000Z' },
      { checkpoint: () => Promise.resolve(), signal: new AbortController().signal },
      () => undefined,
      decode,
    );
    this.doc = await tracker.applyObjects(this.doc.id, e.objects(), e.firstNew, 'annotate');
    return placed;
  }
  async save(): Promise<Uint8Array> {
    const s = await tracker.save(this.doc.id);
    tracker.commit(this.doc.id, s.tail.length);
    this.saved = concatBytes([this.saved, s.tail]);
    return this.saved;
  }
}

function qpdfOk(bytes: Uint8Array): boolean {
  if (!hasQpdf) return true;
  const f = join(mkdtempSync(join(tmpdir(), 'pop-')), 'x.pdf');
  writeFileSync(f, bytes);
  return spawnSync('qpdf', ['--check', f]).status === 0;
}

/** Whether ink matching `test` shows in a box of the displayed page (points from its top left). */
function inkShown(
  docId: string,
  pageIndex: number,
  box: [number, number, number, number],
  test: (r: number, g: number, b: number) => boolean,
): boolean {
  const page = rawCall(mod, 'FPDF_LoadPage', docPtrOf(native, docId), pageIndex);
  const w = Math.round(rawCall(mod, 'FPDF_GetPageWidthF', page));
  const h = Math.round(rawCall(mod, 'FPDF_GetPageHeightF', page));
  const bmp = rawCall(mod, 'FPDFBitmap_Create', w, h, 0);
  rawCall(mod, 'FPDFBitmap_FillRect', bmp, 0, 0, w, h, 0xffffffff);
  rawCall(mod, 'FPDF_RenderPageBitmap', bmp, page, 0, 0, w, h, 0, 1);
  const buf = rawCall(mod, 'FPDFBitmap_GetBuffer', bmp);
  const stride = rawCall(mod, 'FPDFBitmap_GetStride', bmp);
  const heap = (mod.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;
  let found = false;
  for (let y = Math.round(box[1]); y < box[3] && !found; y++)
    for (let x = Math.round(box[0]); x < box[2] && !found; x++) {
      const at = buf + y * stride + x * 4;
      if (test(heap[at + 2] ?? 0, heap[at + 1] ?? 0, heap[at] ?? 0)) found = true;
    }
  rawCall(mod, 'FPDFBitmap_Destroy', bmp);
  rawCall(mod, 'FPDF_ClosePage', page);
  return found;
}
const red = (r: number, g: number, b: number): boolean => r > 170 && g < 90 && b < 90;

const design: StampDesign = {
  layout: 'word',
  title: 'Approved',
  values: '{name} · {sheet}',
  shape: 'rounded',
  border: 'single',
  color: '#c00000',
  titleFont: 'inter',
  bodyFont: 'barlowcondensed',
};

/** Every Stamp annotation of the file, with its page index. */
async function stampsOf(bytes: Uint8Array) {
  const r = await PdfReader.open(bytes, inflateStream);
  const pages = await r.pages();
  const out: { page: number; nm: string; rect: number[]; ap: number; drawing: number }[] = [];
  for (const [i, p] of pages.entries()) {
    const annots = await r.resolve(p.dict.get('Annots'));
    for (const a of Array.isArray(annots) ? annots : []) {
      const d = await r.resolve(a);
      if (!isDict(d) || nameOf(d.get('Subtype')) !== 'Stamp') continue;
      const ap = await r.resolve(d.get('AP'));
      const n = isDict(ap) ? ap.get('N') : undefined;
      const wrapper = n instanceof PdfRef ? await r.get(n) : null;
      const res =
        wrapper instanceof PdfStream ? await r.resolve(wrapper.dict.get('Resources')) : null;
      const xo = isDict(res) ? await r.resolve(res.get('XObject')) : null;
      const ts = isDict(xo) ? xo.get('TS') : undefined;
      out.push({
        page: i,
        nm: (d.get('NM') as PdfString).text(),
        rect: d.get('Rect') as number[],
        ap: n instanceof PdfRef ? n.num : 0,
        drawing: ts instanceof PdfRef ? ts.num : 0,
      });
    }
  }
  return out;
}

describe('Place on Pages', () => {
  it('shares one drawing, with a wrapper per page, in the corner the reader sees', async () => {
    const d = await new Doc(sheets()).open();
    const pages = [0, 1, 2, 3, 4, 5];
    const placed = await d.stamp({
      pages,
      ids: pages.map((p) => `stamp-${String(p)}`),
      source: {
        kind: 'design',
        template: design,
        // Sheets 1 to 5 read the same; sheet 6 has its own number.
        values: pages.map((p) => ({ name: 'S. Patil', sheet: p === 5 ? 'A-106' : 'A-100' })),
      },
      position: { anchor: 'bottom-right', marginX: 20, marginY: 20, scale: 1 },
    });
    expect(placed.map((p) => p.page)).toEqual(pages);
    const bytes = await d.save();
    expect(qpdfOk(bytes)).toBe(true);
    const stamps = await stampsOf(bytes);
    expect(stamps.map((s) => s.nm)).toEqual(pages.map((p) => `stamp-${String(p)}`));
    // One drawing for the five that read the same, another for the sixth.
    expect(new Set(stamps.slice(0, 5).map((s) => s.drawing)).size).toBe(1);
    expect(stamps[5]?.drawing).not.toBe(stamps[0]?.drawing);
    // Never the very same appearance object on two stamps.
    expect(new Set(stamps.map((s) => s.ap)).size).toBe(6);

    // The reader's bottom right corner of each sheet has the stamp's red, the top left has none.
    const shown = [
      [595, 842],
      [595, 842],
      [1191, 842],
      [842, 595],
      [400, 640],
      [842, 595],
    ] as const;
    for (const [i, [w, h]] of shown.entries()) {
      expect(
        inkShown(d.doc.id, i, [w - 200, h - 90, w - 20, h - 20], red),
        `sheet ${String(i + 1)}`,
      ).toBe(true);
      expect(inkShown(d.doc.id, i, [0, 0, 200, 90], red)).toBe(false);
    }
    // Upright on the turned sheet: wider than high as shown, so higher than wide in user space.
    const turned = stamps[3]?.rect ?? [];
    expect((turned[3] ?? 0) - (turned[1] ?? 0)).toBeGreaterThan(
      (turned[2] ?? 0) - (turned[0] ?? 0),
    );
  });

  it('places a picture and a PDF page as one shared drawing', async () => {
    const d = await new Doc(sheets()).open();
    const rgba = new Uint8Array(40 * 20 * 4);
    for (let i = 0; i < rgba.length; i += 4) rgba.set([220, 20, 20, 255], i);
    const png = await encodePng(rgba, 40, 20);
    // Node has no image decoder: the worker's is the browser's (createImageBitmap).
    const rgb = new Uint8Array(40 * 20 * 3);
    for (let i = 0; i < rgb.length; i += 3) rgb.set([220, 20, 20], i);
    await d.stamp(
      {
        pages: [0, 3],
        ids: ['pic-0', 'pic-3'],
        source: { kind: 'picture', data: png.slice().buffer, width: 120, height: 60, name: 'Seal' },
        position: { anchor: 'top-left', marginX: 10, marginY: 10, scale: 1 },
      },
      () => Promise.resolve({ width: 40, height: 20, rgb, alpha: null }),
    );
    expect(inkShown(d.doc.id, 0, [15, 15, 125, 65], red)).toBe(true);
    expect(inkShown(d.doc.id, 3, [15, 15, 125, 65], red)).toBe(true);
    expect(inkShown(d.doc.id, 3, [300, 300, 500, 500], red)).toBe(false);

    // A vector page: a red square on a small page, placed at the centre.
    const seal = buildPdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [100 100 200 150] /Contents 4 0 R >>',
      { dict: '<< >>', stream: '0.9 0.05 0.05 rg 110 110 80 30 re f' },
    ]);
    await d.stamp({
      pages: [1, 5],
      ids: ['pdf-1', 'pdf-5'],
      source: { kind: 'picture', data: seal.slice().buffer, width: 100, height: 50, name: 'Seal' },
      position: { anchor: 'centre', marginX: 0, marginY: 0, scale: 1 },
    });
    expect(inkShown(d.doc.id, 1, [260, 405, 335, 437], red)).toBe(true);
    expect(inkShown(d.doc.id, 5, [385, 282, 457, 312], red)).toBe(true);
    const bytes = await d.save();
    expect(qpdfOk(bytes)).toBe(true);
    const stamps = await stampsOf(bytes);
    expect(stamps.find((s) => s.nm === 'pdf-1')?.drawing).toBe(
      stamps.find((s) => s.nm === 'pdf-5')?.drawing,
    );
  });
});

/** The text PDFium finds anywhere on page 1 of a file. */
function allText(bytes: Uint8Array): string {
  const heap = mod.pdfium as unknown as {
    wasmExports: { malloc(n: number): number; free(p: number): void };
    HEAPU8: Uint8Array;
  };
  const ptr = heap.wasmExports.malloc(bytes.length);
  heap.HEAPU8.set(bytes, ptr);
  const doc = rawCall(mod, 'FPDF_LoadMemDocument', ptr, bytes.length, '');
  try {
    const page = rawCall(mod, 'FPDF_LoadPage', doc, 0);
    const tp = rawCall(mod, 'FPDFText_LoadPage', page);
    let out = '';
    for (let i = 0; i < rawCall(mod, 'FPDFText_CountChars', tp); i++)
      out += String.fromCodePoint(rawCall(mod, 'FPDFText_GetUnicode', tp, i) || 32);
    rawCall(mod, 'FPDFText_ClosePage', tp);
    rawCall(mod, 'FPDF_ClosePage', page);
    return out;
  } finally {
    rawCall(mod, 'FPDF_CloseDocument', doc);
    heap.wasmExports.free(ptr);
  }
}

describe('From Page Area and From File', () => {
  it('keeps a trimmed vector copy that carries nothing from the rest of the page', async () => {
    const d = await new Doc(sheets()).open();
    const ptr = docPtrOf(native, d.doc.id);
    const s = await areaSource(mod, ptr, 0, [60, 470, 200, 550]);
    expect(s.type).toBe('pdf');
    expect([s.width, s.height]).toEqual([140, 80]);
    const text = allText(new Uint8Array(s.data));
    expect(text).toContain('Sheet 1');
    expect(text).not.toContain('SECRETWORDS');
    expect(sniffPicture(new Uint8Array(s.thumb ?? new ArrayBuffer(0)))).toBe('png');
  });

  it('keeps a picture when text crosses the edge of the area, or the page is turned', async () => {
    const d = await new Doc(sheets()).open();
    const ptr = docPtrOf(native, d.doc.id);
    // The title starts at x = 80: an area from x = 100 cuts it.
    const cut = await areaSource(mod, ptr, 0, [100, 470, 200, 550]);
    expect(cut.type).toBe('png');
    const turned = await areaSource(mod, ptr, 3, [60, 470, 200, 550]);
    expect(turned.type).toBe('png');
    // As the reader sees it: the area lies across on the turned sheet.
    expect([turned.width, turned.height]).toEqual([80, 140]);
  });

  it('takes one page of a PDF file', async () => {
    const r = await pdfPageSource(mod, sheets(), 2);
    expect(r.problem).toBeNull();
    if (!r.source) return;
    expect(r.pages).toBe(6);
    expect(r.source.type).toBe('pdf');
    expect([r.source.width, r.source.height]).toEqual([1191, 842]);
    expect(allText(new Uint8Array(r.source.data))).toContain('Sheet 3');
    const broken = await pdfPageSource(mod, new TextEncoder().encode('%PDF-1.7 nothing'), 0);
    expect(broken.problem).toBe('pdfBroken');
  });
});
