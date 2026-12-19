// The stamp gallery's state (M16-14, D-98): Recent, Favourites and the sets
// folded in the gallery, kept on this device (localStorage; listed on the
// Privacy page and removed by Clear all local data; stamp keys only, never a
// stamp's words or values), and, for the session, the Stamps Palette window
// and the answers last given to a built-in stamp's blanks.
import { createStore, useStore } from 'zustand';
import type { Values } from '../../../model/stamps/values';
import {
  cleanKeys,
  FAVOURITES_MAX,
  RECENT_MAX,
  toggledFavourite,
  withRecent,
} from './galleryModel';

/** localStorage key (storage names keep "pdftools", D-41). */
export const STAMP_GALLERY_STORAGE_KEY = 'pdftools.stampGallery';

/** Sets folded until the person opens them (the two used most stay open). */
const FOLDED_AT_FIRST = [
  'engineering',
  'signoff',
  'dated',
  'qaqc',
  'piping',
  'electrical',
  'civil',
];

interface Kept {
  recent: string[];
  favourites: string[];
  folded: string[];
}

interface GalleryState extends Kept {
  /** The Stamps Palette window, and the set it shows. */
  paletteOpen: boolean;
  paletteSet: string;
  /** A built-in stamp's blanks as answered last (this session), by stamp key. */
  blanks: Record<string, Values>;
}

function read(): Kept {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STAMP_GALLERY_STORAGE_KEY) ?? 'null');
    if (raw && typeof raw === 'object') {
      const r = raw as Record<string, unknown>;
      return {
        recent: cleanKeys(r['recent'], RECENT_MAX),
        favourites: cleanKeys(r['favourites'], FAVOURITES_MAX),
        folded: cleanKeys(r['folded'], 50),
      };
    }
  } catch {
    // Not readable: as new.
  }
  return { recent: [], favourites: [], folded: [...FOLDED_AT_FIRST] };
}

export const galleryStore = createStore<GalleryState>()(() => ({
  ...read(),
  paletteOpen: false,
  paletteSet: 'standard',
  blanks: {},
}));

export function useGallery<T>(pick: (s: GalleryState) => T): T {
  return useStore(galleryStore, pick);
}

function keep(): void {
  const { recent, favourites, folded } = galleryStore.getState();
  try {
    localStorage.setItem(STAMP_GALLERY_STORAGE_KEY, JSON.stringify({ recent, favourites, folded }));
  } catch {
    // Not kept (private window): still right until the app closes.
  }
}

/** A stamp was picked to place. */
export function noteStampUsed(key: string): void {
  galleryStore.setState((s) => ({ recent: withRecent(s.recent, key) }));
  keep();
}

export function toggleFavourite(key: string): void {
  galleryStore.setState((s) => ({ favourites: toggledFavourite(s.favourites, key) }));
  keep();
}

/** A stamp is gone (deleted from My stamps): out of Recent and Favourites. */
export function forgetStamp(key: string): void {
  galleryStore.setState((s) => ({
    recent: s.recent.filter((k) => k !== key),
    favourites: s.favourites.filter((k) => k !== key),
  }));
  keep();
}

export function setFolded(set: string, folded: boolean): void {
  galleryStore.setState((s) => ({
    folded: folded
      ? [...s.folded.filter((x) => x !== set), set]
      : s.folded.filter((x) => x !== set),
  }));
  keep();
}

export function openPalette(set?: string): void {
  galleryStore.setState((s) => ({ paletteOpen: true, paletteSet: set ?? s.paletteSet }));
}

export function closePalette(): void {
  galleryStore.setState({ paletteOpen: false });
}

/** Clear all local data. */
export function resetStampGallery(): void {
  galleryStore.setState({
    recent: [],
    favourites: [],
    folded: [...FOLDED_AT_FIRST],
    blanks: {},
  });
  try {
    localStorage.removeItem(STAMP_GALLERY_STORAGE_KEY);
  } catch {
    // nothing stored
  }
}
