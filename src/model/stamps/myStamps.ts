// My stamps (M16-13, D-98, plan Q20): the person's own stamp designs, kept on
// this device (IndexedDB `myStamps`, listed on the Privacy page) and written
// to a collection file (`name.triya-stamps.json`, docs/formats/
// triya-stamps-v1.md) when exported. A record is checked field by field when
// read (`myStampFrom`); the blanks' last answers are remembered with it and
// never exported. A stamp is a design, or a picture (M16-15: a PNG, a JPG or
// a PDF page from a file, the clipboard or an area of a page); one that came
// with an imported collection keeps the name of its set. Pure.
import { DEFAULT_BODY_FONT, DEFAULT_TITLE_FONT, designFrom, type StampDesign } from './design';
import {
  PICTURE_MAX_BYTES,
  PICTURE_TYPES,
  fromBase64,
  pictureFrom,
  toBase64,
  type StampPicture,
} from './picture';
import { cleanValues, type Values } from './values';

export interface MyStamp {
  id: string;
  /** Its name in the lists (the person's words). */
  name: string;
  /** The design; for a picture stamp its name as plain words (where only words can be shown). */
  design: StampDesign;
  /** A picture stamp's picture (M16-15). */
  picture?: StampPicture;
  /** The imported set it belongs to (M16-15); none: My stamps. */
  set?: string;
  /** The named blanks' last answers (plan §13), by blank name. */
  blanks: Values;
  /** Epoch ms. */
  created: number;
  modified: number;
}

/** A stamp's name is at most this long (characters). */
export const MAX_STAMP_NAME = 80;
/** My stamps kept at most (a collection file holds no more either). */
export const MAX_MY_STAMPS = 500;

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** A name cleaned for keeping: one line, trimmed, at most MAX_STAMP_NAME characters. */
export function cleanStampName(s: string): string {
  return Array.from(s.replace(/\s+/gu, ' ').trim()).slice(0, MAX_STAMP_NAME).join('');
}

/** The words that stand for a picture stamp where a design is asked for: its name. */
export function pictureWords(name: string): StampDesign {
  return {
    layout: 'word',
    // Braces would read as a blank to fill in.
    title: name.replace(/[{}]/gu, ''),
    shape: 'none',
    border: 'single',
    color: '#000000',
    titleFont: DEFAULT_TITLE_FONT,
    bodyFont: DEFAULT_BODY_FONT,
  };
}

/** A stored record checked field by field; null when it is not one. */
export function myStampFrom(v: unknown): MyStamp | null {
  if (!isObj(v) || typeof v['id'] !== 'string' || !v['id']) return null;
  const name = typeof v['name'] === 'string' ? cleanStampName(v['name']) : '';
  if (!name) return null;
  const picture = v['picture'] === undefined ? null : pictureFrom(v['picture']);
  if (v['picture'] !== undefined && !picture) return null;
  const design = picture ? pictureWords(name) : designFrom(v['design']);
  if (!design) return null;
  // A stamp of the person's own is never the scheme's review status stamp (M16-14).
  delete design.status;
  const time = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
  const set = typeof v['set'] === 'string' ? cleanStampName(v['set']) : '';
  return {
    id: v['id'],
    name,
    design,
    ...(picture ? { picture } : {}),
    ...(set ? { set } : {}),
    blanks: !picture && isObj(v['blanks']) ? cleanValues(design, v['blanks']) : {},
    created: time(v['created']),
    modified: time(v['modified']),
  };
}

/** `name`, or `name (2)`, `name (3)` … when the list already has it (case ignored). */
export function uniqueStampName(name: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((n) => n.toLocaleLowerCase()));
  if (!used.has(name.toLocaleLowerCase())) return name;
  for (let i = 2; ; i++) {
    const next = `${name} (${String(i)})`;
    if (!used.has(next.toLocaleLowerCase())) return next;
  }
}

/** The format's name and version (docs/formats/triya-stamps-v1.md). */
export const COLLECTION_FORMAT = 'triya-stamps';
export const COLLECTION_VERSION = 1;
export const COLLECTION_SUFFIX = '.triya-stamps.json';

/** A collection file is read up to this size (pictures included). */
export const COLLECTION_MAX_BYTES = 64 * 1024 * 1024;

/** One stamp of a collection: a design or a picture, by name. */
export interface CollectionStamp {
  name: string;
  design?: StampDesign;
  picture?: StampPicture;
}

/**
 * A collection file's text: the set's name and each stamp's name with its
 * design, or its picture as base64. Never the blanks' answers (they are the
 * person's, not the design's), never a PDF picture's thumbnail (made again
 * when read).
 */
export function collectionText(
  name: string,
  stamps: readonly CollectionStamp[],
  now: Date,
): string {
  return `${JSON.stringify(
    {
      format: COLLECTION_FORMAT,
      version: COLLECTION_VERSION,
      name,
      exported: now.toISOString(),
      stamps: stamps.slice(0, MAX_MY_STAMPS).map((s) =>
        s.picture
          ? {
              name: s.name,
              picture: {
                type: s.picture.type,
                width: Math.round(s.picture.width * 100) / 100,
                height: Math.round(s.picture.height * 100) / 100,
                data: toBase64(new Uint8Array(s.picture.data)),
              },
            }
          : { name: s.name, design: s.design },
      ),
    },
    null,
    2,
  )}\n`;
}

export type CollectionProblem = 'notCollection' | 'version' | 'empty';

export interface CollectionRead {
  name: string;
  stamps: CollectionStamp[];
  /** Entries left out: not a stamp this version can read. */
  skipped: number;
}

/**
 * A collection file's parsed JSON checked against the format (docs/formats/
 * triya-stamps-v1.md): data only, every stamp checked field by field, a
 * picture by its own bytes. A stamp that is not one is left out and counted.
 */
export function collectionFrom(
  v: unknown,
): { ok: true; collection: CollectionRead } | { ok: false; problem: CollectionProblem } {
  if (!isObj(v) || v['format'] !== COLLECTION_FORMAT || !Array.isArray(v['stamps']))
    return { ok: false, problem: 'notCollection' };
  if (v['version'] !== COLLECTION_VERSION) return { ok: false, problem: 'version' };
  const stamps: CollectionStamp[] = [];
  let skipped = 0;
  for (const raw of v['stamps'].slice(0, MAX_MY_STAMPS)) {
    const name = isObj(raw) && typeof raw['name'] === 'string' ? cleanStampName(raw['name']) : '';
    if (!isObj(raw) || !name) {
      skipped++;
      continue;
    }
    const p = raw['picture'];
    if (isObj(p)) {
      const bytes =
        typeof p['data'] === 'string' && (PICTURE_TYPES as readonly unknown[]).includes(p['type'])
          ? fromBase64(p['data'], PICTURE_MAX_BYTES)
          : null;
      const picture = bytes ? pictureFrom({ ...p, data: bytes, thumb: undefined }) : null;
      if (picture) stamps.push({ name, picture });
      else skipped++;
      continue;
    }
    const design = designFrom(raw['design']);
    if (!design) {
      skipped++;
      continue;
    }
    // An imported stamp is the person's own: never the scheme's status stamp (M16-14).
    delete design.status;
    stamps.push({ name, design });
  }
  skipped += Math.max(0, v['stamps'].length - MAX_MY_STAMPS);
  if (stamps.length === 0) return { ok: false, problem: 'empty' };
  const name = typeof v['name'] === 'string' ? cleanStampName(v['name']) : '';
  return { ok: true, collection: { name, stamps, skipped } };
}

/** A file name for a collection called `name` ("My stamps" → "My stamps.triya-stamps.json"). */
export function collectionFileName(name: string): string {
  const safe = name
    // eslint-disable-next-line no-control-regex -- characters no file system takes
    .replace(/[\u0000-\u001f<>:"/\\|?*]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return `${safe || 'stamps'}${COLLECTION_SUFFIX}`;
}
