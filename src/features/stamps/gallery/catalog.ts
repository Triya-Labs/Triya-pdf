// Every stamp the gallery and the Stamps Palette offer (M16-14, D-98, plan
// §14), by set: My stamps (this device), the eight built-in sets with their
// words in the UI language, and Review status, one stamp per code of the
// active status scheme (D-23). A stamp is known by its key (galleryModel.ts);
// the tool, Recent and Favourites keep keys and look the stamp up here.
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { msg, t, type MessageKey } from '../../../i18n';
import {
  BUILT_IN_SETS,
  BUILT_IN_STAMPS,
  builtInDesign,
  SET_NAMES,
  statusDesign,
} from '../../../model/stamps/builtIn';
import type { StampDesign } from '../../../model/stamps/design';
import type { MyStamp } from '../../../model/stamps/myStamps';
import type { StampPicture } from '../../../model/stamps/picture';
import type { StatusCode, StatusScheme } from '../../../model/statusScheme';
import type { Values } from '../../../model/stamps/values';
import { importedSets, myStampsStore, rememberBlanks, useMyStamps } from '../my/myStampsStore';
import { activeScheme, useSchemes } from '../schemes/schemeStore';
import { builtInKey, keyKind, statusKey } from './galleryModel';
import { galleryStore } from './galleryStore';

/** The sets' ids: My stamps, the built-in sets, Review status. */
export const MY_SET = 'my';
export const STATUS_SET = 'status';

export interface GalleryStamp {
  key: string;
  set: string;
  /** Its name in the lists. */
  name: string;
  setName: string;
  /** The design with its `{token}`s. */
  design: StampDesign;
  /** Its blanks as answered last. */
  blanks: Values;
  /** Built in (or from the scheme): never changed or deleted. */
  fixed: boolean;
  /** A My stamp's id. */
  myId?: string;
  /** A picture stamp's picture (M16-15): placed as it is, never drawn from the design. */
  picture?: StampPicture;
}

export interface GallerySet {
  id: string;
  name: string;
  stamps: GalleryStamp[];
}

const tr = (k: MessageKey): string => t(k);

const labelOf = (c: StatusCode): string => (c.labelKey ? t(c.labelKey as never) : (c.label ?? ''));

/** An imported set's id among the sets (M16-15): `set:Site office stamps`. */
export const importedSetId = (name: string): string => `set:${name}`;
/** The imported set a set id names, or null. */
export const importedSetName = (id: string): string | null =>
  id.startsWith('set:') ? id.slice(4) : null;

function myStamp(s: MyStamp, myName: string): GalleryStamp {
  return {
    key: s.id,
    set: s.set ? importedSetId(s.set) : MY_SET,
    name: s.name,
    setName: s.set ?? myName,
    design: s.design,
    blanks: s.blanks,
    fixed: false,
    myId: s.id,
    ...(s.picture ? { picture: s.picture } : {}),
  };
}

function statusStamp(c: StatusCode, setName: string): GalleryStamp {
  const label = labelOf(c);
  const key = statusKey(c.code);
  return {
    key,
    set: STATUS_SET,
    name: `${c.code} ${label}`.trim(),
    setName,
    design: statusDesign({ code: c.code, label, color: c.color }),
    blanks: galleryStore.getState().blanks[key] ?? {},
    fixed: true,
  };
}

/** The sets in the gallery's order, as they are now. */
export function catalog(
  my: readonly MyStamp[] = myStampsStore.getState().list,
  scheme: StatusScheme = activeScheme(),
): GallerySet[] {
  const blanks = galleryStore.getState().blanks;
  const myName = t(msg('stamps.set.my'));
  const statusName = t(msg('stamps.set.status'));
  return [
    { id: MY_SET, name: myName, stamps: my.filter((s) => !s.set).map((s) => myStamp(s, myName)) },
    // Imported collections, each a set of its own (M16-15).
    ...importedSets(my).map((set): GallerySet => ({
      id: importedSetId(set),
      name: set,
      stamps: my.filter((s) => s.set === set).map((s) => myStamp(s, myName)),
    })),
    ...BUILT_IN_SETS.map((set): GallerySet => {
      const name = t(SET_NAMES[set]);
      return {
        id: set,
        name,
        stamps: BUILT_IN_STAMPS.filter((b) => b.set === set).map((b): GalleryStamp => {
          const key = builtInKey(b.id);
          return {
            key,
            set,
            name: t(b.words),
            setName: name,
            design: builtInDesign(b, tr),
            blanks: blanks[key] ?? {},
            fixed: true,
          };
        }),
      };
    }),
    {
      id: STATUS_SET,
      name: statusName,
      stamps: scheme.codes.map((c) => statusStamp(c, statusName)),
    },
  ];
}

/** The stamp a key names now, or null (a deleted My stamp, a code the scheme no longer has). */
export function stampByKey(key: string | null): GalleryStamp | null {
  if (!key) return null;
  const k = keyKind(key);
  if (k.kind === 'my') {
    const s = myStampsStore.getState().list.find((m) => m.id === k.id);
    return s ? myStamp(s, t(msg('stamps.set.my'))) : null;
  }
  if (k.kind === 'status') {
    const c = activeScheme().codes.find((x) => x.code === k.code);
    return c ? statusStamp(c, t(msg('stamps.set.status'))) : null;
  }
  const b = BUILT_IN_STAMPS.find((x) => x.id === k.id);
  if (!b) return null;
  return {
    key,
    set: b.set,
    name: t(b.words),
    setName: t(SET_NAMES[b.set]),
    design: builtInDesign(b, tr),
    blanks: galleryStore.getState().blanks[key] ?? {},
    fixed: true,
  };
}

/** Keeps a stamp's blanks as answered: with a My stamp on this device, else for this session. */
export function rememberAnswers(key: string, values: Values): void {
  if (keyKind(key).kind === 'my') void rememberBlanks(key, values);
  else galleryStore.setState((s) => ({ blanks: { ...s.blanks, [key]: values } }));
}

/** The stamp the Stamp button places when none was used yet: Standard › Approved. */
export const FIRST_STAMP = builtInKey('standard.approved');

/** The sets, kept current with My stamps, the active scheme and the UI language. */
export function useCatalog(): GallerySet[] {
  const { i18n } = useTranslation();
  const my = useMyStamps((s) => s.list);
  const activeId = useSchemes((s) => s.activeId);
  const custom = useSchemes((s) => s.custom);
  const lang = i18n.language;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the scheme and the language are read inside
  return useMemo(() => catalog(my), [my, activeId, custom, lang]);
}
