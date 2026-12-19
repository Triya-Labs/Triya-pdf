// Stamp state (M3-14): each document's number and revision (asked once per
// document, kept in memory for the session and written only into its stamps
// and its CRS). `StampImage` is a picture as the plugin places it (stampTools.ts).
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
}

export const stampStore = createStore<StampState>()(() => ({
  docInfo: {},
}));

export function useStamps<T>(selector: (s: StampState) => T): T {
  return useStore(stampStore, selector);
}
