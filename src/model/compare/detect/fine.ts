// The second, finer look of difference detection (M16-07, D-99, spike S40).
// The first look (detector.ts) counts ink at 150 dpi and calls a mark
// unchanged when the other revision has ink within 2 px: a changed digit
// mostly covers the old one and a decimal point sits that close to its
// neighbours, so both stayed below the count that makes an entry. Where the
// first look saw any one-sided ink, the sheet is drawn again at twice the
// resolution in small windows and counted with the same detector, so a mark
// is unchanged only when the other side has ink within half the distance.
//
// Which cells get the second look:
// - a sheet compared as is (A drawn with no transform): both rasters are
//   drawn on the same pixel grid, so ink that is the same is the same pixel
//   for pixel and every cell with one-sided ink at any distance is a change
//   or the edge of one (S40: no other cell on the corpus);
// - a sheet drawn through an alignment: the edges of every line differ by a
//   pixel, so only cells with ink 2 px or more from the other side's (the
//   evidence High counts) are looked at again.
// Scans keep the first look only (paper noise). Windows stay small and are
// drawn band by band (S28: never a whole sheet in memory).
import type { RasterBand } from '../material';
import { CELL_COUNTS, DiffDetector, type DiffCells } from './detector';

/** The second look's resolution as a multiple of the first's. */
export const FINE_FACTOR = 2;
/** Cells around a window's counted cells: distances near its edge would see no ink beyond it. */
const MARGIN = 1;
/** Candidate cells this close (cells) share a window. */
const JOIN = 2;

/** A window of the second look. */
export interface FineWindow {
  /** The cells counted (the sheet's cells, inclusive). */
  c0: number;
  r0: number;
  c1: number;
  r1: number;
  /** The window drawn, in px of the fine raster. */
  left: number;
  top: number;
  cols: number;
  rows: number;
}

/** A sheet's second look: the windows and the fine raster's size. */
export interface FinePlan {
  dpi: number;
  /** The fine raster's size (px): B's frame at `dpi`. */
  width: number;
  height: number;
  windows: FineWindow[];
}

/**
 * Cells that get the second look (see above), less the cells of entries the
 * first look already has (`settled`).
 */
export function fineCandidates(
  c: DiffCells,
  exact: boolean,
  settled: ReadonlySet<number> = new Set(),
): Uint32Array {
  const all = exact ? (c.touched ?? new Uint32Array()) : c.index;
  return settled.size ? all.filter((i) => !settled.has(i)) : all;
}

/**
 * Groups candidate cells into windows: cells within JOIN of each other share
 * one, and windows that would overlap merge. Each window counts the bounding
 * box of its cells and is drawn MARGIN cells wider.
 */
export function fineWindows(
  c: DiffCells,
  candidates: Uint32Array,
  fine: { width: number; height: number },
): FineWindow[] {
  if (!candidates.length) return [];
  const want = new Set(candidates);
  const seen = new Set<number>();
  const boxes: [number, number, number, number][] = [];
  for (const start of candidates) {
    if (seen.has(start)) continue;
    seen.add(start);
    const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    const stack = [start];
    while (stack.length) {
      const idx = stack.pop() ?? 0;
      const col = idx % c.cols;
      const row = Math.floor(idx / c.cols);
      box[0] = Math.min(box[0], col);
      box[1] = Math.min(box[1], row);
      box[2] = Math.max(box[2], col);
      box[3] = Math.max(box[3], row);
      for (let dy = -JOIN; dy <= JOIN; dy++)
        for (let dx = -JOIN; dx <= JOIN; dx++) {
          const x = col + dx;
          const y = row + dy;
          if (x < 0 || y < 0 || x >= c.cols || y >= c.rows) continue;
          const q = y * c.cols + x;
          if (want.has(q) && !seen.has(q)) {
            seen.add(q);
            stack.push(q);
          }
        }
    }
    boxes.push(box);
  }
  // Windows whose drawn areas overlap merge (repeat until none do).
  const grown = (b: [number, number, number, number]): [number, number, number, number] => [
    b[0] - 2 * MARGIN,
    b[1] - 2 * MARGIN,
    b[2] + 2 * MARGIN,
    b[3] + 2 * MARGIN,
  ];
  let merged = true;
  while (merged) {
    merged = false;
    boxes.sort((p, q) => p[1] - q[1] || p[0] - q[0]);
    for (let i = 0; i < boxes.length && !merged; i++) {
      const p = boxes[i];
      if (!p) continue;
      const gp = grown(p);
      for (let j = i + 1; j < boxes.length; j++) {
        const q = boxes[j];
        if (!q) continue;
        if (q[1] > gp[3]) break;
        if (q[0] <= gp[2] && gp[0] <= q[2]) {
          boxes[i] = [
            Math.min(p[0], q[0]),
            Math.min(p[1], q[1]),
            Math.max(p[2], q[2]),
            Math.max(p[3], q[3]),
          ];
          boxes.splice(j, 1);
          merged = true;
          break;
        }
      }
    }
  }
  const side = c.cell * FINE_FACTOR;
  return boxes.map(([c0, r0, c1, r1]) => {
    const left = Math.max(0, (c0 - MARGIN) * side);
    const top = Math.max(0, (r0 - MARGIN) * side);
    const right = Math.min(fine.width, (c1 + 1 + MARGIN) * side);
    const bottom = Math.min(fine.height, (r1 + 1 + MARGIN) * side);
    return {
      c0,
      r0,
      c1,
      r1,
      left,
      top,
      cols: Math.max(1, right - left),
      rows: Math.max(1, bottom - top),
    };
  });
}

/** The second look's counts: per sheet cell (ascending), CELL_COUNTS fine pixels each. */
export interface FineCells {
  index: Uint32Array;
  counts: Uint16Array;
  /**
   * The text height around each looked-at cell (Q25, "taken from the marks
   * themselves"): the tallest glyph-like mark of either revision with ink in
   * the cell, in quarter points (0: none). Cells ascending.
   */
  marks: { index: Uint32Array; height: Uint8Array };
}

export const fineBytes = (f: FineCells): number =>
  f.index.byteLength +
  f.counts.byteLength +
  f.marks.index.byteLength +
  f.marks.height.byteLength +
  64;

/** A mark is glyph-like (S40): at least this tall and at most this tall (pt) … */
const GLYPH_MIN_PT = 1;
const GLYPH_MAX_PT = 20;
/** … and no wider than this many times its height (a line is not a glyph). */
const GLYPH_WIDTH = 2;

/**
 * The marks of a window: its ink (either revision) in connected pieces,
 * labelled row by row as the bands come (8-connected, union-find), with each
 * piece's extent and the pieces each cell holds. Nothing but two label rows
 * is kept per pixel.
 */
class Marks {
  private readonly cols: number;
  private readonly side: number;
  private readonly level: number;
  private prev: Int32Array;
  private cur: Int32Array;
  private readonly up: number[] = [0];
  private readonly ext: number[] = [0, 0, 0, 0];
  /** Labels seen per cell of the window (cell-row-major). */
  private readonly seen = new Map<number, Set<number>>();
  private row = 0;

  constructor(cols: number, side: number, level: number) {
    this.cols = cols;
    this.side = side;
    this.level = level;
    this.prev = new Int32Array(cols);
    this.cur = new Int32Array(cols);
  }

  private find(i: number): number {
    let r = i;
    while (this.up[r] !== r) r = this.up[r] ?? r;
    while (this.up[i] !== r) {
      const n = this.up[i] ?? r;
      this.up[i] = r;
      i = n;
    }
    return r;
  }

  private join(p: number, q: number): number {
    const a = this.find(p);
    const b = this.find(q);
    if (a === b) return a;
    const [root, child] = a < b ? [a, b] : [b, a];
    this.up[child] = root;
    const e = this.ext;
    e[root * 4] = Math.min(e[root * 4] ?? 0, e[child * 4] ?? 0);
    e[root * 4 + 1] = Math.min(e[root * 4 + 1] ?? 0, e[child * 4 + 1] ?? 0);
    e[root * 4 + 2] = Math.max(e[root * 4 + 2] ?? 0, e[child * 4 + 2] ?? 0);
    e[root * 4 + 3] = Math.max(e[root * 4 + 3] ?? 0, e[child * 4 + 3] ?? 0);
    return root;
  }

  /** The next rows of both rasters (the window's columns). */
  add(a: Uint8Array, b: Uint8Array, rows: number): void {
    const w = this.cols;
    for (let r = 0; r < rows; r++, this.row++) {
      const y = this.row;
      const cy = Math.floor(y / this.side);
      let last = 0;
      for (let x = 0; x < w; x++) {
        const i = r * w + x;
        if ((a[i] ?? 0) <= this.level && (b[i] ?? 0) <= this.level) {
          this.cur[x] = 0;
          last = 0;
          continue;
        }
        let label = 0;
        for (const n of [
          x > 0 ? (this.cur[x - 1] ?? 0) : 0,
          x > 0 ? (this.prev[x - 1] ?? 0) : 0,
          this.prev[x] ?? 0,
          x + 1 < w ? (this.prev[x + 1] ?? 0) : 0,
        ])
          if (n) label = label ? this.join(label, n) : this.find(n);
        if (!label) {
          label = this.up.length;
          this.up.push(label);
          this.ext.push(x, y, x, y);
        } else {
          const e = this.ext;
          e[label * 4] = Math.min(e[label * 4] ?? x, x);
          e[label * 4 + 2] = Math.max(e[label * 4 + 2] ?? x, x);
          e[label * 4 + 3] = y;
        }
        this.cur[x] = label;
        if (label !== last) {
          const cell = cy * Math.ceil(w / this.side) + Math.floor(x / this.side);
          let set = this.seen.get(cell);
          if (!set) {
            set = new Set();
            this.seen.set(cell, set);
          }
          set.add(label);
          last = label;
        }
      }
      [this.prev, this.cur] = [this.cur, this.prev];
    }
  }

  /** The tallest glyph-like mark per window cell (px), cells without one left out. */
  heights(pt: number): Map<number, number> {
    const out = new Map<number, number>();
    for (const [cell, labels] of this.seen) {
      let best = 0;
      for (const l of labels) {
        const r = this.find(l);
        const w = ((this.ext[r * 4 + 2] ?? 0) - (this.ext[r * 4] ?? 0) + 1) * pt;
        const h = ((this.ext[r * 4 + 3] ?? 0) - (this.ext[r * 4 + 1] ?? 0) + 1) * pt;
        if (h >= GLYPH_MIN_PT && h <= GLYPH_MAX_PT && w <= GLYPH_WIDTH * h)
          best = Math.max(best, h);
      }
      if (best > 0) out.set(cell, best);
    }
    return out;
  }
}

/** Folds the windows' bands in, window by window, and gives the fine counts at the end. */
export class FineLook {
  readonly plan: FinePlan;
  private readonly cell: number;
  private readonly sheetCols: number;
  private readonly inkLevel: number;
  private current = -1;
  private det: DiffDetector | null = null;
  private marks: Marks | null = null;
  private readonly cells = new Map<number, Uint16Array>();
  private readonly heights = new Map<number, number>();

  constructor(plan: FinePlan, sheet: { cell: number; cols: number }, inkLevel: number) {
    this.plan = plan;
    this.cell = sheet.cell * FINE_FACTOR;
    this.sheetCols = sheet.cols;
    this.inkLevel = inkLevel;
  }

  /** Bytes held: the window's detector and the counts so far. */
  get bytes(): number {
    return (
      (this.det?.bytes ?? 0) + this.cells.size * (8 + CELL_COUNTS * 2) + this.heights.size * 16
    );
  }

  /** A band of window `w` (rows of the fine raster, the window's columns only). */
  add(w: number, a: RasterBand, b: RasterBand): void {
    const win = this.plan.windows[w];
    if (!win) throw new Error('no such window');
    if (w !== this.current) {
      this.finishWindow();
      this.current = w;
      this.det = new DiffDetector(win.cols, win.rows, this.plan.dpi, this.inkLevel, this.cell);
      this.marks = new Marks(win.cols, this.cell, this.inkLevel);
    }
    const local = (r: RasterBand): RasterBand => ({
      width: win.cols,
      height: win.rows,
      top: r.top - win.top,
      rows: r.rows,
      data: r.data,
    });
    if (a.width !== win.cols || b.width !== win.cols)
      throw new Error('band width does not match the window');
    this.det?.add(local(a), local(b));
    this.marks?.add(a.data, b.data, a.rows);
  }

  private finishWindow(): void {
    const win = this.plan.windows[this.current];
    const det = this.det;
    const marks = this.marks;
    this.det = null;
    this.marks = null;
    if (!win || !det) return;
    if (!det.complete) throw new Error('window bands incomplete');
    const got = det.cells();
    // The window starts on a sheet cell boundary (or the sheet's edge).
    const col0 = Math.round(win.left / this.cell);
    const row0 = Math.round(win.top / this.cell);
    if (marks)
      for (const [cell, h] of marks.heights(72 / this.plan.dpi)) {
        const col = col0 + (cell % got.cols);
        const row = row0 + Math.floor(cell / got.cols);
        if (col < win.c0 || col > win.c1 || row < win.r0 || row > win.r1) continue;
        this.heights.set(row * this.sheetCols + col, h);
      }
    for (let i = 0; i < got.index.length; i++) {
      const idx = got.index[i] ?? 0;
      const col = col0 + (idx % got.cols);
      const row = row0 + Math.floor(idx / got.cols);
      if (col < win.c0 || col > win.c1 || row < win.r0 || row > win.r1) continue;
      this.cells.set(
        row * this.sheetCols + col,
        got.counts.slice(i * CELL_COUNTS, (i + 1) * CELL_COUNTS),
      );
    }
  }

  /** The counts once every window is in. */
  result(): FineCells {
    this.finishWindow();
    this.current = -1;
    const index = [...this.cells.keys()].sort((p, q) => p - q);
    const counts = new Uint16Array(index.length * CELL_COUNTS);
    index.forEach((idx, i) => {
      const c = this.cells.get(idx);
      if (c) counts.set(c, i * CELL_COUNTS);
    });
    const marked = [...this.heights.keys()].sort((p, q) => p - q);
    return {
      index: Uint32Array.from(index),
      counts,
      marks: {
        index: Uint32Array.from(marked),
        height: Uint8Array.from(marked, (k) =>
          Math.min(255, Math.round((this.heights.get(k) ?? 0) * 4)),
        ),
      },
    };
  }
}
