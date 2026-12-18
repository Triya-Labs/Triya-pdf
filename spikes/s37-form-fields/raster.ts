// Spike S37 (M16-02): a page as PDFium draws it with its form fields: the
// page with its annotations, then the fields with FPDF_FFLDraw (a form-fill
// environment open), as EmbedPDF's renderer does with `withForms` and as
// print does (src/workers/work/print.ts). Today's app tiles leave `withForms`
// off, so they draw no widgets at all (RESULTS.md, finding 2).
import { docPtrOf, rawCall } from '../../src/workers/render/pdfium.ts';
import type { Engine } from '../s34-measure-markups/engine.ts';
import type { Raster } from '../s35-layers/viewers.ts';

export const FPDF_ANNOT = 0x01;
export const FPDF_PRINTING = 0x800;
const REVERSE_BYTE_ORDER = 0x10;

let seq = 0;

export async function pdfiumPage(
  e: Engine,
  bytes: Uint8Array,
  pageIndex: number,
  scale: number,
  print = false,
): Promise<Raster> {
  const id = `s37-r${String(++seq)}`;
  await e.native.openDocumentBuffer({ id, content: bytes.slice().buffer }, {}).toPromise();
  try {
    return pdfiumPageOpen(e, id, pageIndex, scale, print);
  } finally {
    await e.native.closeDocument({ id } as never).toPromise();
  }
}

export function pdfiumPageOpen(
  e: Engine,
  docId: string,
  pageIndex: number,
  scale: number,
  print = false,
): Raster {
  const m = e.mod;
  const doc = docPtrOf(e.native, docId);
  const page = rawCall(m, 'FPDF_LoadPage', doc, pageIndex);
  const w = Math.round(rawCall(m, 'FPDF_GetPageWidthF', page) * scale);
  const h = Math.round(rawCall(m, 'FPDF_GetPageHeightF', page) * scale);
  const bmp = rawCall(m, 'FPDFBitmap_Create', w, h, 0);
  rawCall(m, 'FPDFBitmap_FillRect', bmp, 0, 0, w, h, 0xffffffff);
  const flags = FPDF_ANNOT | REVERSE_BYTE_ORDER | (print ? FPDF_PRINTING : 0);
  rawCall(m, 'FPDF_RenderPageBitmap', bmp, page, 0, 0, w, h, 0, flags);
  if (!print) {
    const info = rawCall(m, 'PDFiumExt_OpenFormFillInfo');
    const form = rawCall(m, 'PDFiumExt_InitFormFillEnvironment', doc, info);
    rawCall(m, 'FORM_OnAfterLoadPage', page, form);
    rawCall(m, 'FPDF_FFLDraw', form, bmp, page, 0, 0, w, h, 0, flags);
    rawCall(m, 'FORM_OnBeforeClosePage', page, form);
    rawCall(m, 'PDFiumExt_ExitFormFillEnvironment', form);
    rawCall(m, 'PDFiumExt_CloseFormFillInfo', info);
  }
  const buf = rawCall(m, 'FPDFBitmap_GetBuffer', bmp);
  const stride = rawCall(m, 'FPDFBitmap_GetStride', bmp);
  const heap = (m.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    rgba.set(heap.subarray(buf + y * stride, buf + y * stride + w * 4), y * w * 4);
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  rawCall(m, 'FPDFBitmap_Destroy', bmp);
  rawCall(m, 'FPDF_ClosePage', page);
  return { width: w, height: h, scale, rgba };
}
