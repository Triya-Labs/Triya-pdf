// Triya data that came with a JSON v3 import (M15-15, D-88, ADR-036
// Amendment 3): each imported markup's entry (a measurement's tool, label,
// count group and number, cutouts, depth, curve points, own units; a
// summary's scope), kept by document and /NM next to the file's own entries
// (pageData.ts reads both, these first). The page's /PieceInfo is then staged
// as for any measurement (pageData.ts `stagePageData`), so it rides the next
// Ctrl+S revision (rule 7). Kept through Undo and Redo: an entry whose markup
// is not in the document is never written, and comes back with it.
import { documentStore } from '../../app/store/documentStore';
import type { PdfJson } from '../../model/pdf/wire';

const byDoc = new Map<string, Map<string, PdfJson>>();

/** The imported entry of a markup, if one came with it. */
export function importedEntry(docId: string, nm: string): PdfJson | undefined {
  return byDoc.get(docId)?.get(nm);
}

/** The imported entry of a markup in any open document (the page renderer has no document). */
export function importedEntryAnywhere(nm: string): PdfJson | undefined {
  for (const m of byDoc.values()) {
    const e = m.get(nm);
    if (e !== undefined) return e;
  }
  return undefined;
}

/** Keeps these entries (by /NM) for the document; a later import of the same /NM replaces it. */
export function setImportedEntries(docId: string, entries: ReadonlyMap<string, PdfJson>): void {
  if (entries.size === 0) return;
  let m = byDoc.get(docId);
  if (!m) {
    m = new Map();
    byDoc.set(docId, m);
  }
  for (const [nm, e] of entries) m.set(nm, e);
}

/**
 * Triya stamps' entries that came with a JSON v3 import (M16-13, D-98; the
 * page's /Stamps entry: the design and its values), kept the same way.
 */
const stampsByDoc = new Map<string, Map<string, PdfJson>>();

/** The imported stamp entry of a markup, if one came with it. */
export function importedStamp(docId: string, nm: string): PdfJson | undefined {
  return stampsByDoc.get(docId)?.get(nm);
}

/** Keeps these stamp entries (by /NM) for the document; a later import of the same /NM replaces it. */
export function setImportedStamps(docId: string, entries: ReadonlyMap<string, PdfJson>): void {
  if (entries.size === 0) return;
  let m = stampsByDoc.get(docId);
  if (!m) {
    m = new Map();
    stampsByDoc.set(docId, m);
  }
  for (const [nm, e] of entries) m.set(nm, e);
}

/** Forget a closed document's entries. */
documentStore.subscribe((s, prev) => {
  if (s.docs === prev.docs) return;
  for (const id of byDoc.keys()) if (!(id in s.docs)) byDoc.delete(id);
  for (const id of stampsByDoc.keys()) if (!(id in s.docs)) stampsByDoc.delete(id);
});
