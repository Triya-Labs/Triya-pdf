// The stamp gallery's model (M16-14, D-98, plan §14): the keys stamps are
// known by, Recent (the last eight used), Favourites, and the filter, which
// narrows the list as Tell Me matches commands (every word of the query
// starts a word of the stamp's name or its set's, or appears in the name).
// Pure: no React, no stores.
import { searchCommands } from '../../tellMe/commandSearch';

/** Recent holds the last eight stamps used (plan §14). */
export const RECENT_MAX = 8;
/** Favourites kept at most. */
export const FAVOURITES_MAX = 100;

const BUILT_IN = 'builtin:';
const STATUS = 'status:';

/** A built-in stamp's key (`builtin:standard.approved`). */
export const builtInKey = (id: string): string => `${BUILT_IN}${id}`;
/** A review status stamp's key: a code of the active scheme (`status:AP`). */
export const statusKey = (code: string): string => `${STATUS}${code}`;

/** What a key names: a built-in, a status code of the active scheme, or a My stamp (its id). */
export function keyKind(
  key: string,
): { kind: 'builtIn'; id: string } | { kind: 'status'; code: string } | { kind: 'my'; id: string } {
  if (key.startsWith(BUILT_IN)) return { kind: 'builtIn', id: key.slice(BUILT_IN.length) };
  if (key.startsWith(STATUS)) return { kind: 'status', code: key.slice(STATUS.length) };
  return { kind: 'my', id: key };
}

/** `keys` with `key` first, at most eight. */
export function withRecent(keys: readonly string[], key: string): string[] {
  return [key, ...keys.filter((k) => k !== key)].slice(0, RECENT_MAX);
}

/** `keys` with `key` added at the end, or taken out when it is there. */
export function toggledFavourite(keys: readonly string[], key: string): string[] {
  return keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key].slice(-FAVOURITES_MAX);
}

/** Stored keys read back: strings only, once each, at most `max`. */
export function cleanKeys(v: unknown, max: number): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const k of v)
    if (typeof k === 'string' && k.length > 0 && k.length <= 200 && !out.includes(k)) out.push(k);
  return out.slice(0, max);
}

/** What the filter reads of a stamp. */
export interface Named {
  key: string;
  name: string;
  /** Its set's name ("engineering" finds the whole set). */
  setName: string;
}

/** The stamps the filter leaves, best match first; every stamp for an empty filter. */
export function filterStamps<T extends Named>(stamps: readonly T[], query: string): T[] {
  if (!query.trim()) return [...stamps];
  const byKey = new Map(stamps.map((s) => [s.key, s]));
  return searchCommands(
    stamps.map((s) => ({ id: s.key, label: s.name, where: s.setName })),
    query,
  ).flatMap((r) => byKey.get(r.id) ?? []);
}
