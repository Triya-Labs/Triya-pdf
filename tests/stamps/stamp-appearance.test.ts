// M16-13 on real PDFium (D-98, ADR-039 Amendment 2, route A): a Triya stamp is
// a standard Stamp created from a blank drawing whose appearance the Render
// worker then draws from its design and values, in shipped fonts, upright on
// a turned page; its /Name and its Triya data (/PieceInfo … /Stamps) ride
// Ctrl+S, and the saved file draws it and reads it back.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PdfiumNative } from '@embedpdf/engines/pdfium';
import { PdfAnnotationSubtype, type PdfDocumentObject } from '@embedpdf/models';
import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import { unzlibSync } from 'fflate';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildPdf, simplePdf } from '../../e2e/fixtures/generate';
import { pageData } from '../../src/model/measureData';
import { BLANK_STAMP_PDF } from '../../src/model/measureCurve';
import { PdfName } from '../../src/model/pdf/objects';
import { PdfReader } from '../../src/model/pdf/reader';
import { fromJson, toJson } from '../../src/model/pdf/wire';
import { contentsOf, newDesign, type StampDesign } from '../../src/model/stamps/design';
import { onPage } from '../../src/model/stamps/place';
import { readStamps, stampEntryFromPdf, stampEntryToPdf } from '../../src/model/stamps/triyaData';
import { fill, type Values } from '../../src/model/stamps/values';
import { FaceStore } from '../../src/workers/render/commentFonts/faces';
import { docPtrOf, rawCall } from '../../src/workers/render/pdfium';
import { concatBytes } from '../../src/workers/render/save/bytes';
import { SaveTracker } from '../../src/workers/render/save/tracker';
import { applyStampAppearance, prepareStamp } from '../../src/workers/render/stampAppearance';
import { sizesOf } from '../../src/workers/render/stamps/stampDraw';

const require = createRequire(import.meta.url);
const VENDOR = fileURLToPath(new URL('../../vendor/fonts/files/', import.meta.url));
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

async function open(bytes: Uint8Array): Promise<PdfDocumentObject> {
  const id = `s${String(++seq)}`;
  const doc = await native
    .openDocumentBuffer({ id, content: bytes.slice().buffer }, {})
    .toPromise();
  tracker.opened(id, bytes);
  await tracker.securityReady(id);
  return doc;
}

/** Ink matching `test` in a box (page points from the top-left of the unturned page). */
function inkIn(
  docId: string,
  box: [number, number, number, number],
  test: (r: number, g: number, b: number) => boolean,
): boolean {
  const [x0, y0, x1, y1] = box;
  const doc = docPtrOf(native, docId);
  const page = rawCall(mod, 'FPDF_LoadPage', doc, 0);
  const w = Math.round(rawCall(mod, 'FPDF_GetPageWidthF', page));
  const h = Math.round(rawCall(mod, 'FPDF_GetPageHeightF', page));
  const scale = 2;
  const bmp = rawCall(mod, 'FPDFBitmap_Create', w * scale, h * scale, 0);
  rawCall(mod, 'FPDFBitmap_FillRect', bmp, 0, 0, w * scale, h * scale, 0xffffffff);
  rawCall(mod, 'FPDF_RenderPageBitmap', bmp, page, 0, 0, w * scale, h * scale, 0, 1);
  const buf = rawCall(mod, 'FPDFBitmap_GetBuffer', bmp);
  const stride = rawCall(mod, 'FPDFBitmap_GetStride', bmp);
  const heap = (mod.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;
  let found = false;
  for (let y = y0; y <= y1 && !found; y += 0.5)
    for (let x = x0; x <= x1 && !found; x += 0.5) {
      const at = buf + Math.round(y * scale) * stride + Math.round(x * scale) * 4;
      if (test(heap[at + 2] ?? 0, heap[at + 1] ?? 0, heap[at] ?? 0)) found = true;
    }
  rawCall(mod, 'FPDFBitmap_Destroy', bmp);
  rawCall(mod, 'FPDF_ClosePage', page);
  return found;
}
const blue = (r: number, g: number, b: number): boolean => b > 150 && r < 90 && g < 90;

const WORDS = { title: 'Approved', dateCaption: 'Received', name: 'Name', date: 'Date' };
const VALUES: Values = { name: 'A. Reviewer', date: '18 Dec 2026' };

/** A stamp as the main thread places it (stamps/my/triyaStamp.ts): its box from its natural size. */
async function place(
  doc: PdfDocumentObject,
  id: string,
  template: StampDesign,
  values: Values,
  at: { x: number; y: number },
  rotation = 0,
) {
  const page = doc.pages[0];
  if (!page) throw new Error('no page');
  const filled = fill(template, values);
  const [natural] = await sizesOf(faces, [filled]);
  if (!natural) throw new Error('no size');
  const size = onPage(natural, rotation);
  const annot = {
    type: PdfAnnotationSubtype.STAMP,
    id,
    pageIndex: 0,
    rect: { origin: at, size },
    contents: contentsOf(filled),
    subject: template.title,
    flags: ['print'],
    stamp: { template, values },
  };
  const args: unknown[] = [doc, page, annot];
  const drawing = await prepareStamp(faces, 'createPageAnnotation', args);
  await native
    .createPageAnnotation(
      doc,
      page,
      annot as never,
      { data: BLANK_STAMP_PDF.slice().buffer, mimeType: 'application/pdf' } as never,
    )
    .toPromise();
  const outcome = applyStampAppearance(mod, native, 'createPageAnnotation', args, drawing);
  tracker.recordMutation('createPageAnnotation', args);
  return { outcome, size, filled };
}

describe('a Triya stamp drawn by the Render worker (M16-13, route A)', () => {
  it('draws the design in its colour inside its box, and nothing outside it', async () => {
    const doc = await open(simplePdf(1));
    const template = newDesign('word', WORDS);
    const { outcome, size } = await place(doc, 'w1', template, VALUES, { x: 100, y: 100 });
    expect(outcome).toBe('drawn');
    expect(size.width).toBeGreaterThan(60);
    expect(inkIn(doc.id, [100, 100, 100 + size.width, 100 + size.height], blue)).toBe(true);
    expect(inkIn(doc.id, [100 + size.width + 4, 100, 400, 100 + size.height], blue)).toBe(false);
  });

  it('keeps its /Name, its words and its Triya data through Ctrl+S, and the saved file draws it', async () => {
    const original = simplePdf(1);
    const doc = await open(original);
    const template = newDesign('signoff', WORDS);
    const { size, filled } = await place(doc, 's1', template, VALUES, { x: 200, y: 300 });
    // What the main thread stages: /Name (sticky: EmbedPDF writes /Custom) and the page's data.
    tracker.stagePatch(
      doc.id,
      { page: 0, annot: 's1' },
      new Map([['Name', new PdfName('Approved')]]),
    );
    const entry = stampEntryToPdf({
      template,
      values: VALUES,
      rect: [200, 842 - 300 - size.height, 200 + size.width, 842 - 300],
    });
    const { set } = pageData(
      null,
      new Map(),
      'D:20261219000000Z',
      new Map(),
      new Map([['s1', entry]]),
    );
    tracker.stagePatch(
      doc.id,
      { page: 0 },
      new Map(Object.entries(set).map(([k, v]) => [k, fromJson(v)])),
    );
    const s = await tracker.save(doc.id);
    const saved = concatBytes([original, s.tail]);
    const text = Buffer.from(s.tail).toString('latin1');
    expect(text).toMatch(/\/Name\s*\/Approved/u);
    expect(text).toMatch(/\/Subtype\s*\/Stamp/u);
    // Shipped fonts, embedded as subsets (only fonts that ship with the app).
    expect(text).toMatch(/\/FontFile2\b/u);
    expect(contentsOf(filled)).toBe('APPROVED\nName: A. Reviewer\nDate: 18 Dec 2026');

    const r = await PdfReader.open(saved, (b) => Promise.resolve(unzlibSync(b)));
    const [page] = await r.pages();
    const pi = page?.dict.get('PieceInfo');
    const json = pi === undefined ? null : toJson((await r.resolve(pi)) ?? null);
    const back = stampEntryFromPdf(readStamps(json ?? null).get('s1'));
    expect(back?.template).toEqual(template);
    expect(back?.values).toEqual(VALUES);

    const again = await open(saved);
    expect(inkIn(again.id, [200, 300, 200 + size.width, 300 + size.height], blue)).toBe(true);
  });

  it('stands upright on a page turned by /Rotate 90 (its box lies across the unturned page)', async () => {
    const turned = buildPdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Rotate 90 /Resources << >> >>',
    ]);
    const doc = await open(turned);
    const template = newDesign('word', WORDS);
    const { outcome, size } = await place(doc, 'r1', template, VALUES, { x: 100, y: 100 }, 1);
    expect(outcome).toBe('drawn');
    // Taller than wide on the unturned page: it reads across the page as shown.
    expect(size.height).toBeGreaterThan(size.width);
    const s = await tracker.save(doc.id);
    expect(Buffer.from(s.tail).toString('latin1')).toMatch(
      /\/Matrix\s*\[\s*0 1 -1 0 [\d.]+ 0\s*\]/u,
    );
  });
});
