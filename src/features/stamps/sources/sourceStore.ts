// Picture stamps and collections (M16-15, D-98, plan §15): the state of the
// dialogs that bring a stamp in from a file, the clipboard or an area of the
// page, export stamps as a collection file, delete an imported set and place
// one stamp on many pages. The dialogs are their own chunk, loaded when first
// opened (SourceDialogs.tsx).
import { createStore, useStore } from 'zustand';
import type { MessageKey } from '../../../i18n';
import type { StampPicture } from '../../../model/stamps/picture';
import type { GalleryStamp } from '../gallery/catalog';

export type SourceKind = 'file' | 'clipboard' | 'area';

/** The picture stamp being named: from a file (chosen in the dialog), the clipboard or an area. */
export interface Naming {
  from: SourceKind;
  /** The picture, once there is one (From File starts without). */
  picture: StampPicture | null;
  /** The name offered. */
  name: string;
  /** A PDF with several pages: the file, so another page can be chosen. */
  pdf?: { data: ArrayBuffer; pages: number; page: number };
}

/** Export: the selected stamp and the set it is shown in. */
export interface Exporting {
  /** The selected stamp, or null (the whole set only). */
  stamp: GalleryStamp | null;
  set: { name: string; stamps: GalleryStamp[] };
}

/** Place on Pages: a stamp by its key, or a placed Triya stamp of the document. */
export type PagesOpen = { key: string } | { docId: string; annotId: string };

interface SourceState {
  naming: Naming | null;
  /** Reading a file or an area (the dialog shows it; the palette's buttons wait). */
  busy: boolean;
  problem: MessageKey | null;
  exporting: Exporting | null;
  /** An imported set to delete, waiting for its confirmation. */
  deletingSet: string | null;
  pages: PagesOpen | null;
  /** The palette's status line, from an action that ran outside it. */
  note: { text: string; seq: number } | null;
  /** A stamp the palette should select (one just added). */
  select: { key: string; seq: number } | null;
}

export const sourceStore = createStore<SourceState>()(() => ({
  naming: null,
  busy: false,
  problem: null,
  exporting: null,
  deletingSet: null,
  pages: null,
  note: null,
  select: null,
}));

export function useSources<T>(pick: (s: SourceState) => T): T {
  return useStore(sourceStore, pick);
}

let seq = 0;
/** A line for the palette's status (it also reads it out). */
export function noteSource(text: string): void {
  sourceStore.setState({ note: { text, seq: ++seq } });
}

/** Asks the palette to select a stamp just added. */
export function selectInPalette(key: string): void {
  sourceStore.setState({ select: { key, seq: ++seq } });
}

export function openPlaceOnPages(open: PagesOpen): void {
  sourceStore.setState({ pages: open });
}
