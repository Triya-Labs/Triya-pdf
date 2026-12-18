// Spike S38 (M16-03, D-98): a stamp's Triya data, the design it was drawn
// from (with its `{token}`s) and the values filled in, kept in the page's
// /PieceInfo beside the measurements' entries (model/measureData.ts), keyed by
// the annotation's /NM, never as extra keys on the annotation (rule 6):
//
//   page /PieceInfo << /TriyaPDF << /LastModified (D:…)
//     /Private << /Type /TriyaMeasurements /V 1 /Items << … >> /Authors << … >>
//                 /Stamps << /<NM> << /V 1 /L /Word /Tt (…) … /Lv [(date) (…) …] /Rc [ … ] >> … >> >> >> >>
//
// Unlike a measurement's, a stamp's data is not bound to its shape: moved,
// resized or turned in another editor, it is still the same design with the
// same values. /Rc (the /Rect when saved) only tells Triya PDF that it was
// changed elsewhere; a later value change redraws it in its new box.
import {
  isDict,
  PdfName,
  PdfString,
  type PdfDict,
  type PdfValue,
} from '../../src/model/pdf/objects.ts';
import type { Box } from './geometry.ts';
import type { Border, Layout, Shape, StampDesign, SymbolName, Values } from './design.ts';

export const APP_KEY = 'TriyaPDF';

export interface StampEntry {
  template: StampDesign;
  values: Values;
  rect: Box;
}

const N = (s: string): PdfName => new PdfName(s);
const S = (s: string): PdfString => PdfString.of(s);
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const r3 = (n: number): number => Math.round(n * 1000) / 1000;

export function entryToPdf(e: StampEntry): PdfDict {
  const t = e.template;
  const d: PdfDict = new Map<string, PdfValue>([
    ['V', 1],
    ['L', N(t.layout === 'signoff' ? 'SignOff' : cap(t.layout))],
    ['Tt', S(t.title)],
  ]);
  if (t.subtitle !== undefined) d.set('Sb', S(t.subtitle));
  if (t.values !== undefined) d.set('Vl', S(t.values));
  if (t.date !== undefined) d.set('Dt', S(t.date));
  if (t.time !== undefined) d.set('Tm', S(t.time));
  if (t.rows)
    d.set(
      'Rw',
      t.rows.map((r) => [S(r.label), ...r.cells.map(S)]),
    );
  d.set('Sh', N(cap(t.shape)));
  d.set('B', N(cap(t.border)));
  if (t.symbol) d.set('Sy', N(cap(t.symbol)));
  d.set('C', S(t.color));
  d.set('Ft', S(t.titleFont));
  d.set('Fb', S(t.bodyFont));
  if (Object.keys(e.values).length)
    d.set(
      'Lv',
      Object.entries(e.values).flatMap(([k, v]) => [S(k), S(v)]),
    );
  d.set('Rc', e.rect.map(r3));
  return d;
}

const str = (v: PdfValue | undefined): string | undefined =>
  v instanceof PdfString ? v.text() : undefined;
const nm = (v: PdfValue | undefined): string | undefined =>
  v instanceof PdfName ? v.name : undefined;
const low = (s: string | undefined): string => (s ?? '').toLowerCase();

const LAYOUTS: Record<string, Layout> = { word: 'word', signoff: 'signoff', date: 'date' };
const SHAPES = new Set<Shape>(['rectangle', 'rounded', 'oval', 'none']);
const BORDERS = new Set<Border>(['single', 'double', 'heavy', 'dashed']);
const SYMS = new Set<SymbolName>([
  'tick',
  'cross',
  'arrow',
  'clock',
  'lock',
  'warning',
  'information',
  'star',
]);

/** An entry read back, or null when it is not one this version can draw (kept as read). */
export function entryFromPdf(v: PdfValue | undefined): StampEntry | null {
  if (!isDict(v) || v.get('V') !== 1) return null;
  const layout = LAYOUTS[low(nm(v.get('L')))];
  const shape = low(nm(v.get('Sh'))) as Shape;
  const border = low(nm(v.get('B'))) as Border;
  const title = str(v.get('Tt'));
  if (!layout || !SHAPES.has(shape) || !BORDERS.has(border) || title === undefined) return null;
  const t: StampDesign = {
    layout,
    title,
    shape,
    border,
    color: str(v.get('C')) ?? '#1d4ed8',
    titleFont: str(v.get('Ft')) ?? 'inter',
    bodyFont: str(v.get('Fb')) ?? 'inter',
  };
  const sy = low(nm(v.get('Sy'))) as SymbolName;
  if (SYMS.has(sy)) t.symbol = sy;
  const opt = (k: string, key: 'subtitle' | 'values' | 'date' | 'time'): void => {
    const s = str(v.get(k));
    if (s !== undefined) t[key] = s;
  };
  opt('Sb', 'subtitle');
  opt('Vl', 'values');
  opt('Dt', 'date');
  opt('Tm', 'time');
  const rows = v.get('Rw');
  if (Array.isArray(rows))
    t.rows = rows.flatMap((r) => {
      if (!Array.isArray(r)) return [];
      const [label, ...cells] = r.map((x) => str(x) ?? '');
      return label === undefined ? [] : [{ label, cells }];
    });
  const values: Values = {};
  // Pairs of strings, not a dictionary: a blank's name is the person's own words, in any script.
  const lv = v.get('Lv');
  if (Array.isArray(lv))
    for (let i = 0; i + 1 < lv.length; i += 2) {
      const k = str(lv[i]);
      const s = str(lv[i + 1]);
      if (k !== undefined && s !== undefined) values[k] = s;
    }
  const rc = v.get('Rc');
  const rect = (
    Array.isArray(rc) && rc.length === 4 && rc.every((n) => typeof n === 'number')
      ? rc
      : [0, 0, 0, 0]
  ) as Box;
  return { template: t, values, rect };
}

/**
 * The page's /PieceInfo with `stamps` as its stamp entries: the file's other
 * /PieceInfo entries and the rest of our /Private (measurements, authors) kept.
 */
export function withStamps(
  pieceInfo: PdfValue | undefined,
  stamps: ReadonlyMap<string, StampEntry>,
  modified: string,
): PdfDict {
  const pi: PdfDict = new Map<string, PdfValue>(isDict(pieceInfo) ? pieceInfo : []);
  const app0 = pi.get(APP_KEY);
  const app: PdfDict = new Map<string, PdfValue>(isDict(app0) ? app0 : []);
  const priv0 = app.get('Private');
  const priv: PdfDict = new Map<string, PdfValue>(isDict(priv0) ? priv0 : []);
  priv.set('Type', N('TriyaMeasurements'));
  priv.set('V', 1);
  const old = priv.get('Stamps');
  const list: PdfDict = new Map<string, PdfValue>(isDict(old) ? old : []);
  for (const [id, e] of stamps) list.set(id, entryToPdf(e));
  priv.set('Stamps', list);
  app.set('Private', priv);
  app.set('LastModified', S(modified));
  pi.set(APP_KEY, app);
  return pi;
}

/** A page's stamp entries by /NM, as read (the raw ones a later version wrote are skipped). */
export function readStamps(pieceInfo: PdfValue | undefined): Map<string, StampEntry> {
  const out = new Map<string, StampEntry>();
  const app = isDict(pieceInfo) ? pieceInfo.get(APP_KEY) : undefined;
  const priv = isDict(app) ? app.get('Private') : undefined;
  const list = isDict(priv) ? priv.get('Stamps') : undefined;
  if (!isDict(list)) return out;
  for (const [id, v] of list) {
    const e = entryFromPdf(v);
    if (e) out.set(id, e);
  }
  return out;
}
