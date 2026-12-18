// Spike S38 (M16-03, D-94 Arrange): markup order is the order of the page's
// /Annots (later = on top, ISO 32000-1 §12.5.2). EmbedPDF 2.15.1 has no call
// for it, but its PDFium build has EPDFPage_MoveAnnots(page, indices, count,
// to): the listed annotations move together, in their order, so that the
// first lands at index `to`. PDFium then draws, hit-tests and saves the new
// order; the page dictionary (or its indirect /Annots array) is what changes,
// which the save tracker must write (the spike checks both).
//
// A sticky note's pop-up moves with its note, right after it, so a file never
// has a pop-up far from its parent (viewers tie them by /Parent and /Popup,
// which a move never touches).
import { acquirePage, rawCall } from '../../src/workers/render/pdfium.ts';
import type { Engine } from '../s34-measure-markups/engine.ts';
import type { Session } from '../s36-page-content/session.ts';

export type Arrange = 'front' | 'back' | 'forward' | 'backward';

const POPUP = 16;

interface Heap {
  wasmExports: { malloc(n: number): number; free(p: number): void };
  HEAPU8: Uint8Array;
  setValue(ptr: number, v: number, t: 'i32'): void;
}

function nameOf(e: Engine, annot: number): string {
  const heap = e.mod.pdfium as unknown as Heap;
  const n = rawCall(e.mod, 'FPDFAnnot_GetStringValue', annot, 'NM', 0, 0);
  if (n <= 2) return '';
  const buf = heap.wasmExports.malloc(n);
  try {
    rawCall(e.mod, 'FPDFAnnot_GetStringValue', annot, 'NM', buf, n);
    let s = '';
    for (let k = 0; k + 1 < n - 2; k += 2)
      s += String.fromCharCode(
        (heap.HEAPU8[buf + k] ?? 0) | ((heap.HEAPU8[buf + k + 1] ?? 0) << 8),
      );
    return s;
  } finally {
    heap.wasmExports.free(buf);
  }
}

export interface Entry {
  id: string;
  subtype: number;
  /** For a pop-up: its parent's /NM. */
  parent?: string;
}

/** The page's annotations in /Annots order, as PDFium has them now. */
export function annotOrder(e: Engine, docId: string, page: number): Entry[] {
  const ref = acquirePage(e.native, docId, page);
  try {
    const n = rawCall(e.mod, 'FPDFPage_GetAnnotCount', ref.pagePtr);
    const out: Entry[] = [];
    for (let i = 0; i < n; i++) {
      const a = rawCall(e.mod, 'FPDFPage_GetAnnot', ref.pagePtr, i);
      try {
        const subtype = rawCall(e.mod, 'FPDFAnnot_GetSubtype', a);
        const entry: Entry = { id: nameOf(e, a), subtype };
        if (subtype === POPUP) {
          const p = rawCall(e.mod, 'FPDFAnnot_GetLinkedAnnot', a, 'Parent');
          if (p) {
            entry.parent = nameOf(e, p);
            rawCall(e.mod, 'FPDFPage_CloseAnnot', p);
          }
        }
        out.push(entry);
      } finally {
        rawCall(e.mod, 'FPDFPage_CloseAnnot', a);
      }
    }
    return out;
  } finally {
    ref.release();
  }
}

/**
 * Where the markup `id` (and its pop-up) goes for `how`, as the indices to
 * move and the index the first lands on; null when it is already there.
 * Forward and backward step past one other markup (pop-ups are not steps).
 */
export function plan(
  order: readonly Entry[],
  id: string,
  how: Arrange,
): { move: number[]; to: number } | null {
  const at = order.findIndex((x) => x.id === id && x.subtype !== POPUP);
  if (at < 0) return null;
  const move = [at];
  const pop = order.findIndex((x) => x.subtype === POPUP && x.parent === id);
  if (pop >= 0) move.push(pop);
  // The others, in order, with the moved ones taken out; `k` is where they go back in.
  const rest = order.map((_, i) => i).filter((i) => !move.includes(i));
  const isStep = (i: number): boolean => {
    const x = order[i];
    return !!x && !(x.subtype === POPUP && x.parent);
  };
  let k: number;
  if (how === 'front') k = rest.length;
  else if (how === 'back') k = 0;
  else if (how === 'forward') {
    const next = rest.find((i) => i > at && isStep(i));
    if (next === undefined) return null;
    k = rest.indexOf(next) + 1;
    // Past the next markup's own pop-up too.
    while (k < rest.length && order[rest[k] ?? -1]?.parent === order[next]?.id) k++;
  } else {
    const prev = [...rest].reverse().find((i) => i < at && isStep(i));
    if (prev === undefined) return null;
    k = rest.indexOf(prev);
  }
  const final = [...rest.slice(0, k), ...move, ...rest.slice(k)];
  if (final.every((v, i) => v === i)) return null;
  return { move, to: k };
}

/** Arrange as the Render worker would run it, recorded for Ctrl+S. */
export function arrange(s: Session, page: number, id: string, how: Arrange): boolean {
  const e = s.e;
  const p = plan(annotOrder(e, s.doc.id, page), id, how);
  if (!p) return false;
  const heap = e.mod.pdfium as unknown as Heap;
  const ref = acquirePage(e.native, s.doc.id, page);
  const buf = heap.wasmExports.malloc(4 * p.move.length);
  let ok = false;
  try {
    p.move.forEach((v, i) => {
      heap.setValue(buf + 4 * i, v, 'i32');
    });
    ok = !!rawCall(e.mod, 'EPDFPage_MoveAnnots', ref.pagePtr, buf, p.move.length, p.to);
  } finally {
    heap.wasmExports.free(buf);
    ref.release();
  }
  // The page (its /Annots) is what changed: the tracker writes it with the next save.
  if (ok) e.tracker.recordMutation('updatePageAnnotation', [s.doc, s.doc.pages[page], {}]);
  return ok;
}
