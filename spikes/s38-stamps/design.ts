// Spike S38 (M16-03, D-98): the stamp model and its layout, pure. One design
// has one of three layouts and draws in its own box (points, origin at the
// bottom left, y up); the Render worker turns the layout into a vector form
// (draw.ts) and the maker's preview will draw the same layout (M16-13).
//
//   word      title in capitals, an optional subtitle and an optional line of values
//   sign-off  a header, then up to four rows of a label and one or two values
//   date      an optional caption above, the date in capitals, an optional time
//
// Each has a shape (rectangle, rounded, oval, none), a border (single, double,
// heavy, dashed), an optional symbol drawn for Triya PDF (symbols.ts), one
// colour and two fonts from the shipped library: the title's and the body's.
// Text is measured by a callback (HarfBuzz in the worker, a fake in tests), so
// the layout itself never loads a font.

export type Layout = 'word' | 'signoff' | 'date';
export type Shape = 'rectangle' | 'rounded' | 'oval' | 'none';
export type Border = 'single' | 'double' | 'heavy' | 'dashed';
export type SymbolName =
  'tick' | 'cross' | 'arrow' | 'clock' | 'lock' | 'warning' | 'information' | 'star';

export interface StampDesign {
  layout: Layout;
  /** The words (word: the title; sign-off: the header; date: the caption, optional). */
  title: string;
  subtitle?: string;
  /** Word layout: one line of values ("S. Patil · 18 Dec 2026"). */
  values?: string;
  /** Sign-off rows: a label and one or two values (an empty value is a blank to write on). */
  rows?: { label: string; cells: string[] }[];
  /** Date layout: the date and the time, already formatted. */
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
const PAD_X = 10;
const PAD_Y = 8;
const LINE_GAP = 4.5;
const ROW_H = 16;
const VALUE_MIN = 104;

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

/**
 * Centred lines (and the symbol beside the first big line), then the box
 * around them: the inside of the shape plus padding; an oval is the ellipse
 * through the corners of that box (each axis × √2).
 */
function stack(
  d: StampDesign,
  m: Measure,
  lines: { text: string; role: Role; size: number; big?: boolean }[],
): Laid {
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

const upper = (s: string): string => s.toLocaleUpperCase('en');

function word(d: StampDesign, m: Measure): Laid {
  const lines: { text: string; role: Role; size: number; big?: boolean }[] = [
    { text: upper(d.title), role: 'title', size: SIZES.title, big: true },
  ];
  if (d.subtitle) lines.push({ text: d.subtitle, role: 'subtitle', size: SIZES.subtitle });
  if (d.values) lines.push({ text: d.values, role: 'values', size: SIZES.values });
  return stack(d, m, lines);
}

function dated(d: StampDesign, m: Measure): Laid {
  const lines: { text: string; role: Role; size: number; big?: boolean }[] = [];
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
  const rows = (d.rows ?? []).slice(0, 4);
  const cols = Math.max(1, ...rows.map((r) => r.cells.length));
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
  rules.push([x0 - PAD_X * 0.6 + room, y, w - room, y]);
  rows.forEach((r, i) => {
    const l = labels[i];
    const base = y - ROW_H / 2 - (l?.cap ?? 0) / 2;
    if (l)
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
    r.cells.forEach((c, k) => {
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
    if (i < rows.length - 1) rules.push([x0 - PAD_X * 0.6 + room, y, w - room, y]);
  });
  return { width: w, height: h, frame: frameOf(d, w, h), texts, symbol, rules };
}

// ------------------------------------------------------------------ words

/** /Contents: the stamp's words on one line each (other readers list it by them). */
export function contentsOf(d: StampDesign): string {
  const parts: string[] = [];
  if (d.layout === 'date') {
    if (d.title) parts.push(upper(d.title));
    parts.push(upper(d.date ?? ''));
    if (d.time) parts.push(d.time);
  } else {
    parts.push(upper(d.title));
    if (d.subtitle) parts.push(d.subtitle);
    if (d.values) parts.push(d.values);
    for (const r of d.rows ?? []) parts.push(`${r.label}: ${r.cells.filter(Boolean).join(', ')}`);
  }
  return parts.join('\n');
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

/** /Subj, the stamp's kind in the Comments list: its title, or what it is when it has none. */
export function subjectOf(d: StampDesign): string {
  return d.title || (d.layout === 'date' ? 'Date' : 'Stamp');
}

/**
 * /Name: the words as one name ("Issued for construction" → IssuedForConstruction),
 * the standard name when the words are one, never empty (the default is Draft).
 */
export function iconName(d: StampDesign): string {
  const words = subjectOf(d)
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N} ]/gu, ' ')
    .split(/\s+/u)
    .filter(Boolean)
    .map((w) => w.charAt(0).toLocaleUpperCase('en') + w.slice(1).toLocaleLowerCase('en'));
  const name = words.join('').replace(/[^A-Za-z0-9]/gu, '');
  const std = STANDARD_NAMES.find((s) => s.toLowerCase() === name.toLowerCase());
  return std ?? (name || 'Stamp');
}

// ------------------------------------------------------------------ live values

/**
 * Live values (Q18): a design's words may hold `{token}`s (date, time, reviewer,
 * file, sheet, revision, or a named blank such as `{Checked by}`), filled when
 * the stamp is placed and kept in Triya data with the template, so the
 * Properties pane can change a value later and the stamp is drawn again.
 */
export type Values = Record<string, string>;

const TOKEN = /\{([^{}]{1,40})\}/gu;

/** The tokens a template uses, in order of first use. */
export function tokensOf(t: StampDesign): string[] {
  const out: string[] = [];
  const scan = (s: string | undefined): void => {
    for (const m of (s ?? '').matchAll(TOKEN)) if (m[1] && !out.includes(m[1])) out.push(m[1]);
  };
  scan(t.title);
  scan(t.subtitle);
  scan(t.values);
  scan(t.date);
  scan(t.time);
  for (const r of t.rows ?? []) {
    scan(r.label);
    r.cells.forEach(scan);
  }
  return out;
}

/** The template with its tokens filled (a missing value leaves its blank empty). */
export function fill(t: StampDesign, v: Values): StampDesign {
  const sub = (s: string): string =>
    s
      .replace(TOKEN, (_, k: string) => v[k] ?? '')
      .replace(/\s*·\s*$/u, '')
      .replace(/^\s*·\s*/u, '')
      .trim();
  // A line whose values are all empty goes (a blank left blank); the date line stays.
  const { subtitle, values, time, ...rest } = t;
  const out: StampDesign = { ...rest, title: sub(t.title) };
  const keep = (s: string | undefined): string | undefined =>
    s === undefined ? undefined : sub(s) || undefined;
  const [sb, vl, tm] = [keep(subtitle), keep(values), keep(time)];
  if (sb !== undefined) out.subtitle = sb;
  if (vl !== undefined) out.values = vl;
  if (tm !== undefined) out.time = tm;
  if (t.date !== undefined) out.date = sub(t.date);
  if (t.rows) out.rows = t.rows.map((r) => ({ label: sub(r.label), cells: r.cells.map(sub) }));
  return out;
}
