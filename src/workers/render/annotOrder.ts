// Arrange in the Render worker (M16-05, D-94; spike S38 §5): a page's /Annots
// order as the main thread plans with it (model/arrange.ts), and the moves
// that make a new order with PDFium's own EPDFPage_MoveAnnots (EmbedPDF's
// build). The caller records the page for Ctrl+S: the page dictionary, or its
// indirect /Annots array, is what changes.
import type { PdfiumNative } from '@embedpdf/engines/pdfium';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { movesFor, type OrderEntry } from '../../model/arrange';
import { readAnnotString } from './annotTiles';
import { acquirePage, rawCall } from './pdfium';

const LINK = 4;
const POPUP = 16;
const WIDGET = 20;

interface Heap {
  wasmExports: { malloc(n: number): number; free(p: number): void };
  HEAP32: Int32Array;
}

/** An annotation's key: its /NM, or `#<object number>` without one. */
function keyOf(mod: WrappedPdfiumModule, annot: number): string {
  const nm = readAnnotString(mod, annot, 'NM');
  return nm || `#${String(rawCall(mod, 'EPDFAnnot_GetObjectNumber', annot))}`;
}

function readOrder(mod: WrappedPdfiumModule, pagePtr: number): OrderEntry[] {
  const n = rawCall(mod, 'FPDFPage_GetAnnotCount', pagePtr);
  const out: OrderEntry[] = [];
  for (let i = 0; i < n; i++) {
    const a = rawCall(mod, 'FPDFPage_GetAnnot', pagePtr, i);
    if (!a) {
      out.push({ key: `@${String(i)}`, step: false });
      continue;
    }
    try {
      const subtype = rawCall(mod, 'FPDFAnnot_GetSubtype', a);
      const entry: OrderEntry = {
        key: keyOf(mod, a),
        step: subtype !== POPUP && subtype !== LINK && subtype !== WIDGET,
      };
      if (subtype === POPUP) {
        const p = rawCall(mod, 'FPDFAnnot_GetLinkedAnnot', a, 'Parent');
        if (p) {
          entry.parent = keyOf(mod, p);
          rawCall(mod, 'FPDFPage_CloseAnnot', p);
        }
      }
      out.push(entry);
    } finally {
      rawCall(mod, 'FPDFPage_CloseAnnot', a);
    }
  }
  return out;
}

/** The page's annotations in /Annots order. */
export function annotOrder(
  mod: WrappedPdfiumModule,
  native: PdfiumNative,
  docId: string,
  pageIndex: number,
): OrderEntry[] {
  const ref = acquirePage(native, docId, pageIndex);
  try {
    return readOrder(mod, ref.pagePtr);
  } finally {
    ref.release();
  }
}

/**
 * Puts the page's annotations in `target` order, moving only `units` (each a
 * markup and its pop-ups). An annotation the page has gained since the plan
 * stays on top; one it has lost is left out. Returns whether anything moved,
 * and the order after.
 */
export function placeAnnots(
  mod: WrappedPdfiumModule,
  native: PdfiumNative,
  docId: string,
  pageIndex: number,
  target: readonly string[],
  units: readonly (readonly string[])[],
): { moved: boolean; order: string[] } {
  const ref = acquirePage(native, docId, pageIndex);
  const heap = mod.pdfium as unknown as Heap;
  try {
    const current = readOrder(mod, ref.pagePtr).map((e) => e.key);
    const present = new Set(current);
    const planned = new Set(target);
    const want = [
      ...target.filter((k) => present.has(k)),
      ...current.filter((k) => !planned.has(k)),
    ];
    const moving = units.map((u) => u.filter((k) => present.has(k))).filter((u) => u.length);
    let live = [...current];
    let moved = false;
    for (const m of movesFor(live, want, moving)) {
      const idx = m.keys.map((k) => live.indexOf(k));
      if (idx.some((i) => i < 0)) continue;
      const buf = heap.wasmExports.malloc(4 * idx.length);
      try {
        heap.HEAP32.set(idx, buf >> 2);
        if (!rawCall(mod, 'EPDFPage_MoveAnnots', ref.pagePtr, buf, idx.length, m.to)) continue;
      } finally {
        heap.wasmExports.free(buf);
      }
      moved = true;
      const rest = live.filter((k) => !m.keys.includes(k));
      live = [...rest.slice(0, m.to), ...m.keys, ...rest.slice(m.to)];
    }
    return { moved, order: moved ? readOrder(mod, ref.pagePtr).map((e) => e.key) : current };
  } finally {
    ref.release();
  }
}
