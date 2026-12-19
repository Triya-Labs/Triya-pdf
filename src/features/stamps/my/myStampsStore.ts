// My stamps on this device (M16-13, D-98, plan §13): read once from IndexedDB
// (`myStamps`, model/stamps/myStamps.ts checks each record) and kept current
// here; the stamp the tool places (the last one used), the maker's and the
// blanks dialog's state, and the blanks' answers kept "for every stamp until
// I change tools". Emptied by "Clear all local data" (which offers Export
// first, LocalData.tsx).
import { createStore, useStore } from 'zustand';
import { recordError } from '../../../app/diagnostics';
import type { StampDesign } from '../../../model/stamps/design';
import {
  MAX_MY_STAMPS,
  cleanStampName,
  myStampFrom,
  uniqueStampName,
  type CollectionStamp,
  type MyStamp,
} from '../../../model/stamps/myStamps';
import type { StampPicture } from '../../../model/stamps/picture';
import { cleanValues, type Values } from '../../../model/stamps/values';
import { appDb } from '../../../storage/appDb';
import { forgetStamp } from '../gallery/galleryStore';

/** What the maker opens on: a new stamp (from a design, or a fresh one), or a stamp to change. */
export type MakerOpen =
  { mode: 'new'; from?: StampDesign; name?: string } | { mode: 'edit'; id: string };

/** Where a stamp goes: a point (natural size), a dragged box, or the page's centre. */
export type Placement =
  | { at: { x: number; y: number } }
  | { box: { origin: { x: number; y: number }; size: { width: number; height: number } } }
  | 'centre';

/** The blanks asked before a placing: the stamp, then what to do with the answers. */
export interface BlanksAsk {
  id: string;
  /** Where the stamp goes once answered (null: the tool waits for a click). */
  then: { docId: string; page: number; where: Placement } | null;
}

/** Answers given for a stamp's blanks: used once, or kept until the tool changes. */
export interface Answers {
  id: string;
  values: Values;
  keep: boolean;
}

interface MyStampsState {
  list: MyStamp[];
  loaded: boolean;
  /** The stamp the tool places (the last one picked or made): its key (gallery/galleryModel.ts). */
  current: string | null;
  maker: MakerOpen | null;
  blanks: BlanksAsk | null;
  /** The answers to place the next stamp with (kept "until I change tools" or used once). */
  answers: Answers | null;
  /** A stamp to delete, waiting for its confirmation. */
  deleting: string | null;
}

export const myStampsStore = createStore<MyStampsState>()(() => ({
  list: [],
  loaded: false,
  current: null,
  maker: null,
  blanks: null,
  answers: null,
  deleting: null,
}));

export function useMyStamps<T>(pick: (s: MyStampsState) => T): T {
  return useStore(myStampsStore, pick);
}

const byName = (a: MyStamp, b: MyStamp): number =>
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });

let loading: Promise<void> | null = null;

/** Reads My stamps once (again after Clear all local data). */
export function loadMyStamps(): Promise<void> {
  if (myStampsStore.getState().loaded) return Promise.resolve();
  loading ??= (async () => {
    try {
      const db = await appDb();
      const list = (await db.listMyStamps())
        .map(myStampFrom)
        .filter((s): s is MyStamp => s !== null)
        .sort(byName);
      myStampsStore.setState((s) => ({
        list,
        loaded: true,
        // A built-in or a status stamp is not in the list (gallery/catalog.ts).
        current:
          s.current &&
          (/^(builtin|status):/u.test(s.current) || list.some((m) => m.id === s.current))
            ? s.current
            : null,
      }));
    } catch (err) {
      recordError('stamps.myStamps', err);
      myStampsStore.setState({ loaded: true });
    } finally {
      loading = null;
    }
  })();
  return loading;
}

/** After "Clear all local data": none, read again when next needed. */
export function resetMyStamps(): void {
  myStampsStore.setState({
    list: [],
    loaded: false,
    current: null,
    maker: null,
    blanks: null,
    answers: null,
    deleting: null,
  });
}

export const myStampById = (id: string | null): MyStamp | null =>
  id ? (myStampsStore.getState().list.find((s) => s.id === id) ?? null) : null;

let seq = 0;
const newId = (): string => `stamp-${Date.now().toString(36)}-${String(++seq)}`;

async function put(stamp: MyStamp): Promise<boolean> {
  try {
    await (await appDb()).putMyStamp(stamp);
    return true;
  } catch (err) {
    recordError('stamps.myStamps', err);
    return false;
  }
}

/**
 * Saves a design under `name`: a new stamp (its name made unique), or the
 * stamp `id` changed. Its id, or null when it could not be kept (the list is
 * full, or the device refused).
 */
export async function saveMyStamp(
  design: StampDesign,
  name: string,
  id?: string,
): Promise<string | null> {
  await loadMyStamps();
  const { list } = myStampsStore.getState();
  const was = id ? list.find((s) => s.id === id) : undefined;
  if (!was && list.length >= MAX_MY_STAMPS) return null;
  const clean = cleanStampName(name);
  const others = list.filter((s) => s.id !== was?.id).map((s) => s.name);
  const now = Date.now();
  const stamp = myStampFrom({
    id: was?.id ?? newId(),
    name: uniqueStampName(clean, others),
    // A picture stamp keeps its picture (a rename); its set stays its set.
    ...(was?.picture ? { picture: was.picture } : { design }),
    ...(was?.set ? { set: was.set } : {}),
    // The answers kept for blanks the design still has.
    blanks: was ? cleanValues(design, was.blanks) : {},
    created: was?.created ?? now,
    modified: now,
  });
  if (!stamp || !(await put(stamp))) return null;
  myStampsStore.setState((s) => ({
    list: [...s.list.filter((m) => m.id !== stamp.id), stamp].sort(byName),
    current: stamp.id,
  }));
  return stamp.id;
}

/**
 * Keeps a picture (a PNG, a JPG or a PDF page: From File, From Clipboard,
 * From Page Area, M16-15) as a new My stamp under `name` (made unique). Its
 * id, or null when it could not be kept.
 */
export async function savePictureStamp(
  picture: StampPicture,
  name: string,
): Promise<string | null> {
  await loadMyStamps();
  const { list } = myStampsStore.getState();
  if (list.length >= MAX_MY_STAMPS) return null;
  const now = Date.now();
  const stamp = myStampFrom({
    id: newId(),
    name: uniqueStampName(
      cleanStampName(name),
      list.map((s) => s.name),
    ),
    picture,
    created: now,
    modified: now,
  });
  if (!stamp || !(await put(stamp))) return null;
  myStampsStore.setState((s) => ({ list: [...s.list, stamp].sort(byName), current: stamp.id }));
  return stamp.id;
}

/** The names of the imported sets, in the list's order of first use. */
export const importedSets = (list: readonly MyStamp[]): string[] => [
  ...new Set(list.flatMap((s) => (s.set ? [s.set] : []))),
];

/**
 * Adds a collection's stamps as a set of their own named `set` (already made
 * unique among the sets). The number kept: fewer than given when My stamps
 * is full (500) or the device refuses.
 */
export async function importStampSet(
  set: string,
  stamps: readonly CollectionStamp[],
): Promise<number> {
  await loadMyStamps();
  const room = MAX_MY_STAMPS - myStampsStore.getState().list.length;
  // Names are kept as the file has them: unique within the set only.
  const taken: string[] = [];
  const now = Date.now();
  const kept: MyStamp[] = [];
  for (const c of stamps.slice(0, Math.max(0, room))) {
    const stamp = myStampFrom({
      id: newId(),
      name: uniqueStampName(cleanStampName(c.name), taken),
      ...(c.picture ? { picture: c.picture } : { design: c.design }),
      set,
      created: now,
      modified: now,
    });
    if (!stamp || !(await put(stamp))) continue;
    taken.push(stamp.name);
    kept.push(stamp);
  }
  if (kept.length) myStampsStore.setState((s) => ({ list: [...s.list, ...kept].sort(byName) }));
  return kept.length;
}

/** Deletes an imported set: every stamp in it. */
export async function deleteStampSet(set: string): Promise<void> {
  const ids = myStampsStore
    .getState()
    .list.filter((s) => s.set === set)
    .map((s) => s.id);
  for (const id of ids) await deleteMyStamp(id);
}

/** Keeps the blanks' answers with the stamp (asked again next time with these filled in). */
export async function rememberBlanks(id: string, values: Values): Promise<void> {
  const was = myStampById(id);
  if (!was) return;
  const stamp: MyStamp = { ...was, blanks: cleanValues(was.design, values) };
  myStampsStore.setState((s) => ({ list: s.list.map((m) => (m.id === id ? stamp : m)) }));
  await put(stamp);
}

export async function deleteMyStamp(id: string): Promise<void> {
  try {
    await (await appDb()).deleteMyStamp(id);
  } catch (err) {
    recordError('stamps.myStamps', err);
    return;
  }
  myStampsStore.setState((s) => ({
    list: s.list.filter((m) => m.id !== id),
    current: s.current === id ? null : s.current,
  }));
  forgetStamp(id);
}

export function openMaker(open: MakerOpen): void {
  myStampsStore.setState({ maker: open });
}

export function closeMaker(): void {
  myStampsStore.setState({ maker: null });
}
