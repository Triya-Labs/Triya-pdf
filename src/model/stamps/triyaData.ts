// A stamp's Triya data (M16-13, D-98, ADR-039 Amendment 2 decision 3; spike
// S38's triyaData.ts): the design it was drawn from, with its `{token}`s, and
// the values filled in, kept in the page's /PieceInfo beside the
// measurements' entries (model/measureData.ts), keyed by the annotation's
// /NM, never as extra keys on the annotation (rule 6):
//
//   page /PieceInfo << /TriyaPDF << /LastModified (D:…)
//     /Private << /Type /TriyaMeasurements /V 1 /Items << … >> /Authors << … >>
//                 /Stamps << /<NM> << /V 1 /L /Word /Tt (…) … /Lv [(date) (…) …] /Rc [ … ] >> … >> >> >> >>
//
// Keys of an entry: /L layout, /Tt title, /Sb subtitle, /Vl values line, /Dt
// date, /Tm time, /Rw sign-off rows (each [label value…]), /Sh shape, /B
// border, /Sy symbol, /C colour, /Ft /Fb title and body fonts, /Df /Tf date
// and time formats, /St true for a review status stamp, /Lv the values as pairs of strings (a blank's name is
// the person's own words, in any script), /Rc the /Rect when saved. Unlike a
// measurement's, a stamp's data is not bound to its shape: moved, resized or
// turned in another editor, it is still the same design with the same values;
// /Rc only tells Triya PDF that it was changed elsewhere. A stamp is a Triya
// stamp when its page's /Stamps has its /NM. Pure; values in the wire form
// (PdfJson) the object layer stages.
import { textOf } from '../measureData';
import type { PdfJson } from '../pdf/wire';
import { designFrom, type StampDesign } from './design';
import { cleanValues, type Values } from './values';

export const APP_KEY = 'TriyaPDF';

export interface StampEntry {
  template: StampDesign;
  values: Values;
  /** The stamp's /Rect (user space) when saved. */
  rect: [number, number, number, number];
}

type Dict = Record<string, PdfJson>;

const dictOf = (j: PdfJson | undefined): Dict | null =>
  j && typeof j === 'object' && !Array.isArray(j) && 'dict' in j ? j.dict : null;
const nameOf = (j: PdfJson | undefined): string | undefined =>
  j && typeof j === 'object' && !Array.isArray(j) && 'name' in j ? j.name : undefined;

const T = (s: string): PdfJson => ({ text: s });
const N = (s: string): PdfJson => ({ name: s });
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const low = (s: string | undefined): string =>
  (s ?? '').charAt(0).toLowerCase() + (s ?? '').slice(1);
const r3 = (n: number): number => Math.round(n * 1000) / 1000;

const LAYOUT_NAME = { word: 'Word', signoff: 'SignOff', date: 'Date' } as const;

export function stampEntryToPdf(e: StampEntry): PdfJson {
  const t = e.template;
  const d: Dict = { V: 1, L: N(LAYOUT_NAME[t.layout]), Tt: T(t.title) };
  if (t.subtitle !== undefined) d['Sb'] = T(t.subtitle);
  if (t.values !== undefined) d['Vl'] = T(t.values);
  if (t.date !== undefined) d['Dt'] = T(t.date);
  if (t.time !== undefined) d['Tm'] = T(t.time);
  if (t.rows) d['Rw'] = t.rows.map((r) => [T(r.label), ...r.cells.map(T)]);
  d['Sh'] = N(cap(t.shape));
  d['B'] = N(cap(t.border));
  if (t.symbol) d['Sy'] = N(cap(t.symbol));
  d['C'] = T(t.color);
  d['Ft'] = T(t.titleFont);
  d['Fb'] = T(t.bodyFont);
  if (t.dateFormat) d['Df'] = N(t.dateFormat);
  if (t.timeFormat) d['Tf'] = N(t.timeFormat);
  if (t.status) d['St'] = true;
  const pairs = Object.entries(e.values);
  if (pairs.length) d['Lv'] = pairs.flatMap(([k, v]) => [T(k), T(v)]);
  d['Rc'] = e.rect.map(r3);
  return { dict: d };
}

/** An entry read back, or null when it is not one this version can draw (kept as read). */
export function stampEntryFromPdf(j: PdfJson | undefined): StampEntry | null {
  const d = dictOf(j);
  if (d?.['V'] !== 1) return null;
  const layoutName = nameOf(d['L']);
  const layout = layoutName === 'SignOff' ? 'signoff' : low(layoutName);
  const rw = d['Rw'];
  const rows = Array.isArray(rw)
    ? rw.flatMap((r) => {
        if (!Array.isArray(r)) return [];
        const [label, ...cells] = r.map((x) => textOf(x) ?? '');
        return label === undefined ? [] : [{ label, cells }];
      })
    : undefined;
  const raw: Record<string, unknown> = {
    layout,
    title: textOf(d['Tt']),
    subtitle: textOf(d['Sb']),
    values: textOf(d['Vl']),
    date: textOf(d['Dt']),
    time: textOf(d['Tm']),
    rows,
    shape: low(nameOf(d['Sh'])),
    border: low(nameOf(d['B'])),
    symbol: low(nameOf(d['Sy'])),
    color: textOf(d['C']),
    titleFont: textOf(d['Ft']),
    bodyFont: textOf(d['Fb']),
    dateFormat: nameOf(d['Df']),
    timeFormat: nameOf(d['Tf']),
    status: d['St'] === true,
  };
  const template = designFrom(raw);
  if (!template) return null;
  const v: Record<string, string> = {};
  const lv = d['Lv'];
  if (Array.isArray(lv))
    for (let i = 0; i + 1 < lv.length; i += 2) {
      const k = textOf(lv[i]);
      const s = textOf(lv[i + 1]);
      if (k !== undefined && s !== undefined) v[k] = s;
    }
  const rc = d['Rc'];
  const rect = (
    Array.isArray(rc) &&
    rc.length === 4 &&
    rc.every((n) => typeof n === 'number' && Number.isFinite(n))
      ? rc
      : [0, 0, 0, 0]
  ) as [number, number, number, number];
  return { template, values: cleanValues(template, v), rect };
}

/** The page's stamp entries by /NM, as read (raw, so ones this version cannot read are kept). */
export function readStamps(pieceInfo: PdfJson | undefined): Map<string, PdfJson> {
  const out = new Map<string, PdfJson>();
  const app = dictOf(dictOf(pieceInfo)?.[APP_KEY]);
  const priv = dictOf(app?.['Private']);
  if (priv?.['V'] !== 1) return out;
  const list = dictOf(priv['Stamps']);
  if (!list) return out;
  for (const [nm, v] of Object.entries(list)) out.set(nm, v);
  return out;
}
