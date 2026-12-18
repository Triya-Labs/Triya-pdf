// Spike S39 (M16-04, D-97): drawing a sheet as a picture, for the dialog's
// preview and for Print as image. Two routes from the same layout:
//
//   matrix  each placement drawn straight from the flattened copy with
//           FPDF_RenderPageBitmapWithMatrix (its matrix and clip), cut marks
//           and borders drawn as lines; no file is built. Grayscale converts
//           the pixels (PDF luminosity: 0.3 R + 0.59 G + 0.11 B).
//   build   the sheet built by the sheet builder for this one sheet (no
//           compaction), opened by PDFium and drawn with FPDF_PRINTING: the
//           very objects Print and Save as PDF write (labels, markups only,
//           grayscale group included).
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { rawCall } from '../../src/workers/render/pdfium.ts';
import { applyAffine, thenAffine, type Affine, type Rect, type Sheet } from './layout.ts';
import { buildSheetPdf, type BuildOptions } from './sheets.ts';

export const FPDF_ANNOT = 0x01;
export const FPDF_PRINTING = 0x800;
const REVERSE_BYTE_ORDER = 0x10;

export interface Raster {
  width: number;
  height: number;
  rgba: Uint8Array;
}

interface Heap {
  wasmExports: { malloc(n: number): number; free(p: number): void };
  HEAPU8: Uint8Array;
  HEAPF32: Float32Array;
}
const heapOf = (mod: WrappedPdfiumModule) => mod.pdfium as unknown as Heap;

function readBitmap(mod: WrappedPdfiumModule, bmp: number, w: number, h: number): Uint8Array {
  const buf = rawCall(mod, 'FPDFBitmap_GetBuffer', bmp);
  const stride = rawCall(mod, 'FPDFBitmap_GetStride', bmp);
  const heap = heapOf(mod).HEAPU8;
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    out.set(heap.subarray(buf + y * stride, buf + y * stride + w * 4), y * w * 4);
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  return out;
}

/** A page of an open document as FPDF_RenderPageBitmap draws it at `k` px per point. */
export function renderPage(
  mod: WrappedPdfiumModule,
  docPtr: number,
  pageIndex: number,
  k: number,
  flags: number,
): Raster {
  const page = rawCall(mod, 'FPDF_LoadPage', docPtr, pageIndex);
  const w = Math.max(1, Math.round(rawCall(mod, 'FPDF_GetPageWidthF', page) * k));
  const h = Math.max(1, Math.round(rawCall(mod, 'FPDF_GetPageHeightF', page) * k));
  const bmp = rawCall(mod, 'FPDFBitmap_Create', w, h, 0);
  try {
    rawCall(mod, 'FPDFBitmap_FillRect', bmp, 0, 0, w, h, 0xffffffff);
    rawCall(mod, 'FPDF_RenderPageBitmap', bmp, page, 0, 0, w, h, 0, flags | REVERSE_BYTE_ORDER);
    return { width: w, height: h, rgba: readBitmap(mod, bmp, w, h) };
  } finally {
    rawCall(mod, 'FPDFBitmap_Destroy', bmp);
    rawCall(mod, 'FPDF_ClosePage', page);
  }
}

/** PDF luminosity, in place. */
export function toGray(r: Raster): Raster {
  const p = r.rgba;
  for (let i = 0; i < p.length; i += 4) {
    const l = Math.round(0.3 * (p[i] ?? 0) + 0.59 * (p[i + 1] ?? 0) + 0.11 * (p[i + 2] ?? 0));
    p[i] = l;
    p[i + 1] = l;
    p[i + 2] = l;
  }
  return r;
}

function line(r: Raster, x0: number, y0: number, x1: number, y1: number): void {
  // Axis-aligned only (cut marks and borders).
  const put = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= r.width || y >= r.height) return;
    const i = (Math.round(y) * r.width + Math.round(x)) * 4;
    r.rgba[i] = 0;
    r.rgba[i + 1] = 0;
    r.rgba[i + 2] = 0;
  };
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
  for (let t = 0; t <= n; t++) put(x0 + ((x1 - x0) * t) / n, y0 + ((y1 - y0) * t) / n);
}

/** Matrix route: the sheet at `k` px per point from the flattened copy open at `docPtr`. */
export function previewByMatrix(
  mod: WrappedPdfiumModule,
  docPtr: number,
  sheet: Sheet,
  k: number,
  gray: boolean,
): Raster {
  const w = Math.max(1, Math.round(sheet.width * k));
  const h = Math.max(1, Math.round(sheet.height * k));
  const heap = heapOf(mod);
  const bmp = rawCall(mod, 'FPDFBitmap_Create', w, h, 0);
  const mPtr = heap.wasmExports.malloc(24);
  const cPtr = heap.wasmExports.malloc(16);
  try {
    rawCall(mod, 'FPDFBitmap_FillRect', bmp, 0, 0, w, h, 0xffffffff);
    // Sheet (y up, points) → bitmap (y down, pixels).
    const toBitmap: Affine = [k, 0, 0, -k, 0, sheet.height * k];
    for (const p of sheet.placements) {
      const page = rawCall(mod, 'FPDF_LoadPage', docPtr, p.pageIndex);
      try {
        const ph = rawCall(mod, 'FPDF_GetPageHeightF', page);
        // PDFium's starting space is the displayed page, y down: flip it to our displayed space first.
        const m = thenAffine(thenAffine([1, 0, 0, -1, 0, ph], p.matrix), toBitmap);
        heap.HEAPF32.set(m, mPtr >> 2);
        const c = clipBox(thenAffine(p.matrix, toBitmap), p.clip, w, h);
        heap.HEAPF32.set([c.x, c.y, c.x + c.width, c.y + c.height], cPtr >> 2);
        rawCall(
          mod,
          'FPDF_RenderPageBitmapWithMatrix',
          bmp,
          page,
          mPtr,
          cPtr,
          FPDF_PRINTING | REVERSE_BYTE_ORDER,
        );
      } finally {
        rawCall(mod, 'FPDF_ClosePage', page);
      }
    }
    const out: Raster = { width: w, height: h, rgba: readBitmap(mod, bmp, w, h) };
    if (gray) toGray(out);
    const at = (x: number, y: number) => applyAffine(toBitmap, x, y);
    for (const l of sheet.cutMarks) {
      const [a, b] = [at(l[0], l[1]), at(l[2], l[3])];
      line(out, a[0], a[1], b[0], b[1]);
    }
    for (const b of sheet.borders) {
      const [p0, p1] = [at(b.x, b.y), at(b.x + b.width, b.y + b.height)];
      line(out, p0[0], p0[1], p1[0], p0[1]);
      line(out, p1[0], p0[1], p1[0], p1[1]);
      line(out, p1[0], p1[1], p0[0], p1[1]);
      line(out, p0[0], p1[1], p0[0], p0[1]);
    }
    return out;
  } finally {
    heap.wasmExports.free(mPtr);
    heap.wasmExports.free(cPtr);
    rawCall(mod, 'FPDFBitmap_Destroy', bmp);
  }
}

/** The clip rect in bitmap pixels (y down), inside the bitmap. */
function clipBox(m: Affine, r: Rect, w: number, h: number): Rect {
  const pts = [
    applyAffine(m, r.x, r.y),
    applyAffine(m, r.x + r.width, r.y),
    applyAffine(m, r.x, r.y + r.height),
    applyAffine(m, r.x + r.width, r.y + r.height),
  ];
  const x0 = Math.max(0, Math.min(...pts.map((p) => p[0])));
  const y0 = Math.max(0, Math.min(...pts.map((p) => p[1])));
  const x1 = Math.min(w, Math.max(...pts.map((p) => p[0])));
  const y1 = Math.min(h, Math.max(...pts.map((p) => p[1])));
  return { x: x0, y: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) };
}

/** Build route: the one sheet built and drawn as Print would draw it. */
export async function previewByBuild(
  mod: WrappedPdfiumModule,
  flat: Uint8Array,
  sheet: Sheet,
  k: number,
  o: BuildOptions,
): Promise<{ raster: Raster; ms: { build: number; open: number; render: number } }> {
  const t0 = performance.now();
  const { bytes } = await buildSheetPdf(mod, flat, [sheet], { ...o, raw: true });
  const t1 = performance.now();
  const heap = heapOf(mod);
  const p = heap.wasmExports.malloc(bytes.length);
  heap.HEAPU8.set(bytes, p);
  const doc = rawCall(mod, 'FPDF_LoadMemDocument', p, bytes.length, o.password ?? '');
  try {
    if (!doc) throw new Error('the preview sheet could not be opened');
    const t2 = performance.now();
    const raster = renderPage(mod, doc, 0, k, FPDF_ANNOT | FPDF_PRINTING);
    const t3 = performance.now();
    return { raster, ms: { build: t1 - t0, open: t2 - t1, render: t3 - t2 } };
  } finally {
    if (doc) rawCall(mod, 'FPDF_CloseDocument', doc);
    heap.wasmExports.free(p);
  }
}
