// My stamps (M16-13, D-98, plan Q20): the person's own stamp designs, kept on
// this device (IndexedDB `myStamps`, listed on the Privacy page) and written
// to a collection file (`name.triya-stamps.json`, docs/formats/
// triya-stamps-v1.md) when exported. A record is checked field by field when
// read (`myStampFrom`); the blanks' last answers are remembered with it and
// never exported. Pure.
import { designFrom, type StampDesign } from './design';
import { cleanValues, type Values } from './values';

export interface MyStamp {
  id: string;
  /** Its name in the lists (the person's words). */
  name: string;
  design: StampDesign;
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

/** A stored record checked field by field; null when it is not one. */
export function myStampFrom(v: unknown): MyStamp | null {
  if (!isObj(v) || typeof v['id'] !== 'string' || !v['id']) return null;
  const design = designFrom(v['design']);
  const name = typeof v['name'] === 'string' ? cleanStampName(v['name']) : '';
  if (!design || !name) return null;
  // A stamp of the person's own is never the scheme's review status stamp (M16-14).
  delete design.status;
  const time = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
  return {
    id: v['id'],
    name,
    design,
    blanks: isObj(v['blanks']) ? cleanValues(design, v['blanks']) : {},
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

/**
 * A collection file's text: the set's name and each stamp's name and design.
 * Never the blanks' answers (they are the person's, not the design's).
 */
export function collectionText(name: string, stamps: readonly MyStamp[], now: Date): string {
  return `${JSON.stringify(
    {
      format: COLLECTION_FORMAT,
      version: COLLECTION_VERSION,
      name,
      exported: now.toISOString(),
      stamps: stamps.slice(0, MAX_MY_STAMPS).map((s) => ({ name: s.name, design: s.design })),
    },
    null,
    2,
  )}\n`;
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
