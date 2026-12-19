// A JSON v3 import rebuilds what Triya PDF keeps beside the markups (M15-15,
// D-88, ADR-036 Amendment 3). Before the markups are copied, their Triya data
// is kept by /NM (measure/importedData.ts), so they come in as measurements
// and summaries at once. Once copied (one undo step, importComments.ts):
// - an entry follows a markup placed on another page box (its points and
//   fingerprint) and its page's data is staged (one Ctrl+S, rule 7);
// - original authors are kept as the file says (collab/authors.ts);
// - markups go onto their layers, found by name or made (layers/markupLayerStore.ts);
// - scales and viewports the target pages lack are added; one the page has
//   with another scale is kept, never changed without asking (counted);
// all in the import's undo step. Count groups join by name (a group is its
// name in Triya data). Each markup is announced as a markup event by the
// reload that brings it (collab/markupEvents.ts).
import type { PdfAnnotationObject } from '@embedpdf/models';
import type { PdfJson } from '../../../model/pdf/wire';
import type { TransferName } from '../../../workers/work/transferJobs';
import { importAuthors } from '../../collab/authors';
import { placeImported } from '../../layers/markupLayerStore';
import { setImportedEntries, setImportedStamps } from '../../measure/importedData';
import { fingerprintOf, stagePageData } from '../../measure/pageData';
import {
  changeScales,
  entriesOf,
  mediaBoxOf,
  scaleStore,
  scalesLoaded,
} from '../../measure/scaleStore';
import { pagesIdle } from '../../pages/pageOps';
import { joinStep } from '../historyJoin';
import { annotationCapability } from '../selection';
import type { JsonPlanItem } from './jsonImport';
import {
  isIdentity,
  layerPath,
  placeEntry,
  placeViewport,
  scalesToAdd,
  type Mat,
  type V3Parts,
} from './jsonV3';

/** What the file says about each planned markup, by its id in the file. */
export interface Planned {
  /** Source page (0-based). */
  page: number;
  data?: PdfJson;
  /** A Triya stamp's entry (M16-13). */
  stamp?: PdfJson;
  author?: string;
  layer?: number;
}

function plannedOf(items: readonly JsonPlanItem[]): Map<string, Planned> {
  const out = new Map<string, Planned>();
  const add = (id: string, page: number, t: JsonPlanItem['record']['triya']) => {
    out.set(id, {
      page,
      ...(t?.data !== undefined ? { data: t.data } : {}),
      ...(t?.stamp !== undefined ? { stamp: t.stamp } : {}),
      ...(t?.author !== undefined ? { author: t.author } : {}),
      ...(t?.layer !== undefined ? { layer: t.layer } : {}),
    });
  };
  for (const it of items) {
    add(it.record.id, it.record.page, it.record.triya);
    for (const r of it.replies) add(r.id, it.record.page, r.triya);
  }
  return out;
}

/**
 * Before the copy: the planned markups' Triya data, kept under the /NM they
 * will have (the file's own: v3 writes each markup's /NM in its comments PDF).
 */
export function beforeV3Import(
  docId: string,
  items: readonly JsonPlanItem[],
): Map<string, Planned> {
  const planned = plannedOf(items);
  const entries = new Map<string, PdfJson>();
  const stamps = new Map<string, PdfJson>();
  for (const [id, p] of planned) {
    if (p.data !== undefined) entries.set(id, p.data);
    if (p.stamp !== undefined) stamps.set(id, p.stamp);
  }
  setImportedEntries(docId, entries);
  setImportedStamps(docId, stamps);
  return planned;
}

export interface V3Result {
  /** Scales and viewports the file has that a target page has with another scale (kept). */
  keptScales: number;
}

/**
 * Resolves once the viewer holds every copied markup (the copy reloads its
 * annotations after the step is applied), or after `ms` at the latest.
 */
export function whenPresent(docId: string, nms: readonly string[], ms = 10_000): Promise<void> {
  const cap = annotationCapability();
  const scope = cap?.forDocument(docId);
  const all = (): boolean => {
    try {
      return nms.every((nm) => scope?.getAnnotationById(nm));
    } catch {
      return false;
    }
  };
  if (!cap || !scope || all()) return Promise.resolve();
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      off();
      resolve();
    };
    const timer = setTimeout(done, ms);
    const off = cap.onAnnotationEvent((e) => {
      if (e.type === 'loaded' && e.documentId === docId && all()) done();
    });
  });
}

/** After the copy (its undo step registered): everything else, joined to that step. */
export async function afterV3Import(
  docId: string,
  parts: V3Parts,
  planned: ReadonlyMap<string, Planned>,
  names: readonly TransferName[],
  targetOf: (srcPage: number) => number | null,
): Promise<V3Result> {
  await whenPresent(
    docId,
    names.filter((n) => planned.has(n.from)).map((n) => n.nm),
  );
  const scope = annotationCapability()?.forDocument(docId);
  const objectOf = (nm: string): PdfAnnotationObject | undefined =>
    scope?.getAnnotationById(nm)?.object;

  // Triya data under the /NM each markup got, following a markup placed elsewhere.
  const entries = new Map<string, PdfJson>();
  const stamps = new Map<string, PdfJson>();
  const pages = new Set<number>();
  const authors = new Map<string, string>();
  const layered: { nm: string; layer: number }[] = [];
  const matOfPage = new Map<number, Mat>();
  for (const n of names) {
    const p = planned.get(n.from);
    if (!p) continue;
    if (!matOfPage.has(p.page)) matOfPage.set(p.page, n.m);
    const a = objectOf(n.nm);
    if (p.data !== undefined && a) {
      const moved = !isIdentity(n.m);
      if (moved || n.nm !== n.from)
        entries.set(n.nm, moved ? placeEntry(p.data, n.m, fingerprintOf(docId, a)) : p.data);
      pages.add(a.pageIndex);
    }
    // A Triya stamp's design and values (M16-13): the same wherever it lands.
    if (p.stamp !== undefined && a) {
      if (n.nm !== n.from) stamps.set(n.nm, p.stamp);
      pages.add(a.pageIndex);
    }
    if (p.author !== undefined) authors.set(n.nm, p.author);
    if (p.layer !== undefined) layered.push({ nm: n.nm, layer: p.layer });
  }
  setImportedEntries(docId, entries);
  setImportedStamps(docId, stamps);
  if (scope)
    for (const page of pages)
      stagePageData(docId, page, () =>
        scope.getAnnotations({ pageIndex: page }).map((t) => t.object),
      );
  importAuthors(docId, authors);

  // A Redo of the import copies the markups again first, then stages these again.
  const ready = (): Promise<void> => pagesIdle(docId).then(() => scalesLoaded(docId));
  // Layers the document lacks are made in the file's order (the panel's order there).
  layered.sort((x, y) => x.layer - y.layer);
  await placeImported(
    docId,
    layered.map(({ nm, layer }) => ({ nm, path: layerPath(parts.layers, layer) })),
    'pages',
    ready,
  );

  // Scales the target pages lack (only pages that received markups).
  await scalesLoaded(docId);
  const st = scaleStore.getState();
  const lists = new Map<number, PdfJson[]>();
  let keptScales = 0;
  for (const s of parts.scales) {
    const m = matOfPage.get(s.page);
    const target = m ? targetOf(s.page) : null;
    if (!m || target === null) continue;
    const r = scalesToAdd(
      lists.get(target) ?? entriesOf(st, docId, target),
      s.vp.map((e) => placeViewport(e, m)),
      mediaBoxOf(st, docId, target),
    );
    keptScales += r.kept;
    if (r.list) lists.set(target, r.list);
  }
  if (lists.size)
    joinStep(() => {
      void changeScales(docId, lists, {
        note: false,
        topic: 'pages',
        ready,
        cameWith: new Set(names.map((n) => n.nm)),
      });
    });
  return { keptScales };
}
