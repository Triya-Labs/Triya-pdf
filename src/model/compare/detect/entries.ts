// The differences of a sheet at the settings in use (M12-14, D-61, Q22,
// Q23): from the detector's counts and the text layer's word changes, with
// the sensitivity, the minimum size and the ignore zones applied. Cheap (the
// counts are sparse), so a new setting is applied live, without drawing the
// sheet again. Pure: runs in the Compare worker.
//
// M16-07 (D-99, S40): the second look's counts (fine.ts) add entries where
// the first look found nothing, so every changed mark is listed, and changes
// closer than about one text height are then collated into one entry (Group
// nearby: Tight, Normal, Wide). The first look's entries are found exactly as
// before and keep their keys: a merged entry names them as its parts.
import { BINS, CELL_COUNTS, type DiffCells } from './detector';
import { FINE_FACTOR, type FineCells } from './fine';
import type { Box, TextChange } from './textDiff';

export type Sensitivity = 'low' | 'normal' | 'high';
export const SENSITIVITIES: readonly Sensitivity[] = ['low', 'normal', 'high'];

/**
 * Tolerance in pixels at the analysis resolution (S28, 150 dpi): a mark is
 * unchanged when the other revision has ink this close. Normal found every
 * manifest difference with no false report on the vector corpus; scans need
 * more (noise, edge jitter).
 */
export const TOLERANCE: Record<'vector' | 'scan', Record<Sensitivity, number>> = {
  vector: { high: 1, normal: 2, low: 3 },
  scan: { high: 2, normal: 3, low: 4 },
};

/** Fewest changed pixels a region without text needs (S28: noise and anti-aliasing). */
export const NOISE_PX = { vector: 6, scan: 80 } as const;

/**
 * The second look's tolerance in its own pixels (S40): Normal half the first
 * look's distance, High a quarter. Low keeps the first look only.
 */
export const FINE_TOLERANCE: Record<Sensitivity, number | null> = {
  high: 1,
  normal: 2,
  low: null,
};
/** Fewest changed pixels of the second look a region needs (S40: the corpus's controls stay clean). */
export const FINE_NOISE_PX = 6;
/** A second-look region this close (pt) to a first-look entry is that entry's edge. */
const FINE_NEAR_PT = 3;

/** How near changes are collated (Q25): off (files before 1.3.0), or within this many text heights. */
export type Grouping = 'none' | 'tight' | 'normal' | 'wide';
/** No collating: a comparison file saved before 1.3.0 lists its entries as saved. */
export const NO_GROUPING: Grouping = 'none';
/** The choices offered (Group nearby). */
export const GROUPINGS: readonly Exclude<Grouping, 'none'>[] = ['tight', 'normal', 'wide'];
export const GROUP_HEIGHTS: Record<Grouping, number> = {
  none: 0,
  tight: 0.5,
  normal: 1,
  wide: 2,
};
/**
 * A change's text height (pt) when it has no words: its smaller side, within
 * these bounds (the marks themselves; a changed line of curves is as high as
 * its text, a long line change stops at a large text height).
 */
const MARK_MIN_PT = 2;
const MARK_MAX_PT = 10;

/** Regions closer than this (pt) to a word change join it. */
const TEXT_JOIN_PT = 1.5;
/** Word changes closer than this (pt) form one entry ("Ø120 → Ø128"). */
const WORD_JOIN_PT = 2;
/** Word changes on one line closer than this many times their size join too (a table row, a note). */
const LINE_JOIN = 1.2;
/** An entry is "text" when at least this share of its changed pixels is inside its words. */
const TEXT_SHARE = 0.8;

export type DiffKind = 'added' | 'removed' | 'changed';
export type DiffType = 'text' | 'geometry' | 'both';
export const DIFF_KINDS: readonly DiffKind[] = ['added', 'removed', 'changed'];
export const DIFF_TYPES: readonly DiffType[] = ['text', 'geometry', 'both'];

export interface DiffSettings {
  sensitivity: Sensitivity;
  /** Smallest entry kept: its larger side, in pt (0: no limit). */
  minSize: number;
  /** Ignore zones on this sheet (B's displayed page, pt). */
  zones: readonly Box[];
  /** Group nearby (default normal). */
  group?: Grouping;
}

export const DEFAULT_SETTINGS: DiffSettings = {
  sensitivity: 'normal',
  minSize: 0,
  zones: [],
  group: 'normal',
};

export interface DiffEntry {
  /** Stable while the settings change a little: the centre on a 6 pt grid. */
  key: string;
  kind: DiffKind;
  type: DiffType;
  /** Box in B's displayed page (pt). */
  box: Box;
  /** Changed pixels of A (removed) and of B (added). */
  removed: number;
  added: number;
  /** Words of A and of B that changed, in reading order ("Ø120", "Ø128"). */
  old: string;
  new: string;
  /** A collated entry (Group nearby): the keys of the entries it joins, in reading order. */
  parts?: string[];
}

export interface SheetDiff {
  entries: DiffEntry[];
  /** Changed pixels over pixels with ink on either revision (percent). */
  percent: number;
  /** A scan (the scan tolerance and noise floor apply). */
  scan: boolean;
}

/** The detector's material of one sheet, kept by the Compare worker. */
export interface SheetMaterial {
  cells: DiffCells;
  /** The second look's counts (M16-07), on the same cells; none on scans. */
  fine?: FineCells;
  texts: TextChange[];
  scan: boolean;
  /** The sheet's frame (pt). */
  width: number;
  height: number;
}

const inside = (x: number, y: number, b: Box): boolean =>
  x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];

const near = (p: Box, q: Box, gap: number): boolean =>
  p[0] - gap <= q[2] && q[0] - gap <= p[2] && p[1] - gap <= q[3] && q[1] - gap <= p[3];

const union = (p: Box, q: Box): Box => [
  Math.min(p[0], q[0]),
  Math.min(p[1], q[1]),
  Math.max(p[2], q[2]),
  Math.max(p[3], q[3]),
];

class Sets {
  private readonly up: number[];
  constructor(n: number) {
    this.up = Array.from({ length: n }, (_, i) => i);
  }
  find(i: number): number {
    let r = i;
    while (this.up[r] !== r) r = this.up[r] ?? r;
    while (this.up[i] !== r) {
      const n = this.up[i] ?? r;
      this.up[i] = r;
      i = n;
    }
    return r;
  }
  join(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.up[Math.max(ra, rb)] = Math.min(ra, rb);
  }
}

interface Region {
  box: Box;
  removed: number;
  added: number;
  /** Changed cells: centre x, y (pt) and pixels. */
  cells: number[];
}

/** Regions of changed cells (8-connected), with the zones' cells left out. */
function regions(
  c: DiffCells,
  tol: number,
  zones: readonly Box[],
  counts: { index: Uint32Array; counts: Uint16Array } = c,
): Region[] {
  const k = 72 / c.dpi;
  const side = c.cell * k;
  // Bins with distance > tol: bin j holds distance j + 2 (the last, ≥ CAP).
  const from = Math.max(0, tol - 1);
  const value = new Map<number, [number, number]>();
  for (let i = 0; i < counts.index.length; i++) {
    let rem = 0;
    let add = 0;
    for (let j = from; j < BINS; j++) {
      rem += counts.counts[i * CELL_COUNTS + j] ?? 0;
      add += counts.counts[i * CELL_COUNTS + BINS + j] ?? 0;
    }
    if (!rem && !add) continue;
    const idx = counts.index[i] ?? 0;
    const cx = ((idx % c.cols) + 0.5) * side;
    const cy = (Math.floor(idx / c.cols) + 0.5) * side;
    if (zones.some((z) => inside(cx, cy, z))) continue;
    value.set(idx, [rem, add]);
  }
  const seen = new Set<number>();
  const out: Region[] = [];
  for (const start of value.keys()) {
    if (seen.has(start)) continue;
    seen.add(start);
    const r: Region = {
      box: [Infinity, Infinity, -Infinity, -Infinity],
      removed: 0,
      added: 0,
      cells: [],
    };
    const stack = [start];
    while (stack.length) {
      const idx = stack.pop() ?? 0;
      const [rem, add] = value.get(idx) ?? [0, 0];
      const col = idx % c.cols;
      const row = Math.floor(idx / c.cols);
      r.removed += rem;
      r.added += add;
      r.box = union(r.box, [col * side, row * side, (col + 1) * side, (row + 1) * side]);
      r.cells.push((col + 0.5) * side, (row + 0.5) * side, rem + add);
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const x = col + dx;
          const y = row + dy;
          if (x < 0 || y < 0 || x >= c.cols || y >= c.rows) continue;
          const q = y * c.cols + x;
          if (!seen.has(q) && value.has(q)) {
            seen.add(q);
            stack.push(q);
          }
        }
    }
    out.push(r);
  }
  return out;
}

/**
 * The cells of the regions Normal lists on a drawing (M16-07): the second look
 * leaves them out, since what it finds there is the edge of an entry the first
 * look has (High's regions cover them too). Saves drawing large changes again.
 */
export function settledCells(c: DiffCells): Set<number> {
  const out = new Set<number>();
  const k = 72 / c.dpi;
  const side = c.cell * k;
  for (const r of regions(c, TOLERANCE.vector.normal, [])) {
    if (r.removed + r.added < NOISE_PX.vector) continue;
    // With the cells next to them: anything found there is within FINE_NEAR_PT of the entry.
    for (let i = 0; i < r.cells.length; i += 3) {
      const col = Math.floor((r.cells[i] ?? 0) / side);
      const row = Math.floor((r.cells[i + 1] ?? 0) / side);
      for (let y = Math.max(0, row - 1); y <= Math.min(c.rows - 1, row + 1); y++)
        for (let x = Math.max(0, col - 1); x <= Math.min(c.cols - 1, col + 1); x++)
          out.add(y * c.cols + x);
    }
  }
  return out;
}

/** Two word changes that read as one: touching, or close on one line. */
function wordsJoin(p: TextChange | undefined, q: TextChange | undefined): boolean {
  if (!p || !q) return false;
  if (near(p.box, q.box, WORD_JOIN_PT)) return true;
  const size = Math.max(p.size, q.size);
  if (Math.abs(p.cy - q.cy) > size * 0.5) return false;
  const gap = Math.max(p.box[0], q.box[0]) - Math.min(p.box[2], q.box[2]);
  return gap < size * LINE_JOIN;
}

const readingOrder = (p: TextChange, q: TextChange): number =>
  Math.abs(p.cy - q.cy) > Math.min(p.size, q.size) * 0.5 ? p.cy - q.cy : p.cx - q.cx;

/** An entry with what collating needs: its text height and its words. */
interface Found {
  entry: DiffEntry;
  /** Text height (pt): its words', or its marks' (see MARK_MIN_PT). */
  height: number;
  oldWords: TextChange[];
  newWords: TextChange[];
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((p, q) => p - q);
  return s[Math.floor(s.length / 2)] ?? 0;
};

const bound = (h: number): number => Math.min(MARK_MAX_PT, Math.max(MARK_MIN_PT, h));

/**
 * A change's text height without words: the tallest glyph-like mark in or
 * next to it (the second look's marks), else its own smaller side.
 */
function markHeight(m: SheetMaterial, marks: Map<number, number> | null, b: Box): number {
  if (marks) {
    const side = (m.cells.cell * 72) / m.cells.dpi;
    const c0 = Math.max(0, Math.floor(b[0] / side) - 1);
    const r0 = Math.max(0, Math.floor(b[1] / side) - 1);
    const c1 = Math.min(m.cells.cols - 1, Math.floor(b[2] / side) + 1);
    const r1 = Math.min(m.cells.rows - 1, Math.floor(b[3] / side) + 1);
    let best = 0;
    if ((c1 - c0 + 1) * (r1 - r0 + 1) <= marks.size * 4) {
      for (let r = r0; r <= r1; r++)
        for (let c = c0; c <= c1; c++) best = Math.max(best, marks.get(r * m.cells.cols + c) ?? 0);
    } else
      for (const [idx, h] of marks) {
        const c = idx % m.cells.cols;
        const r = Math.floor(idx / m.cells.cols);
        if (c >= c0 && c <= c1 && r >= r0 && r <= r1) best = Math.max(best, h);
      }
    if (best > 0) return bound(best);
  }
  return bound(Math.min(b[2] - b[0], b[3] - b[1]));
}

/** The second look's marks by cell (pt), when there are any. */
function marksOf(m: SheetMaterial): Map<number, number> | null {
  const f = m.fine?.marks;
  if (!f?.index.length) return null;
  const out = new Map<number, number>();
  f.index.forEach((idx, i) => {
    out.set(idx, (f.height[i] ?? 0) / 4);
  });
  return out;
}

const clip = (box: Box, m: SheetMaterial): Box => [
  Math.max(0, box[0]),
  Math.max(0, box[1]),
  Math.min(m.width, box[2]),
  Math.min(m.height, box[3]),
];

const keyOf = (box: Box): string =>
  `${String(Math.round((box[0] + box[2]) / 2 / 6))}:${String(Math.round((box[1] + box[3]) / 2 / 6))}`;

/** Top to bottom in bands a tenth of the sheet high, then left to right. */
function byPosition(m: SheetMaterial): (p: DiffEntry, q: DiffEntry) => number {
  const band = Math.max(1, m.height / 10);
  return (p, q) => {
    const bp = Math.floor(p.box[1] / band);
    const bq = Math.floor(q.box[1] / band);
    return bp !== bq ? bp - bq : p.box[0] - q.box[0] || p.box[1] - q.box[1];
  };
}

/** Keys stay unique: a repeat gets "#n", counted in `used`. */
function uniqueKeys(entries: DiffEntry[], used: Map<string, number>): void {
  for (const e of entries) {
    const n = used.get(e.key) ?? 0;
    used.set(e.key, n + 1);
    if (n) e.key = `${e.key}#${String(n)}`;
  }
}

/** The first look's entries (M12-14), exactly as before 1.3.0, with no size limit yet. */
function firstLook(m: SheetMaterial, s: DiffSettings, marks: Map<number, number> | null): Found[] {
  const kind = m.scan ? 'scan' : 'vector';
  const tol = TOLERANCE[kind][s.sensitivity];
  const regs = regions(m.cells, tol, s.zones);
  const words = m.texts.filter((w) => !s.zones.some((z) => inside(w.cx, w.cy, z)));
  // Items: the regions, then the word changes; near ones join.
  const n = regs.length + words.length;
  const sets = new Sets(n);
  const boxOf = (i: number): Box =>
    i < regs.length
      ? (regs[i]?.box ?? [0, 0, 0, 0])
      : (words[i - regs.length]?.box ?? [0, 0, 0, 0]);
  for (let i = 0; i < words.length; i++) {
    const wi = regs.length + i;
    for (let j = i + 1; j < words.length; j++)
      if (wordsJoin(words[i], words[j])) sets.join(wi, regs.length + j);
    for (let r = 0; r < regs.length; r++)
      if (near(boxOf(wi), boxOf(r), TEXT_JOIN_PT)) sets.join(wi, r);
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const root = sets.find(i);
    const g = groups.get(root);
    if (g) g.push(i);
    else groups.set(root, [i]);
  }
  const out: Found[] = [];
  for (const members of groups.values()) {
    let box: Box = [Infinity, Infinity, -Infinity, -Infinity];
    let removed = 0;
    let added = 0;
    const ws: TextChange[] = [];
    const cells: number[] = [];
    for (const i of members) {
      box = union(box, boxOf(i));
      if (i < regs.length) {
        const r = regs[i];
        if (!r) continue;
        removed += r.removed;
        added += r.added;
        cells.push(...r.cells);
      } else {
        const w = words[i - regs.length];
        if (w) ws.push(w);
      }
    }
    const px = removed + added;
    if (!ws.length && px < NOISE_PX[kind]) continue;
    const oldWords = ws.filter((w) => w.kind === 'removed').sort(readingOrder);
    const newWords = ws.filter((w) => w.kind === 'added').sort(readingOrder);
    let type: DiffType = 'geometry';
    if (ws.length) {
      let inWords = 0;
      for (let i = 0; i < cells.length; i += 3) {
        const x = cells[i] ?? 0;
        const y = cells[i + 1] ?? 0;
        if (
          ws.some((w) =>
            inside(x, y, [w.box[0] - 1.5, w.box[1] - 1.5, w.box[2] + 1.5, w.box[3] + 1.5]),
          )
        )
          inWords += cells[i + 2] ?? 0;
      }
      type = px === 0 || inWords >= px * TEXT_SHARE ? 'text' : 'both';
    }
    // Clipped to the sheet (the last cells reach past its edge).
    box = clip(box, m);
    out.push({
      entry: {
        key: keyOf(box),
        kind: kindOf(removed, added, oldWords, newWords),
        type,
        box,
        removed,
        added,
        old: oldWords.map((w) => w.text).join(' '),
        new: newWords.map((w) => w.text).join(' '),
      },
      height: ws.length ? median(ws.map((w) => w.box[3] - w.box[1])) : markHeight(m, marks, box),
      oldWords,
      newWords,
    });
  }
  return out;
}

/** Added, removed or changed: by the share of each side's pixels, words swapped in place first. */
function kindOf(
  removed: number,
  added: number,
  oldWords: readonly TextChange[],
  newWords: readonly TextChange[],
): DiffKind {
  const px = removed + added;
  if (oldWords.length && newWords.length) return 'changed';
  if (px > 0) {
    const share = removed / px;
    return share > 0.85 ? 'removed' : share < 0.15 ? 'added' : 'changed';
  }
  return oldWords.length ? 'removed' : 'added';
}

/**
 * The second look's entries (M16-07): its regions at the sensitivity's fine
 * tolerance, away from every first-look entry. Pixels are counted in the
 * first look's size (a fine pixel is a quarter of one).
 */
function secondLook(
  m: SheetMaterial,
  s: DiffSettings,
  first: readonly Found[],
  marks: Map<number, number> | null,
): Found[] {
  const tol = FINE_TOLERANCE[s.sensitivity];
  if (!m.fine || m.scan || tol === null) return [];
  const area = FINE_FACTOR * FINE_FACTOR;
  const out: Found[] = [];
  for (const r of regions(m.cells, tol, s.zones, m.fine)) {
    if (r.removed + r.added < FINE_NOISE_PX) continue;
    if (first.some((f) => near(f.entry.box, r.box, FINE_NEAR_PT))) continue;
    const box = clip(r.box, m);
    const removed = r.removed / area;
    const added = r.added / area;
    out.push({
      entry: {
        key: keyOf(box),
        kind: kindOf(removed, added, [], []),
        type: 'geometry',
        box,
        removed,
        added,
        old: '',
        new: '',
      },
      height: markHeight(m, marks, box),
      oldWords: [],
      newWords: [],
    });
  }
  return out;
}

/** Gap between two boxes (pt; 0 when they touch or overlap). */
function gap(p: Box, q: Box): number {
  const dx = Math.max(0, Math.max(p[0], q[0]) - Math.min(p[2], q[2]));
  const dy = Math.max(0, Math.max(p[1], q[1]) - Math.min(p[3], q[3]));
  return Math.hypot(dx, dy);
}

/** Collates entries closer than `heights` text heights (Q25): one outline, one entry. */
function collate(
  found: Found[],
  heights: number,
  order: (p: DiffEntry, q: DiffEntry) => number,
): DiffEntry[] {
  if (heights <= 0) return found.map((f) => f.entry);
  const sets = new Sets(found.length);
  for (let i = 0; i < found.length; i++)
    for (let j = i + 1; j < found.length; j++) {
      const p = found[i];
      const q = found[j];
      if (!p || !q) continue;
      if (gap(p.entry.box, q.entry.box) < heights * Math.max(p.height, q.height)) sets.join(i, j);
    }
  const groups = new Map<number, Found[]>();
  found.forEach((f, i) => {
    const root = sets.find(i);
    const g = groups.get(root);
    if (g) g.push(f);
    else groups.set(root, [f]);
  });
  const out: DiffEntry[] = [];
  for (const g of groups.values()) {
    const first = g[0];
    if (!first) continue;
    if (g.length === 1) {
      out.push(first.entry);
      continue;
    }
    g.sort((p, q) => order(p.entry, q.entry));
    let box: Box = [Infinity, Infinity, -Infinity, -Infinity];
    let removed = 0;
    let added = 0;
    const types = new Set<DiffType>();
    const oldWords: TextChange[] = [];
    const newWords: TextChange[] = [];
    for (const f of g) {
      box = union(box, f.entry.box);
      removed += f.entry.removed;
      added += f.entry.added;
      types.add(f.entry.type);
      oldWords.push(...f.oldWords);
      newWords.push(...f.newWords);
    }
    oldWords.sort(readingOrder);
    newWords.sort(readingOrder);
    const type: DiffType = types.size === 1 ? (types.values().next().value ?? 'geometry') : 'both';
    out.push({
      key: `${g[0]?.entry.key ?? ''}+${String(g.length)}`,
      kind: kindOf(removed, added, oldWords, newWords),
      type,
      box,
      removed,
      added,
      old: oldWords.map((w) => w.text).join(' '),
      new: newWords.map((w) => w.text).join(' '),
      parts: g.map((f) => f.entry.key),
    });
  }
  return out;
}

/** The sheet's differences at `settings`. */
export function sheetDiff(m: SheetMaterial, s: DiffSettings): SheetDiff {
  const order = byPosition(m);
  const marks = marksOf(m);
  const first = firstLook(m, s, marks);
  // The first look's keys as before 1.3.0 (ticks saved then still apply), then the second look's.
  first.sort((p, q) => order(p.entry, q.entry));
  const used = new Map<string, number>();
  uniqueKeys(
    first.map((f) => f.entry),
    used,
  );
  const second = secondLook(m, s, first, marks);
  second.sort((p, q) => order(p.entry, q.entry));
  uniqueKeys(
    second.map((f) => f.entry),
    used,
  );
  const all = [...first, ...second];
  let entries = collate(all, GROUP_HEIGHTS[s.group ?? 'normal'], order);
  if (s.minSize > 0)
    entries = entries.filter(
      (e) => Math.max(e.box[2] - e.box[0], e.box[3] - e.box[1]) >= s.minSize,
    );
  entries.sort(order);
  let changed = 0;
  for (const e of entries) changed += e.removed + e.added;
  return {
    entries,
    percent: m.cells.ink > 0 ? Math.min(100, (100 * changed) / m.cells.ink) : 0,
    scan: m.scan,
  };
}
