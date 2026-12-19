// The stamp model (M16-13, D-98, ADR-039 Amendment 2; from spike S38's
// design.ts). One design has one of three layouts and is laid out in its own
// box (points, origin at the bottom left, y up). The Render worker draws the
// layout as a vector appearance (workers/render/stamps/stampDraw.ts), and the
// maker's preview, the gallery and the file all come from this code, so they
// never differ.
//
//   word      the title in capitals, an optional subtitle and an optional line of values
//   sign-off  a header, then up to four rows of a label and one or two values
//   date      an optional caption above, the date in capitals, an optional time
//
// Each has a shape (rectangle, rounded, oval, none), a border (single, double,
// heavy, dashed), an optional symbol drawn for Triya PDF (symbols.ts), one
// colour (the swatch picker) and two fonts from the shipped library (D-52):
// the title's and the body's. Text is measured by a callback (HarfBuzz in the
// worker, a stand-in in tests), so the layout never loads a font. Pure.
import { DATE_FORMATS, type DateFormatId } from '../formFields/markers';
import { libraryFamily } from '../fonts/library';

export const LAYOUTS = ['word', 'signoff', 'date'] as const;
export type Layout = (typeof LAYOUTS)[number];
export const SHAPES = ['rectangle', 'rounded', 'oval', 'none'] as const;
export type Shape = (typeof SHAPES)[number];
export const BORDERS = ['single', 'double', 'heavy', 'dashed'] as const;
export type Border = (typeof BORDERS)[number];
export const SYMBOL_NAMES = [
  'tick',
  'cross',
  'arrow',
  'clock',
  'lock',
  'warning',
  'information',
  'star',
] as const;
export type SymbolName = (typeof SYMBOL_NAMES)[number];
export const TIME_FORMATS = ['24h', '12h'] as const;
export type TimeFormat = (typeof TIME_FORMATS)[number];

/** A sign-off row: a label and one or two values (an empty value is a space to write in). */
export interface SignOffRow {
  label: string;
  cells: string[];
}

export interface StampDesign {
  layout: Layout;
  /** The words (word: the title; sign-off: the header; date: the caption, optional). */
  title: string;
  subtitle?: string;
  /** Word layout: one line of values ("{name} · {date}"). */
  values?: string;
  /** Sign-off rows (at most four). */
  rows?: SignOffRow[];
  /** Date layout: the date and the time (usually `{date}` and `{time}`). */
  date?: string;
  time?: string;
  shape: Shape;
  border: Border;
  symbol?: SymbolName;
  /** #rrggbb. */
  color: string;
  /** Font library ids (shipped fonts only, D-52). */
  titleFont: string;
  bodyFont: string;
  /** How `{date}` is written when the stamp is placed (default: 18 Dec 2026). */
  dateFormat?: DateFormatId;
  /** How `{time}` is written (default: 24 hours). */
  timeFormat?: TimeFormat;
  /**
   * A review status stamp (D-23, M16-14): its title is a scheme's code and
   * label, written to /Contents as typed (the CRS reads them so since M3-14).
   */
  status?: true;
}

/** A text's size in points, as the measuring callback reports it. */
export interface TextSize {
  width: number;
  /** Above and below the baseline (the face's ascender and descender), and the capitals' height. */
  ascent: number;
  descent: number;
  cap: number;
}

export type Role = 'title' | 'subtitle' | 'values' | 'label' | 'cell' | 'caption';
export type Measure = (text: string, role: Role, size: number) => TextSize;

/** One line of text placed in the stamp's box. */
export interface PlacedText {
  text: string;
  role: Role;
  size: number;
  /** Left end of the line and its baseline. */
  x: number;
  y: number;
  width: number;
  /** Text colour: the stamp's own, or the dark ink of a filled-in value. */
  ink: 'stamp' | 'dark';
}

export interface Laid {
  width: number;
  height: number;
  /** The outline's box (inside half the border's width). */
  frame: [number, number, number, number];
  texts: PlacedText[];
  symbol: { name: SymbolName; x: number; y: number; size: number } | null;
  /** Hairlines of a sign-off table, [x0, y0, x1, y1] each. */
  rules: [number, number, number, number][];
}

// ------------------------------------------------------------------ the look

/** Text sizes (points) at the natural size. */
export const SIZES = {
  title: 20,
  subtitle: 9.5,
  values: 9,
  header: 11,
  label: 8.5,
  cell: 10,
  caption: 9,
  date: 18,
  time: 9,
} as const;

/** The smallest the title may shrink to before the stamp grows past MAX_WIDTH. */
export const MIN_TITLE = 11;
/** The widest a stamp grows at its natural size; a longer title shrinks first. */
export const MAX_WIDTH = 300;
/** Sign-off rows at most (Q18, plan §13). */
export const MAX_ROWS = 4;
/** Values per sign-off row at most. */
export const MAX_CELLS = 2;
/** Longest texts a design keeps (characters). */
export const TEXT_LIMITS = { title: 80, subtitle: 120, values: 160, label: 40, cell: 80 } as const;

const PAD_X = 10;
const PAD_Y = 8;
const LINE_GAP = 4.5;
const ROW_H = 16;
const VALUE_MIN = 104;

/** The colour of a new stamp: dark blue from the standard swatches. */
export const DEFAULT_COLOR = '#0000c0';
export const DEFAULT_TITLE_FONT = 'inter';
export const DEFAULT_BODY_FONT = 'barlowcondensed';

/** The border's stroke widths: the outline, and a double border's inner line. */
export function borderWidths(b: Border): { outer: number; inner: number; inset: number } {
  switch (b) {
    case 'double':
      return { outer: 1.6, inner: 0.8, inset: 2.8 };
    case 'heavy':
      return { outer: 3.2, inner: 0, inset: 0 };
    default:
      return { outer: 1.6, inner: 0, inset: 0 };
  }
}

/** Room the border takes on each side, inside the box. */
function borderRoom(d: StampDesign): number {
  if (d.shape === 'none') return 0;
  const w = borderWidths(d.border);
  return w.outer + w.inset + w.inner;
}

/** Fits `text` at `size` into `max` points by shrinking it, down to `min`. */
function fitted(
  m: Measure,
  text: string,
  role: Role,
  size: number,
  max: number,
  min: number,
): { size: number; s: TextSize } {
  let s = m(text, role, size);
  if (s.width <= max) return { size, s };
  const next = Math.max(min, (size * max) / s.width);
  s = m(text, role, next);
  return { size: next, s };
}

/** The design laid out at its natural size. */
export function layOut(d: StampDesign, m: Measure): Laid {
  switch (d.layout) {
    case 'signoff':
      return signoff(d, m);
    case 'date':
      return dated(d, m);
    default:
      return word(d, m);
  }
}

interface Line {
  text: string;
  role: Role;
  size: number;
  big?: boolean;
}

/**
 * Centred lines (and the symbol beside the first big line), then the box
 * around them: the inside of the shape plus padding; an oval is the ellipse
 * through the corners of that box (each axis × √2).
 */
function stack(d: StampDesign, m: Measure, lines: Line[]): Laid {
  const room = borderRoom(d);
  const sym = d.symbol ? 1 : 0;
  // Fit the big line (with its symbol) and the rest into the widest allowed.
  const inner = MAX_WIDTH - 2 * (room + PAD_X);
  const placed = lines.map((l) => {
    const symW = l.big && sym ? l.size * 0.95 + 6 : 0;
    const f = fitted(m, l.text, l.role, l.size, inner - symW, l.big ? MIN_TITLE : l.size * 0.7);
    return { ...l, size: f.size, s: f.s, symW };
  });
  const contentW = Math.max(...placed.map((p) => p.s.width + p.symW));
  // Each line takes its capitals' height; a small line's descenders take part of the gap below it.
  const below = (p: (typeof placed)[number]): number =>
    p.role === 'title' ? 0 : Math.min(p.s.descent, p.size * 0.25);
  const contentH =
    placed.reduce((a, p) => a + p.s.cap + below(p), 0) + LINE_GAP * (placed.length - 1);
  let boxW = contentW + 2 * (room + PAD_X);
  let boxH = contentH + 2 * (room + PAD_Y);
  let offX = 0;
  let offY = 0;
  if (d.shape === 'oval') {
    const w = boxW * Math.SQRT2;
    const h = boxH * Math.SQRT2;
    offX = (w - boxW) / 2;
    offY = (h - boxH) / 2;
    boxW = w;
    boxH = h;
  }
  const texts: PlacedText[] = [];
  let symbol: Laid['symbol'] = null;
  let top = boxH - offY - room - PAD_Y;
  for (const p of placed) {
    const base = top - p.s.cap;
    const w = p.s.width + p.symW;
    const x0 = offX + (boxW - 2 * offX - w) / 2;
    if (p.symW && d.symbol) {
      const size = p.size * 0.95;
      symbol = { name: d.symbol, x: x0, y: base + p.s.cap / 2 - size / 2, size };
    }
    texts.push({
      text: p.text,
      role: p.role,
      size: p.size,
      x: x0 + p.symW,
      y: base,
      width: p.s.width,
      ink: 'stamp',
    });
    top = base - below(p) - LINE_GAP;
  }
  return { width: boxW, height: boxH, frame: frameOf(d, boxW, boxH), texts, symbol, rules: [] };
}

function frameOf(d: StampDesign, w: number, h: number): [number, number, number, number] {
  const half = d.shape === 'none' ? 0 : borderWidths(d.border).outer / 2;
  return [half, half, w - half, h - half];
}

/** Capitals as the stamp shows them (the root locale: never a Turkish dotless i). */
export const upper = (s: string): string => s.toLocaleUpperCase('en');

function word(d: StampDesign, m: Measure): Laid {
  const lines: Line[] = [{ text: upper(d.title), role: 'title', size: SIZES.title, big: true }];
  if (d.subtitle) lines.push({ text: d.subtitle, role: 'subtitle', size: SIZES.subtitle });
  if (d.values) lines.push({ text: d.values, role: 'values', size: SIZES.values });
  return stack(d, m, lines);
}

function dated(d: StampDesign, m: Measure): Laid {
  const lines: Line[] = [];
  if (d.title) lines.push({ text: upper(d.title), role: 'caption', size: SIZES.caption });
  lines.push({ text: upper(d.date ?? ''), role: 'title', size: SIZES.date, big: true });
  if (d.time) lines.push({ text: d.time, role: 'values', size: SIZES.time });
  return stack(d, m, lines);
}

/**
 * A header band, then a table: label column, one or two value columns, a
 * hairline under each row. A blank value leaves its cell empty to write in.
 */
function signoff(d: StampDesign, m: Measure): Laid {
  const room = borderRoom(d);
  const rows = (d.rows ?? []).slice(0, MAX_ROWS);
  const cols = Math.max(1, ...rows.map((r) => Math.min(MAX_CELLS, r.cells.length)));
  const head = m(upper(d.title), 'title', SIZES.header);
  const symW = d.symbol ? SIZES.header + 5 : 0;
  const labels = rows.map((r) => m(r.label, 'label', SIZES.label));
  const labelW = Math.max(0, ...labels.map((s) => s.width)) + 8;
  const cellWs = Array.from({ length: cols }, (_, c) =>
    Math.max(
      cols > 1 ? 66 : VALUE_MIN,
      ...rows.map((r) => (r.cells[c] ? m(r.cells[c], 'cell', SIZES.cell).width + 10 : 0)),
    ),
  );
  const tableW = labelW + cellWs.reduce((a, b) => a + b, 0);
  const innerW = Math.max(tableW, head.width + symW + 4);
  // Spare width goes to the last value column.
  const last = cellWs.length - 1;
  cellWs[last] = (cellWs[last] ?? 0) + innerW - tableW;
  const headH = head.cap + 10;
  const w = innerW + 2 * (room + PAD_X * 0.6);
  const h = headH + rows.length * ROW_H + 2 * room + 6;
  const x0 = room + PAD_X * 0.6;
  const texts: PlacedText[] = [];
  const rules: Laid['rules'] = [];
  const top = h - room - 3;
  const headBase = top - 5 - head.cap;
  const hx = x0 + (innerW - head.width - symW) / 2;
  texts.push({
    text: upper(d.title),
    role: 'title',
    size: SIZES.header,
    x: hx + symW,
    y: headBase,
    width: head.width,
    ink: 'stamp',
  });
  const symbol: Laid['symbol'] = d.symbol
    ? { name: d.symbol, x: hx, y: headBase + head.cap / 2 - SIZES.header / 2, size: SIZES.header }
    : null;
  let y = top - headH;
  if (rows.length) rules.push([room, y, w - room, y]);
  rows.forEach((r, i) => {
    const l = labels[i];
    const base = y - ROW_H / 2 - (l?.cap ?? 0) / 2;
    if (l && r.label)
      texts.push({
        text: r.label,
        role: 'label',
        size: SIZES.label,
        x: x0,
        y: base,
        width: l.width,
        ink: 'stamp',
      });
    let cx = x0 + labelW;
    rules.push([cx - 4, y, cx - 4, y - ROW_H]);
    r.cells.slice(0, MAX_CELLS).forEach((c, k) => {
      if (k > 0) rules.push([cx - 4, y, cx - 4, y - ROW_H]);
      if (c) {
        const s = m(c, 'cell', SIZES.cell);
        texts.push({
          text: c,
          role: 'cell',
          size: SIZES.cell,
          x: cx,
          y: y - ROW_H / 2 - s.cap / 2,
          width: s.width,
          ink: 'dark',
        });
      }
      cx += cellWs[k] ?? 0;
    });
    y -= ROW_H;
    if (i < rows.length - 1) rules.push([room, y, w - room, y]);
  });
  return { width: w, height: h, frame: frameOf(d, w, h), texts, symbol, rules };
}

/** The faces a role is drawn in: the title's font bold, or the body's (bold for subtitles and values). */
export function faceFor(d: StampDesign, role: Role): { family: string; bold: boolean } {
  switch (role) {
    case 'title':
    case 'caption':
      return { family: d.titleFont, bold: true };
    case 'subtitle':
    case 'cell':
      return { family: d.bodyFont, bold: true };
    default:
      return { family: d.bodyFont, bold: false };
  }
}

/** The texts of a design per role, as drawn (what each role's faces must cover). */
export function textsByRole(d: StampDesign): Map<Role, string[]> {
  const m = new Map<Role, string[]>();
  const add = (r: Role, t: string | undefined): void => {
    if (!t) return;
    m.set(r, [...(m.get(r) ?? []), t]);
  };
  if (d.layout === 'date') {
    add('caption', d.title && upper(d.title));
    add('title', upper(d.date ?? ''));
    add('values', d.time);
  } else {
    add('title', upper(d.title));
    if (d.layout === 'word') {
      add('subtitle', d.subtitle);
      add('values', d.values);
    }
  }
  if (d.layout === 'signoff')
    for (const r of d.rows ?? []) {
      add('label', r.label);
      for (const c of r.cells) add('cell', c);
    }
  // A stamp always has some text to shape: an empty date shows its caption's face at least.
  if (m.size === 0) m.set('title', [' ']);
  return m;
}

// ------------------------------------------------------------------ words

/** /Contents: the stamp's words on one line each (other readers list it by them). */
export function contentsOf(d: StampDesign): string {
  const parts: string[] = [];
  if (d.layout === 'date') {
    if (d.title) parts.push(upper(d.title));
    if (d.date) parts.push(upper(d.date));
    if (d.time) parts.push(d.time);
  } else {
    if (d.title) parts.push(d.status ? d.title : upper(d.title));
    if (d.layout === 'word') {
      if (d.subtitle) parts.push(d.subtitle);
      if (d.values) parts.push(d.values);
    }
    if (d.layout === 'signoff')
      for (const r of d.rows ?? []) {
        const cells = r.cells.filter(Boolean).join(', ');
        parts.push(r.label && cells ? `${r.label}: ${cells}` : r.label || cells);
      }
  }
  return parts.filter(Boolean).join('\n');
}

/** The 14 icon names of ISO 32000-1 §12.5.6.12 (Table 181): a stamp with these words keeps the name. */
const STANDARD_NAMES = [
  'Approved',
  'Experimental',
  'NotApproved',
  'AsIs',
  'Expired',
  'NotForPublicRelease',
  'Confidential',
  'Final',
  'Sold',
  'Departmental',
  'ForComment',
  'TopSecret',
  'Draft',
  'ForPublicRelease',
];

/**
 * /Subj, the stamp's kind in other readers' comment lists: its title (the
 * template's, so a stamp's subject never carries a filled-in value), or
 * `fallback` (the words "Date" or "Stamp" in the UI language) when it has none.
 */
export function subjectOf(d: StampDesign, fallback: string): string {
  const t = d.title.replace(/\{[^{}]*\}/gu, '').trim();
  return t || fallback;
}

/**
 * /Name: the subject as one name ("Issued for construction" →
 * IssuedForConstruction), the standard name when the words are one, ASCII
 * letters and digits only, never empty.
 */
export function iconName(subject: string): string {
  const words = subject
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N} ]/gu, ' ')
    .split(/\s+/u)
    .filter(Boolean)
    .map((w) => w.charAt(0).toLocaleUpperCase('en') + w.slice(1).toLocaleLowerCase('en'));
  const name = words.join('').replace(/[^A-Za-z0-9]/gu, '');
  const std = STANDARD_NAMES.find((s) => s.toLowerCase() === name.toLowerCase());
  return std ?? (name.slice(0, 64) || 'Stamp');
}

// ------------------------------------------------------------------ new and checked designs

/** A new design of `layout`, as the maker starts it (`words` in the UI language). */
export function newDesign(
  layout: Layout,
  words: { title: string; dateCaption: string; name: string; date: string },
): StampDesign {
  const base = {
    shape: 'rounded' as const,
    border: 'single' as const,
    color: DEFAULT_COLOR,
    titleFont: DEFAULT_TITLE_FONT,
    bodyFont: DEFAULT_BODY_FONT,
  };
  switch (layout) {
    case 'signoff':
      return {
        ...base,
        layout,
        title: words.title,
        rows: [
          { label: words.name, cells: ['{name}'] },
          { label: words.date, cells: ['{date}'] },
        ],
      };
    case 'date':
      return { ...base, layout, title: words.dateCaption, date: '{date}', dateFormat: 'dmony' };
    default:
      return { ...base, layout, title: words.title, values: '{name} · {date}' };
  }
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const HEX = /^#[0-9a-f]{6}$/iu;
/** Text kept as it came, cut at `max` characters (code points) and without control characters. */
function text(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  // eslint-disable-next-line no-control-regex -- control characters never belong in a stamp
  return Array.from(v.replace(/[\u0000-\u001f\u007f]/gu, ' '))
    .slice(0, max)
    .join('');
}
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T =>
  typeof v === 'string' && (list as readonly string[]).includes(v);

/**
 * A design checked field by field (a My stamps record, a stamp's Triya data,
 * later a collection file): null when it is not one; texts cut to their
 * limits, unknown fonts replaced by the defaults, unknown keys dropped.
 */
export function designFrom(v: unknown): StampDesign | null {
  if (!isObj(v)) return null;
  const { layout, shape, border } = v;
  const title = text(v['title'], TEXT_LIMITS.title);
  if (!oneOf(LAYOUTS, layout) || !oneOf(SHAPES, shape) || !oneOf(BORDERS, border)) return null;
  if (title === undefined) return null;
  const font = (f: unknown, dflt: string): string =>
    typeof f === 'string' && libraryFamily(f)?.group ? f : dflt;
  const d: StampDesign = {
    layout,
    title,
    shape,
    border,
    color:
      typeof v['color'] === 'string' && HEX.test(v['color'])
        ? v['color'].toLowerCase()
        : DEFAULT_COLOR,
    titleFont: font(v['titleFont'], DEFAULT_TITLE_FONT),
    bodyFont: font(v['bodyFont'], DEFAULT_BODY_FONT),
  };
  if (oneOf(SYMBOL_NAMES, v['symbol'])) d.symbol = v['symbol'];
  const sb = text(v['subtitle'], TEXT_LIMITS.subtitle);
  if (sb) d.subtitle = sb;
  const vl = text(v['values'], TEXT_LIMITS.values);
  if (vl) d.values = vl;
  const dt = text(v['date'], TEXT_LIMITS.cell);
  if (dt !== undefined && layout === 'date') d.date = dt;
  const tm = text(v['time'], TEXT_LIMITS.cell);
  if (tm) d.time = tm;
  const rows = v['rows'];
  if (Array.isArray(rows))
    d.rows = rows.slice(0, MAX_ROWS).flatMap((r): SignOffRow[] => {
      if (!isObj(r) || !Array.isArray(r['cells'])) return [];
      const label = text(r['label'], TEXT_LIMITS.label) ?? '';
      const cells = r['cells'].slice(0, MAX_CELLS).map((c) => text(c, TEXT_LIMITS.cell) ?? '');
      return [{ label, cells: cells.length ? cells : [''] }];
    });
  if (DATE_FORMATS.some((f) => f.id === v['dateFormat']))
    d.dateFormat = v['dateFormat'] as DateFormatId;
  if (oneOf(TIME_FORMATS, v['timeFormat'])) d.timeFormat = v['timeFormat'];
  if (v['status'] === true && layout === 'word') d.status = true;
  return d;
}

/** Two designs the same (stored and compared as plain data). */
export const sameDesign = (a: StampDesign, b: StampDesign): boolean =>
  JSON.stringify(designFrom(a)) === JSON.stringify(designFrom(b));
