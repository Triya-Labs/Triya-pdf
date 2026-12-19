// Stamp state (M3-14): each document's number and revision (asked once per
// document, kept in memory for the session and written only into its stamps
// and its CRS), and the image chosen for Image Stamp.
import { createStore, useStore } from 'zustand';

export interface DocInfo {
  docNo: string;
  rev: string;
}

export interface StampImage {
  data: ArrayBuffer;
  mimeType: 'image/png' | 'image/jpeg' | 'application/pdf';
  /** Placed size, points. */
  width: number;
  height: number;
  name: string;
}

interface StampState {
  docInfo: Record<string, DocInfo>;
  /** The Image Stamp dialog. */
  imageOpen: boolean;
  image: StampImage | null;
}

export const stampStore = createStore<StampState>()(() => ({
  docInfo: {},
  imageOpen: false,
  image: null,
}));

export function useStamps<T>(selector: (s: StampState) => T): T {
  return useStore(stampStore, selector);
}
