// A Triya stamp's appearance (M16-13, D-98, ADR-039 Amendment 2 decision 1,
// route A of spike S38). EmbedPDF creates or updates the Stamp from a blank
// one-page drawing (model/measureCurve.ts BLANK_STAMP_PDF), its annotation
// object carrying our `stamp` field (the design with its `{token}`s and the
// values filled in); right after the executor call its normal appearance is
// replaced by ours: the filled design drawn as vector content in two shipped
// fonts (stamps/stampDraw.ts), one form whose box is the stamp's natural size
// and whose /Matrix keeps it upright on a turned page (/Rotate). A viewer maps
// that box onto /Rect, so a stamp sized by a drag keeps its drawing.
//
// Two steps, as the comment fonts and the measurements: `prepareStamp` (async:
// the drawing chunk, HarfBuzz and the faces) before the executor call,
// `applyStampAppearance` (synchronous) after it. The drawing chunk loads on
// first use (src/sw/precacheSplit.ts caches it in the background). Anything
// unexpected keeps the blank appearance; the stamp's words are still its
// /Contents.
import type { PdfiumNative } from '@embedpdf/engines/pdfium';
import { PdfAnnotationSubtype } from '@embedpdf/models';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { assemble } from './commentFonts/appearance';
import type { FaceStore } from './commentFonts/faces';
import { exportAppearance, setAppearanceFromFile } from './freeTextColors';
import { acquirePage, rawCall, withWideString } from './pdfium';
import { noteMeasureFont } from './save/sharedFonts';
import type { StampDrawing } from './stamps/stampDraw';

export interface StampCall {
  docId: string;
  pageIndex: number;
  id: string;
  /** The annotation object's `stamp` field (checked by the drawing chunk). */
  field: { template: unknown; values: unknown };
}

/** The Triya stamp a create or update draws, or null (a move keeps its appearance). */
export function stampCallOf(method: string, args: readonly unknown[]): StampCall | null {
  if (method !== 'createPageAnnotation' && method !== 'updatePageAnnotation') return null;
  const a = args[2] as { type?: unknown; id?: unknown; stamp?: unknown } | undefined;
  if (a?.type !== PdfAnnotationSubtype.STAMP || typeof a.id !== 'string') return null;
  const s = a.stamp as { template?: unknown; values?: unknown } | undefined;
  if (!s || typeof s !== 'object' || !s.template || typeof s.template !== 'object') return null;
  const opts = args[3] as { regenerateAppearance?: unknown } | undefined;
  if (method === 'updatePageAnnotation' && opts?.regenerateAppearance === false) return null;
  const docId = (args[0] as { id?: unknown } | undefined)?.id;
  const pageIndex = (args[1] as { index?: unknown } | undefined)?.index;
  if (typeof docId !== 'string' || typeof pageIndex !== 'number') return null;
  return { docId, pageIndex, id: a.id, field: { template: s.template, values: s.values } };
}

/** The drawing chunk, loaded once. */
let chunk: Promise<typeof import('./stamps/stampDraw')> | null = null;
export const stampDrawChunk = (): Promise<typeof import('./stamps/stampDraw')> =>
  (chunk ??= import('./stamps/stampDraw'));

const prepared = new WeakMap<readonly unknown[], Promise<StampDrawing | null>>();

/** Before the executor call: the stamp drawn (null: not a Triya stamp, or it could not be drawn). */
export function prepareStamp(
  store: FaceStore,
  method: string,
  args: readonly unknown[],
): Promise<StampDrawing | null> {
  const call = stampCallOf(method, args);
  if (!call) return Promise.resolve(null);
  let p = prepared.get(args);
  if (!p) {
    p = stampDrawChunk()
      .then((c) => c.drawField(store, call.field))
      .catch(() => null);
    prepared.set(args, p);
  }
  return p;
}

/** A form's /Matrix that keeps the drawing upright on a page turned by /Rotate (quarter turns). */
export function uprightMatrix(quarters: number): [number, number, number, number, number, number] {
  switch (((quarters % 4) + 4) % 4) {
    case 1:
      return [0, 1, -1, 0, 0, 0];
    case 2:
      return [-1, 0, 0, -1, 0, 0];
    case 3:
      return [0, -1, 1, 0, 0, 0];
    default:
      return [1, 0, 0, 1, 0, 0];
  }
}

export type StampOutcome = 'none' | 'drawn' | 'fallback';

/** After the executor call: the stamp's own appearance (synchronous). */
export function applyStampAppearance(
  mod: WrappedPdfiumModule,
  native: PdfiumNative,
  method: string,
  args: readonly unknown[],
  drawing: StampDrawing | null,
): StampOutcome {
  const call = stampCallOf(method, args);
  if (!call) return 'none';
  let out: StampOutcome = 'fallback';
  if (drawing) {
    const ref = acquirePage(native, call.docId, call.pageIndex);
    try {
      const annot = withWideString(mod, call.id, (p) =>
        rawCall(mod, 'EPDFPage_GetAnnotByName', ref.pagePtr, p),
      );
      if (!annot) return 'none';
      try {
        const exported = exportAppearance(mod, annot);
        if (exported) {
          const matrix = uprightMatrix(rawCall(mod, 'FPDFPage_GetRotation', ref.pagePtr));
          const { file, fonts } = assemble(
            exported.bytes,
            { ...exported.ex.page, bbox: [0, 0, drawing.width, drawing.height], matrix },
            drawing.resources,
            drawing.ops,
            drawing.usage,
            drawing.names,
            drawing.sub,
            { italic: false },
          );
          if (setAppearanceFromFile(mod, annot, file)) {
            // One copy of each face at Ctrl+S, shared with the measurements' (sharedFonts.ts).
            for (const ft of fonts)
              noteMeasureFont(call.docId, ft.baseFont, ft.face, ft.used, drawing.sub);
            out = 'drawn';
          }
        }
      } catch {
        out = 'fallback';
      } finally {
        rawCall(mod, 'FPDFPage_CloseAnnot', annot);
      }
    } finally {
      ref.release();
    }
  }
  return out;
}
