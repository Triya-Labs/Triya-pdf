// Duplicate (M16-05, D-94): a stamp's look for its copy. A stamp's appearance
// is a drawing EmbedPDF cannot make again (a picture, a status stamp, a
// visual signature), so the copy is created with the original's appearance as
// a one-page PDF, as any stamp is (`{ data, mimeType: 'application/pdf' }`).
// A turned stamp's appearance carries its turn in its /Matrix, and the export
// draws the form through it: the copy, turned by its own /Rotate, would be
// turned twice. So the look is exported upright (the /Matrix set to identity
// for the export and put back at once; nothing is recorded for Ctrl+S, as the
// original is unchanged).
import type { PdfiumNative } from '@embedpdf/engines/pdfium';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { RpcError } from '../../engine/errors';
import { annotWriter, acquirePage, rawCall } from './pdfium';
import { FPDF_NO_INCREMENTAL, saveWithFlags } from './save/writer';

const FPDF_ANNOT_STAMP = 13;
const APPEARANCE_NORMAL = 0;
const IDENTITY = [1, 0, 0, 1, 0, 0] as const;

interface Heap {
  wasmExports: { malloc(n: number): number; free(p: number): void };
  HEAPF32: Float32Array;
}

function apMatrix(mod: WrappedPdfiumModule, annot: number): number[] | null {
  const heap = mod.pdfium as unknown as Heap;
  const p = heap.wasmExports.malloc(24);
  try {
    if (!rawCall(mod, 'EPDFAnnot_GetAPMatrix', annot, APPEARANCE_NORMAL, p)) return null;
    return Array.from(heap.HEAPF32.subarray(p >> 2, (p >> 2) + 6));
  } finally {
    heap.wasmExports.free(p);
  }
}

function setApMatrix(mod: WrappedPdfiumModule, annot: number, m: readonly number[]): void {
  const heap = mod.pdfium as unknown as Heap;
  const p = heap.wasmExports.malloc(24);
  try {
    heap.HEAPF32.set(m, p >> 2);
    rawCall(mod, 'EPDFAnnot_SetAPMatrix', annot, APPEARANCE_NORMAL, p);
  } finally {
    heap.wasmExports.free(p);
  }
}

const isIdentity = (m: readonly number[]): boolean =>
  m.every((v, i) => Math.abs(v - (IDENTITY[i] ?? 0)) < 1e-6);

/** The stamp `id`'s normal appearance, upright, as a one-page PDF. */
export function stampLook(
  mod: WrappedPdfiumModule,
  native: PdfiumNative,
  docId: string,
  pageIndex: number,
  id: string,
): ArrayBuffer {
  const ref = acquirePage(native, docId, pageIndex);
  try {
    const a = annotWriter(native).byName(ref.pagePtr, id);
    if (!a) throw new RpcError('stamp-missing', 'No such stamp');
    try {
      if (rawCall(mod, 'FPDFAnnot_GetSubtype', a) !== FPDF_ANNOT_STAMP)
        throw new RpcError('stamp-missing', 'No such stamp');
      const m = apMatrix(mod, a);
      const turned = m !== null && !isIdentity(m);
      if (turned) setApMatrix(mod, a, IDENTITY);
      let ex = 0;
      try {
        ex = rawCall(mod, 'EPDFAnnot_ExportAppearanceAsDocument', a);
      } finally {
        if (turned) setApMatrix(mod, a, m);
      }
      if (!ex) throw new RpcError('stamp-look', 'The stamp has no appearance');
      try {
        const bytes = saveWithFlags(mod, ex, FPDF_NO_INCREMENTAL);
        return bytes.slice().buffer;
      } finally {
        rawCall(mod, 'FPDF_CloseDocument', ex);
      }
    } finally {
      rawCall(mod, 'FPDFPage_CloseAnnot', a);
    }
  } finally {
    ref.release();
  }
}
