// The print job's pages (D-25, D-97, §7.13; M2-15, M16-08): which pages and
// regions the range picks, their displayed sizes, and Print as image: each
// built sheet drawn in bands in the Work worker and encoded as PNG in the
// encoder worker. The main thread only passes transferred buffers along
// (rule 1); each band is a checkpoint for Cancel (rule 2).
import type { SelectionCapability } from '@embedpdf/plugin-selection';
import { documentStore } from '../../app/store/documentStore';
import type { Sheet } from '../../model/print/layout';
import { capability, hostStore, renderEngine, workClient } from '../view/host';
import { cropPages } from '../pages/crop';
import {
  bands,
  parseRange,
  rasterSize,
  type PageBox,
  type PrintOptions,
  type RangeResult,
  type Target,
} from './options';
import type { PictureSheet } from './printFrame';
import { printLayersFor } from '../view/viewLayers';

export class PrintCancelled extends Error {
  constructor() {
    super('cancelled');
    this.name = 'PrintCancelled';
  }
}

/** The visible part of the current page in the viewport, in page points (null: none shown). */
export function viewRegion(docId: string): Target | null {
  const slice = documentStore.getState().docs[docId];
  if (!slice) return null;
  const { page, scale, rotation } = slice.view;
  const vp = document.querySelector<HTMLElement>('#document-panel .viewport');
  const content = vp?.querySelector<HTMLElement>(`[data-page="${String(page)}"] .page-content`);
  if (!vp || !content) return null;
  // A rotated view isn't mapped back to page space: print the whole page.
  if (rotation !== 0) return { pageIndex: page, region: null };
  const v = vp.getBoundingClientRect();
  const c = content.getBoundingClientRect();
  const left = Math.max(v.left, c.left);
  const top = Math.max(v.top, c.top);
  const right = Math.min(v.right, c.right);
  const bottom = Math.min(v.bottom, c.bottom);
  if (right <= left || bottom <= top) return null;
  return {
    pageIndex: page,
    region: {
      x: (left - c.left) / scale,
      y: (top - c.top) / scale,
      width: (right - left) / scale,
      height: (bottom - top) / scale,
    },
  };
}

/** The bounds of the current text selection on its first page (null: nothing selected). */
export function selectionRegion(docId: string): Target | null {
  const registry = hostStore.getState().registry;
  const sel = registry ? capability<SelectionCapability>(registry, 'selection') : null;
  const first = sel?.forDocument(docId).getBoundingRects()[0];
  if (!first) return null;
  const r = first.rect;
  return {
    pageIndex: first.page,
    region: { x: r.origin.x, y: r.origin.y, width: r.size.width, height: r.size.height },
  };
}

/** What the options select, or why they can't be printed. */
export function targetsOf(
  docId: string,
  opts: PrintOptions,
): { ok: true; targets: Target[] } | { ok: false; error: string } {
  const slice = documentStore.getState().docs[docId];
  if (!slice) return { ok: false, error: 'noDocument' };
  const count = slice.meta.pageCount;
  switch (opts.range) {
    case 'all':
      return { ok: true, targets: Array.from({ length: count }, (_, i) => whole(i)) };
    case 'current':
      return { ok: true, targets: [whole(slice.view.page)] };
    case 'view': {
      const t = viewRegion(docId);
      return t ? { ok: true, targets: [t] } : { ok: false, error: 'noView' };
    }
    case 'area': {
      const t = selectionRegion(docId);
      return t ? { ok: true, targets: [t] } : { ok: false, error: 'noSelection' };
    }
    case 'custom': {
      const r: RangeResult = parseRange(opts.custom, count);
      return r.ok ? { ok: true, targets: r.pages.map(whole) } : { ok: false, error: r.error };
    }
  }
}

const whole = (pageIndex: number): Target => ({ pageIndex, region: null });

/** Each page's displayed size and turns, as the viewer has them (unsaved page edits included). */
export function boxesOf(docId: string): PageBox[] {
  return cropPages(docId).map((p) => ({ width: p.width, height: p.height, rotation: p.rotation }));
}

/** The layers a print copy draws: as the view shows them, or undefined for the file's own. */
export function printLayersOf(
  docId: string,
  opts: Pick<PrintOptions, 'fileLayers'>,
): Record<number, boolean> | undefined {
  return opts.fileLayers ? undefined : printLayersFor(docId);
}

/**
 * Print as image: every built sheet (printBuild with target `pictures`) drawn
 * at `dpi` in bands. Progress counts bands; the signal stops it between bands.
 */
export async function drawSheets(
  printId: string,
  sheets: readonly Sheet[],
  dpi: number,
  signal: AbortSignal,
  onProgress: (p: { done: number; total: number }) => void,
): Promise<PictureSheet[]> {
  const work = workClient();
  const plan = sheets.map((sh) => {
    const raster = rasterSize(sh, dpi);
    return { sh, raster, bands: bands(raster.height) };
  });
  const total = plan.reduce((n, p) => n + p.bands.length, 0);
  let done = 0;
  onProgress({ done, total });
  const out: PictureSheet[] = [];
  for (const [i, p] of plan.entries()) {
    const encoded: Promise<Blob>[] = [];
    for (const b of p.bands) {
      if (signal.aborted) throw new PrintCancelled();
      const band = await work.run(
        'printBand',
        { printId, sheet: i, scale: p.raster.scale, top: b.top, rows: b.rows },
        { signal },
      ).promise;
      // Encoding overlaps the next band's render.
      encoded.push(
        renderEngine().encoder.call(
          'encode',
          { data: band.data, width: band.width, height: band.height, type: 'image/png' },
          { transfer: [band.data.buffer] },
        ).promise,
      );
      onProgress({ done: ++done, total });
    }
    out.push({ bands: await Promise.all(encoded), width: p.sh.width, height: p.sh.height });
  }
  return out;
}
