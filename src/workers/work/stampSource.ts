// Picture stamps' sources in the Work worker (M16-15, D-98, plan §15; ADR-039
// Amendment 2 decision 7, spike S38 §3): what a PDF page or an area of the
// open page becomes before it is kept in My stamps.
//
//  - A page of a PDF file: that page alone, as a one-page PDF (a vector
//    stamp), only when the file opens without a password and allows copying
//    (rule 9). A page shown turned (/Rotate) is kept as a picture instead, so
//    the stamp reads as the page does.
//  - An area of a page: a TRIMMED vector copy. The page is imported alone,
//    every page object wholly outside the area is taken out, and the media and
//    crop boxes are set to the area: sharp at any zoom, and it carries nothing
//    from the rest of the page. It is a picture at 300 dpi instead when what
//    stays could carry more than the area shows (a picture, a form, or text
//    that crosses the area's edge), when the page is turned, or when the copy
//    would be larger than the picture.
//
// Each comes with a small PNG for previews and the placing ghost. The caller
// checks the open document's copy permission; nothing here changes a document.
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { RpcError } from '../../engine/errors';
import { spotOf, type Box } from '../../model/stamps/pagesPlace';
import { rawCall } from '../render/pdfium';
import { FPDF_NO_INCREMENTAL, saveWithFlags } from '../render/save/writer';
import { requireCapability, securityOf } from './permissionGate';
import { encodePng } from './png';

export type SourceProblem = 'pdfLocked' | 'pdfBroken' | 'pdfNoCopy';

export interface PictureSource {
  type: 'png' | 'pdf';
  data: ArrayBuffer;
  /** Its own size in points (a picture: the area or page it shows). */
  width: number;
  height: number;
  /** A small PNG (a PDF only). */
  thumb?: ArrayBuffer;
}

interface Heap {
  wasmExports: { malloc(n: number): number; free(p: number): void };
  HEAPU8: Uint8Array;
  getValue(ptr: number, t: 'float'): number;
}

const heapOf = (mod: WrappedPdfiumModule): Heap => mod.pdfium as unknown as Heap;

const FPDF_ERR_PASSWORD = 4;
const FPDF_PAGEOBJ_TEXT = 1;
const FPDF_PAGEOBJ_IMAGE = 3;
const FPDF_PAGEOBJ_FORM = 5;
const FPDF_REVERSE_BYTE_ORDER = 0x10;
const FPDFBitmap_BGRA = 4;
/** A page area's picture: 300 dpi, fewer for an area that would pass this many pixels. */
const PICTURE_DPI = 300;
const PICTURE_MAX_PX = 16_000_000;
/** A thumbnail's longer side, pixels. */
const THUMB_SIDE = 360;
/** A trimmed copy over this size is compared with the picture, and the smaller kept. */
const COMPARE_BYTES = 512 * 1024;

const own = (b: Uint8Array): ArrayBuffer =>
  b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer;

/** `fn` with the bytes opened as a document of their own (0: not opened). */
function withMemDoc<T>(mod: WrappedPdfiumModule, bytes: Uint8Array, fn: (doc: number) => T): T {
  const heap = heapOf(mod);
  const ptr = heap.wasmExports.malloc(bytes.length);
  heap.HEAPU8.set(bytes, ptr);
  let doc = 0;
  try {
    doc = rawCall(mod, 'FPDF_LoadMemDocument', ptr, bytes.length, '');
    return fn(doc);
  } finally {
    if (doc) rawCall(mod, 'FPDF_CloseDocument', doc);
    heap.wasmExports.free(ptr);
  }
}

/** A loaded page's box (`FPDFPage_GetCropBox` or `…MediaBox`), user space. */
function boxOf(mod: WrappedPdfiumModule, page: number, fn: string): Box | null {
  const heap = heapOf(mod);
  const p = heap.wasmExports.malloc(16);
  try {
    if (!rawCall(mod, fn, page, p, p + 4, p + 8, p + 12)) return null;
    const [l, b, r, t] = [0, 4, 8, 12].map((o) => heap.getValue(p + o, 'float')) as Box;
    return [Math.min(l, r), Math.min(b, t), Math.max(l, r), Math.max(b, t)];
  } finally {
    heap.wasmExports.free(p);
  }
}

/** The box a page shows (crop box inside the media box) and its turn in degrees. */
function viewOf(mod: WrappedPdfiumModule, page: number): { crop: Box; rotate: number } {
  const media = boxOf(mod, page, 'FPDFPage_GetMediaBox') ?? [0, 0, 612, 792];
  const c = boxOf(mod, page, 'FPDFPage_GetCropBox') ?? media;
  const crop: Box = [
    Math.max(c[0], media[0]),
    Math.max(c[1], media[1]),
    Math.min(c[2], media[2]),
    Math.min(c[3], media[3]),
  ];
  return { crop, rotate: (rawCall(mod, 'FPDFPage_GetRotation', page) % 4) * 90 };
}

/**
 * A part of a loaded page as displayed (points from its top-left corner),
 * drawn `scale` pixels a point on white, without markups: RGBA.
 */
function renderShown(
  mod: WrappedPdfiumModule,
  page: number,
  part: { x: number; y: number; width: number; height: number },
  scale: number,
): { rgba: Uint8Array; width: number; height: number } {
  const pw = rawCall(mod, 'FPDF_GetPageWidthF', page);
  const ph = rawCall(mod, 'FPDF_GetPageHeightF', page);
  const width = Math.max(1, Math.round(part.width * scale));
  const height = Math.max(1, Math.round(part.height * scale));
  const bmp = rawCall(mod, 'FPDFBitmap_CreateEx', width, height, FPDFBitmap_BGRA, 0, 0);
  if (!bmp) throw new RpcError('stamp-source', 'No memory for the picture');
  try {
    rawCall(mod, 'FPDFBitmap_FillRect', bmp, 0, 0, width, height, 0xffffffff);
    rawCall(
      mod,
      'FPDF_RenderPageBitmap',
      bmp,
      page,
      Math.round(-part.x * scale),
      Math.round(-part.y * scale),
      Math.round(pw * scale),
      Math.round(ph * scale),
      0,
      FPDF_REVERSE_BYTE_ORDER,
    );
    const buf = rawCall(mod, 'FPDFBitmap_GetBuffer', bmp);
    const stride = rawCall(mod, 'FPDFBitmap_GetStride', bmp);
    // HEAPU8 is read after the render (the heap may have grown).
    const px = heapOf(mod).HEAPU8;
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++)
      rgba.set(px.subarray(buf + y * stride, buf + y * stride + width * 4), y * width * 4);
    for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
    return { rgba, width, height };
  } finally {
    rawCall(mod, 'FPDFBitmap_Destroy', bmp);
  }
}

/** A displayed part of a loaded page as a PNG picture source at up to 300 dpi. */
async function pictureOf(
  mod: WrappedPdfiumModule,
  page: number,
  part: { x: number; y: number; width: number; height: number },
): Promise<PictureSource> {
  const area = Math.max(part.width * part.height, 1);
  const scale = Math.min(PICTURE_DPI / 72, Math.sqrt(PICTURE_MAX_PX / area));
  const img = renderShown(mod, page, part, scale);
  const png = await encodePng(img.rgba, img.width, img.height);
  return { type: 'png', data: own(png), width: part.width, height: part.height };
}

/** A small PNG of a one-page PDF. */
async function thumbOf(mod: WrappedPdfiumModule, file: Uint8Array): Promise<ArrayBuffer> {
  const img = withMemDoc(mod, file, (doc) => {
    const page = doc ? rawCall(mod, 'FPDF_LoadPage', doc, 0) : 0;
    if (!page) throw new RpcError('stamp-source', 'The copy could not be read');
    try {
      const pw = rawCall(mod, 'FPDF_GetPageWidthF', page);
      const ph = rawCall(mod, 'FPDF_GetPageHeightF', page);
      const scale = Math.min(3, THUMB_SIDE / Math.max(pw, ph, 1));
      return renderShown(mod, page, { x: 0, y: 0, width: pw, height: ph }, scale);
    } finally {
      rawCall(mod, 'FPDF_ClosePage', page);
    }
  });
  return own(await encodePng(img.rgba, img.width, img.height));
}

/** Page `index` of `src` alone in a new document; `edit` may change the page before it is saved. */
function pageAlone(
  mod: WrappedPdfiumModule,
  src: number,
  index: number,
  edit?: (page: number) => void,
): Uint8Array {
  const out = rawCall(mod, 'FPDF_CreateNewDocument');
  if (!out) throw new RpcError('stamp-source', 'The copy could not be made');
  try {
    if (!rawCall(mod, 'FPDF_ImportPages', out, src, String(index + 1), 0))
      throw new RpcError('stamp-source', 'The page could not be copied');
    if (edit) {
      const page = rawCall(mod, 'FPDF_LoadPage', out, 0);
      if (!page) throw new RpcError('stamp-source', 'The page could not be copied');
      try {
        edit(page);
      } finally {
        rawCall(mod, 'FPDF_ClosePage', page);
      }
    }
    return saveWithFlags(mod, out, FPDF_NO_INCREMENTAL);
  } finally {
    rawCall(mod, 'FPDF_CloseDocument', out);
  }
}

/**
 * A page of a PDF file as a stamp's picture. `pages`: how many the file has
 * (the dialog offers the choice); `problem`: why the file can't be used.
 */
export async function pdfPageSource(
  mod: WrappedPdfiumModule,
  bytes: Uint8Array,
  index: number,
): Promise<
  { source: PictureSource; pages: number; problem: null } | { source: null; problem: SourceProblem }
> {
  type Made = { file: Uint8Array; width: number; height: number } | { shown: PictureSource };
  let pages = 0;
  let picture: Promise<PictureSource> | null = null;
  const made = withMemDoc(mod, bytes, (doc): Made | SourceProblem => {
    if (!doc)
      return rawCall(mod, 'FPDF_GetLastError') === FPDF_ERR_PASSWORD ? 'pdfLocked' : 'pdfBroken';
    try {
      requireCapability(securityOf(mod, doc), 'copy'); // rule 9
    } catch {
      return 'pdfNoCopy';
    }
    pages = rawCall(mod, 'FPDF_GetPageCount', doc);
    const at = Math.min(Math.max(0, Math.trunc(index)), pages - 1);
    const page = pages > 0 ? rawCall(mod, 'FPDF_LoadPage', doc, at) : 0;
    if (!page) return 'pdfBroken';
    try {
      const width = rawCall(mod, 'FPDF_GetPageWidthF', page);
      const height = rawCall(mod, 'FPDF_GetPageHeightF', page);
      if (!(width > 0) || !(height > 0)) return 'pdfBroken';
      if (rawCall(mod, 'FPDFPage_GetRotation', page) % 4 !== 0) {
        // A turned page is kept as it is shown.
        picture = pictureOf(mod, page, { x: 0, y: 0, width, height });
        return { shown: { type: 'png', data: new ArrayBuffer(0), width, height } };
      }
      return { file: pageAlone(mod, doc, at), width, height };
    } catch {
      return 'pdfBroken';
    } finally {
      rawCall(mod, 'FPDF_ClosePage', page);
    }
  });
  if (typeof made === 'string') return { source: null, problem: made };
  if ('shown' in made) {
    const source = await (picture as Promise<PictureSource> | null);
    return source ? { source, pages, problem: null } : { source: null, problem: 'pdfBroken' };
  }
  return {
    source: {
      type: 'pdf',
      data: own(made.file),
      width: made.width,
      height: made.height,
      thumb: await thumbOf(mod, made.file),
    },
    pages,
    problem: null,
  };
}

/**
 * The page's objects wholly outside `area` taken out. False when what stays
 * could carry more than the area shows: a picture, a form, or text that
 * crosses the area's edge (the caller keeps a picture instead).
 */
function trimTo(mod: WrappedPdfiumModule, page: number, area: Box): boolean {
  const heap = heapOf(mod);
  const box = heap.wasmExports.malloc(16);
  try {
    for (let i = rawCall(mod, 'FPDFPage_CountObjects', page) - 1; i >= 0; i--) {
      const obj = rawCall(mod, 'FPDFPage_GetObject', page, i);
      if (!obj) continue;
      const type = rawCall(mod, 'FPDFPageObj_GetType', obj);
      if (!rawCall(mod, 'FPDFPageObj_GetBounds', obj, box, box + 4, box + 8, box + 12)) {
        // No box to judge it by: a picture is the safe copy.
        return false;
      }
      const [l, b, r, t] = [0, 4, 8, 12].map((o) => heap.getValue(box + o, 'float')) as Box;
      const outside = r < area[0] || l > area[2] || t < area[1] || b > area[3];
      if (outside) {
        rawCall(mod, 'FPDFPage_RemoveObject', page, obj);
        rawCall(mod, 'FPDFPageObj_Destroy', obj);
        continue;
      }
      if (type === FPDF_PAGEOBJ_IMAGE || type === FPDF_PAGEOBJ_FORM) return false;
      const inside = l >= area[0] && r <= area[2] && b >= area[1] && t <= area[3];
      if (type === FPDF_PAGEOBJ_TEXT && !inside) return false;
    }
    return !!rawCall(mod, 'FPDFPage_GenerateContent', page);
  } finally {
    heap.wasmExports.free(box);
  }
}

/** An area (user space) of page `index` of the open document `doc` as a stamp's picture. */
export async function areaSource(
  mod: WrappedPdfiumModule,
  doc: number,
  index: number,
  area: Box,
): Promise<PictureSource> {
  const page = rawCall(mod, 'FPDF_LoadPage', doc, index);
  if (!page) throw new RpcError('page-not-loaded', 'The page could not be loaded');
  try {
    const view = viewOf(mod, page);
    // The area inside what the page shows.
    const a: Box = [
      Math.max(area[0], view.crop[0]),
      Math.max(area[1], view.crop[1]),
      Math.min(area[2], view.crop[2]),
      Math.min(area[3], view.crop[3]),
    ];
    if (!(a[2] - a[0] >= 1) || !(a[3] - a[1] >= 1))
      throw new RpcError('stamp-area', 'The area is too small');
    const shown = spotOf(view, a);
    let file: Uint8Array | null = null;
    if (view.rotate === 0) {
      try {
        const trimmed = { clean: false };
        const bytes = pageAlone(mod, doc, index, (copy) => {
          trimmed.clean = trimTo(mod, copy, a);
          rawCall(mod, 'FPDFPage_SetMediaBox', copy, a[0], a[1], a[2], a[3]);
          rawCall(mod, 'FPDFPage_SetCropBox', copy, a[0], a[1], a[2], a[3]);
        });
        if (trimmed.clean) file = bytes;
      } catch {
        file = null;
      }
    }
    if (!file) return await pictureOf(mod, page, shown);
    if (file.length > COMPARE_BYTES) {
      const picture = await pictureOf(mod, page, shown);
      if (picture.data.byteLength < file.length) return picture;
    }
    return {
      type: 'pdf',
      data: own(file),
      width: shown.width,
      height: shown.height,
      thumb: await thumbOf(mod, file),
    };
  } finally {
    rawCall(mod, 'FPDF_ClosePage', page);
  }
}
