// What JSON v3 adds to an export (M15-15, D-88, ADR-036 Amendment 3): for each
// exported markup its Triya data entry as it is now (pageData.ts, the entry
// the next Ctrl+S would write), its original author (collab/authors.ts) and
// its markup layer; the layers used, with the layers they sit under; and the
// /VP scales and viewports of the pages the markups are on. Read from the
// stores already in memory (no document reading, rule 1).
import type { PdfAnnotationObject } from '@embedpdf/models';
import type { PdfJson } from '../../../model/pdf/wire';
import { originalAuthor } from '../../collab/authors';
import { docMarkup, ensureMarkupLayers } from '../../layers/markupLayerStore';
import { itemsFor, stampsFor } from '../../measure/pageData';
import { entriesOf, loadScales, scaleStore } from '../../measure/scaleStore';
import { layersForExport, type V3Triya } from '../transfer/jsonV3';
import type { JsonV3Out } from './annotationData';

/**
 * v3's parts for `exported` (the comments written, their replies included)
 * out of `all` (the document's annotations); `names`: the /NM each copy has
 * in the comments PDF, by the markup's id here.
 */
export async function jsonV3Out(
  docId: string,
  all: readonly PdfAnnotationObject[],
  exported: readonly PdfAnnotationObject[],
  names: Readonly<Record<string, string>>,
): Promise<JsonV3Out> {
  await loadScales(docId);
  await ensureMarkupLayers(docId);
  const layers = docMarkup(docId);
  const onPage = new Map<number, PdfAnnotationObject[]>();
  for (const a of all) {
    const list = onPage.get(a.pageIndex) ?? [];
    list.push(a);
    onPage.set(a.pageIndex, list);
  }
  const items = new Map<number, Map<string, PdfJson>>();
  const itemsOn = (page: number): Map<string, PdfJson> => {
    let m = items.get(page);
    if (!m) {
      m = itemsFor(docId, page, onPage.get(page) ?? []);
      items.set(page, m);
    }
    return m;
  };
  // Triya stamps' entries (M16-13), per page as the next Ctrl+S would write them.
  const stamps = new Map<number, Map<string, PdfJson>>();
  const stampsOn = (page: number): Map<string, PdfJson> => {
    let m = stamps.get(page);
    if (!m) {
      m = stampsFor(docId, page, onPage.get(page) ?? []);
      stamps.set(page, m);
    }
    return m;
  };
  const keyOf = (id: string): string | null => layers.assign[id] ?? null;
  const used = exported.flatMap((a) => {
    const k = keyOf(a.id);
    return k ? [k] : [];
  });
  const tree = layersForExport(layers.tree, used);
  const pages = [...new Set(exported.map((a) => a.pageIndex))].sort((a, b) => a - b);
  const st = scaleStore.getState();
  const scales = pages
    .map((page) => ({ page, vp: entriesOf(st, docId, page) }))
    .filter((s) => s.vp.length > 0);
  return {
    layers: tree.layers,
    scales,
    idOf: (id) => names[id] ?? id,
    triyaOf: (a) => {
      const out: V3Triya = {};
      const author = originalAuthor(docId, a);
      if (author !== undefined) out.author = author;
      const data = itemsOn(a.pageIndex).get(a.id);
      if (data !== undefined) out.data = data;
      const stamp = stampsOn(a.pageIndex).get(a.id);
      if (stamp !== undefined) out.stamp = stamp;
      const k = keyOf(a.id);
      const layer = k === null ? undefined : tree.index.get(k);
      if (layer !== undefined) out.layer = layer;
      return out;
    },
  };
}
