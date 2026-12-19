// A stamp's live values (M16-13, D-98, plan Q18; spike S38's tokens). A
// design's words may hold `{token}`s, filled when the stamp is placed and then
// fixed in the file; the template and the values are kept in Triya data, so
// the Properties pane can change a value later and the stamp is drawn again.
//
// Live tokens are filled by Triya PDF: {date} {time} (in the design's
// formats), {name} {initials} {company} (the reviewer profile, D-16), {file}
// {sheet} {sheetName} (the document and the page's sheet, D-86), {docNo}
// {rev} (the document's number and revision, asked once per document). Any
// other `{words}` is a named blank ("{Checked by}"), typed when the stamp is
// placed and remembered for that stamp. Pure.
import { formatDate, type DateFormatId } from '../formFields/markers';
import type { StampDesign, TimeFormat } from './design';

export type Values = Record<string, string>;

/** Tokens Triya PDF fills itself, in the order the maker's Insert value menu lists them. */
export const LIVE_TOKENS = [
  'date',
  'time',
  'name',
  'initials',
  'company',
  'file',
  'sheet',
  'sheetName',
  'docNo',
  'rev',
] as const;
export type LiveToken = (typeof LIVE_TOKENS)[number];

export const isLiveToken = (t: string): t is LiveToken =>
  (LIVE_TOKENS as readonly string[]).includes(t);

/** The document values asked once per document (the dynamic stamp's, M3-14). */
export const DOC_TOKENS: readonly LiveToken[] = ['docNo', 'rev'];

/** A blank's name is at most this long (characters). */
export const MAX_TOKEN = 40;
const TOKEN = /\{([^{}\n]{1,40})\}/gu;

/** The texts of a design that may hold tokens. */
function textsOf(t: StampDesign): string[] {
  const out = [t.title, t.subtitle ?? '', t.values ?? '', t.date ?? '', t.time ?? ''];
  for (const r of t.rows ?? []) out.push(r.label, ...r.cells);
  return out;
}

/** The tokens a template uses, in order of first use. */
export function tokensOf(t: StampDesign): string[] {
  const out: string[] = [];
  for (const s of textsOf(t))
    for (const m of s.matchAll(TOKEN)) {
      const k = m[1]?.trim();
      if (k && !out.includes(k)) out.push(k);
    }
  return out;
}

/** The named blanks a template asks for when placed (its tokens that are not live). */
export const blanksOf = (t: StampDesign): string[] => tokensOf(t).filter((k) => !isLiveToken(k));

/** Whether placing the template needs the document's number or revision. */
export const needsDocValues = (t: StampDesign): boolean =>
  tokensOf(t).some((k) => DOC_TOKENS.includes(k as LiveToken));

/** A text with its tokens filled (a missing value leaves its blank empty). */
export function fillText(s: string, v: Values): string {
  return s
    .replace(TOKEN, (_, k: string) => v[k.trim()] ?? '')
    .replace(/(\s*·\s*)+$/u, '')
    .replace(/^(\s*·\s*)+/u, '')
    .replace(/\s*·\s*(·\s*)+/gu, ' · ')
    .trim();
}

/**
 * The template with its tokens filled. A subtitle, values line or time whose
 * values are all empty goes (a blank left blank); the title, the date and the
 * sign-off rows stay (an empty sign-off cell is a space to write in).
 */
export function fill(t: StampDesign, v: Values): StampDesign {
  const { subtitle, values, time, date, rows, ...rest } = t;
  const out: StampDesign = { ...rest, title: fillText(t.title, v) };
  const keep = (s: string | undefined): string | undefined =>
    s === undefined ? undefined : fillText(s, v) || undefined;
  const [sb, vl, tm] = [keep(subtitle), keep(values), keep(time)];
  if (sb !== undefined) out.subtitle = sb;
  if (vl !== undefined) out.values = vl;
  if (tm !== undefined) out.time = tm;
  if (date !== undefined) out.date = fillText(date, v);
  if (rows)
    out.rows = rows.map((r) => ({
      label: fillText(r.label, v),
      cells: r.cells.map((c) => fillText(c, v)),
    }));
  return out;
}

// ------------------------------------------------------------------ live values

/** Where the live values come from when a stamp is placed. */
export interface LiveContext {
  now: Date;
  /** The reviewer profile (D-16); null when none is set. */
  profile: { name: string; initials: string; company: string } | null;
  /** The document's file name as shown on its tab. */
  file: string;
  /** The page's sheet number and name (D-86); empty when it has none. */
  sheet: { number: string; title: string };
  /** The document's number and revision (asked once per document). */
  docNo: string;
  rev: string;
}

/** A date as a stamp writes it: one of the date field's four formats (default 18 Dec 2026). */
export function stampDate(d: Date, format: DateFormatId = 'dmony'): string {
  const pattern = {
    iso: 'yyyy-mm-dd',
    dmy: 'dd/mm/yyyy',
    mdy: 'mm/dd/yyyy',
    dmony: 'dd mmm yyyy',
  }[format];
  return formatDate(d.getFullYear(), d.getMonth() + 1, d.getDate(), pattern);
}

/** A time as a stamp writes it: 14:05, or 2:05 PM. */
export function stampTime(d: Date, format: TimeFormat = '24h'): string {
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (format === '24h') return `${String(d.getHours()).padStart(2, '0')}:${mm}`;
  const h = d.getHours() % 12 || 12;
  return `${String(h)}:${mm} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
}

/** A file name without its .pdf ending. */
export const fileTitle = (name: string): string => name.replace(/\.pdf$/iu, '');

/** The live values a template uses, filled from `c`. */
export function liveValues(t: StampDesign, c: LiveContext): Values {
  const out: Values = {};
  for (const k of tokensOf(t)) {
    if (!isLiveToken(k)) continue;
    out[k] = liveValue(k, t, c);
  }
  return out;
}

function liveValue(k: LiveToken, t: StampDesign, c: LiveContext): string {
  switch (k) {
    case 'date':
      return stampDate(c.now, t.dateFormat);
    case 'time':
      return stampTime(c.now, t.timeFormat);
    case 'name':
      return c.profile?.name ?? '';
    case 'initials':
      return c.profile?.initials ?? '';
    case 'company':
      return c.profile?.company ?? '';
    case 'file':
      return fileTitle(c.file);
    case 'sheet':
      return c.sheet.number;
    case 'sheetName':
      return c.sheet.title;
    case 'docNo':
      return c.docNo;
    case 'rev':
      return c.rev;
  }
}

/** Values cleaned for keeping: known tokens of the template only, trimmed, at most `max` characters. */
export function cleanValues(
  t: StampDesign,
  v: Readonly<Record<string, unknown>>,
  max = 80,
): Values {
  const out: Values = {};
  for (const k of tokensOf(t)) {
    const s = v[k];
    if (typeof s === 'string')
      out[k] = Array.from(s.replace(/\s+/gu, ' ').trim()).slice(0, max).join('');
  }
  return out;
}
