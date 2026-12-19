// The print sheet layout (D-97, ADR-039 Amendment 3; spike S39, moved here by
// M16-08). Pure code (no PDFium, no DOM): which page, or part of a page, lands
// where on which sheet of paper. The sheet PDF builder
// (src/workers/work/printSheets.ts), the dialog's preview and the picture
// route all draw from the same sheets, so what the preview shows is what
// prints. M16-08 uses Size; M16-11 adds Tile and Multiple to the dialog,
// a label strip under tiles and the tile map the preview's overview draws.
//
// Spaces. All lengths are PDF points. A page is laid out in its DISPLAYED
// space: the crop box with /Rotate applied, origin at the bottom-left, y up
// (`displayFromUser` maps the page's own user space there). A sheet's space
// is its media box, origin bottom-left, y up. A placement's matrix maps the
// displayed page to the sheet; its clip is the part of the displayed page
// drawn (a region, a tile, or the whole page).
import { applyAffine, thenAffine, type Affine } from '../compare/material';

export { applyAffine, thenAffine, type Affine };

export const mm = (n: number): number => (n * 72) / 25.4;
const inch = (n: number): number => n * 72;

export interface Paper {
  /** Points, portrait (width ≤ height). */
  width: number;
  height: number;
}

const iso = (w: number, h: number): Paper => ({ width: mm(w), height: mm(h) });
const imp = (w: number, h: number): Paper => ({ width: inch(w), height: inch(h) });

/** The paper list of the Print dialog (D-97): ISO A0–A5, US, ANSI C–E, Arch A–E. */
export const PAPERS = {
  A0: iso(841, 1189),
  A1: iso(594, 841),
  A2: iso(420, 594),
  A3: iso(297, 420),
  A4: iso(210, 297),
  A5: iso(148, 210),
  Letter: imp(8.5, 11),
  Legal: imp(8.5, 14),
  Tabloid: imp(11, 17),
  AnsiC: imp(17, 22),
  AnsiD: imp(22, 34),
  AnsiE: imp(34, 44),
  ArchA: imp(9, 12),
  ArchB: imp(12, 18),
  ArchC: imp(18, 24),
  ArchD: imp(24, 36),
  ArchE: imp(36, 48),
} as const satisfies Record<string, Paper>;

export type PaperId = keyof typeof PAPERS;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SourcePage {
  pageIndex: number;
  /** Displayed size in points (crop box, /Rotate applied). */
  width: number;
  height: number;
  /**
   * The part to print, in displayed points from the page's top-left corner
   * (the viewer's page space: current view, selected area); absent: the page.
   */
  region?: Rect | null;
}

export interface Margins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export type SizeMode = 'fit' | 'actual' | 'shrink' | 'custom';
export type PerSheet = 2 | 4 | 6 | 9 | 16;

export type Handling =
  | { mode: 'size'; size: SizeMode; percent?: number }
  | { mode: 'tile'; percent: number; overlap: number; cutMarks: boolean; labels: boolean }
  | {
      mode: 'multiple';
      perSheet: PerSheet;
      order: 'across' | 'down';
      border: boolean;
      /** Space between cells (points); default 3 mm. */
      gap?: number;
    };

export interface LayoutOptions {
  /** A paper size, or each sheet the size of its page (Match page size: no margins). */
  paper: Paper | 'match';
  orientation: 'auto' | 'portrait' | 'landscape';
  margins: Margins;
  handling: Handling;
  /** Turn a page a quarter when that fits it better (fixed orientation; every cell of Multiple). */
  autoRotate: boolean;
  /** Centre the page in the printable area (Size); off: top-left. */
  autoCentre: boolean;
}

export interface Placement {
  pageIndex: number;
  /** Displayed page space → sheet space. */
  matrix: Affine;
  /** The part of the displayed page drawn (displayed space, y up). */
  clip: Rect;
  /** Turned a quarter, counter-clockwise (auto-rotate). */
  turned: boolean;
  scale: number;
  /** The box the page was fitted in (sheet space): the printable area or the cell. */
  cell: Rect;
}

export interface TileInfo {
  pageIndex: number;
  /** 1-based, rows from the top, columns from the left. */
  row: number;
  col: number;
  rows: number;
  cols: number;
}

/** A comment's number on a sheet (M16-12): its centre in sheet space, digit size and text. */
export interface SheetNumber {
  x: number;
  y: number;
  size: number;
  text: string;
}

/** A line [x1, y1, x2, y2] in sheet space. */
export type Line = [number, number, number, number];

export interface Sheet {
  width: number;
  height: number;
  placements: Placement[];
  /** Set on every sheet of a tiled page. */
  tile?: TileInfo;
  cutMarks: Line[];
  /** Thin borders round placed pages (Multiple). */
  borders: Rect[];
  /** Where the tile label goes: its baseline start, font size and the width it may take. */
  label?: { x: number; y: number; size: number; maxWidth: number };
  /** Summarize comments (M16-12): the numbers beside the comments on this sheet. */
  numbers?: SheetNumber[];
  /** A sheet of the comment list (M16-12): the laid-out list and this sheet's place in it. */
  list?: { id: string; index: number };
}

/** Odd or even page numbers (1-based) of the chosen pages, optionally reversed. */
export function selectPages(
  indexes: readonly number[],
  subset: 'all' | 'odd' | 'even',
  reverse: boolean,
): number[] {
  const kept = indexes.filter((i) =>
    subset === 'all' ? true : subset === 'odd' ? (i + 1) % 2 === 1 : (i + 1) % 2 === 0,
  );
  return reverse ? kept.reverse() : kept;
}

/**
 * A page's own user space → its displayed space (crop box with /Rotate
 * applied, origin bottom-left, y up). /Rotate turns the page clockwise.
 */
export function displayFromUser(
  crop: readonly [number, number, number, number],
  rotate: number,
): Affine {
  const [x0, y0, x1, y1] = crop;
  const cw = x1 - x0;
  const ch = y1 - y0;
  const r = (((rotate % 360) + 360) % 360) as 0 | 90 | 180 | 270;
  const shift: Affine = [1, 0, 0, 1, -x0, -y0];
  const turn: Record<0 | 90 | 180 | 270, Affine> = {
    0: [1, 0, 0, 1, 0, 0],
    90: [0, -1, 1, 0, 0, cw],
    180: [-1, 0, 0, -1, cw, ch],
    270: [0, 1, -1, 0, ch, 0],
  };
  return clean(thenAffine(shift, turn[r]));
}

/** No -0 and no float dust in what is written to a file. */
function clean(m: Affine): Affine {
  return m.map((v) => Math.round(v * 1e6) / 1e6 + 0) as Affine;
}

/** The part of the page printed, displayed space y up. */
function contentOf(p: SourcePage): Rect {
  const r = p.region;
  if (!r) return { x: 0, y: 0, width: p.width, height: p.height };
  return { x: r.x, y: p.height - r.y - r.height, width: r.width, height: r.height };
}

const landscape = (w: number, h: number): boolean => w > h;

function oriented(paper: Paper, wantLandscape: boolean): { width: number; height: number } {
  return wantLandscape
    ? { width: paper.height, height: paper.width }
    : { width: paper.width, height: paper.height };
}

function printable(w: number, h: number, m: Margins): Rect {
  return {
    x: m.left,
    y: m.bottom,
    width: Math.max(1, w - m.left - m.right),
    height: Math.max(1, h - m.top - m.bottom),
  };
}

const NO_MARGINS: Margins = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * The map that puts content rect `c` (displayed space), scaled by `s` and
 * turned a quarter counter-clockwise when `turned`, with its bottom-left at
 * (px, py) on the sheet.
 */
function place(c: Rect, s: number, turned: boolean, px: number, py: number): Affine {
  if (!turned) return clean([s, 0, 0, s, px - s * c.x, py - s * c.y]);
  // (x, y) → (rh − (y − ry), x − rx), then scale, then move.
  return clean([0, s, -s, 0, px + s * (c.height + c.y), py - s * c.x]);
}

/** Fit scale of a w × h box into an area, and whether turning it fits better. */
function bestFit(
  w: number,
  h: number,
  area: { width: number; height: number },
  allowTurn: boolean,
): { scale: number; turned: boolean } {
  const straight = Math.min(area.width / w, area.height / h);
  const turned = Math.min(area.width / h, area.height / w);
  return allowTurn && turned > straight * 1.01
    ? { scale: turned, turned: true }
    : { scale: straight, turned: false };
}

// ------------------------------------------------------------------- size

function sizeSheet(p: SourcePage, o: LayoutOptions, size: SizeMode, percent: number): Sheet {
  const c = contentOf(p);
  let w: number;
  let h: number;
  let m: Margins;
  if (o.paper === 'match') {
    ({ width: w, height: h } = c);
    m = NO_MARGINS;
  } else {
    const wantLandscape =
      o.orientation === 'auto' ? landscape(c.width, c.height) : o.orientation === 'landscape';
    ({ width: w, height: h } = oriented(o.paper, wantLandscape));
    m = o.margins;
  }
  const area = printable(w, h, m);
  // Turned only on paper of a fixed orientation (auto turns the paper instead).
  const mayTurn =
    o.autoRotate &&
    o.paper !== 'match' &&
    o.orientation !== 'auto' &&
    landscape(c.width, c.height) !== landscape(area.width, area.height) &&
    c.width !== c.height;
  const turned = mayTurn;
  const cw = turned ? c.height : c.width;
  const ch = turned ? c.width : c.height;
  const fit = Math.min(area.width / cw, area.height / ch);
  const scale =
    size === 'fit'
      ? fit
      : size === 'actual'
        ? 1
        : size === 'shrink'
          ? Math.min(1, fit)
          : percent / 100;
  const pw = cw * scale;
  const ph = ch * scale;
  const px = o.autoCentre ? area.x + (area.width - pw) / 2 : area.x;
  const py = o.autoCentre ? area.y + (area.height - ph) / 2 : area.y + area.height - ph;
  return {
    width: w,
    height: h,
    placements: [
      {
        pageIndex: p.pageIndex,
        matrix: place(c, scale, turned, px, py),
        clip: c,
        turned,
        scale,
        cell: area,
      },
    ],
    cutMarks: [],
    borders: [],
  };
}

// ------------------------------------------------------------------- tile

const FIT_SLACK = 0.5; // points: "595.28 on 595.276 paper" still fits

function tileCount(
  sw: number,
  sh: number,
  area: Rect,
  overlap: number,
): { cols: number; rows: number } {
  const n = (len: number, room: number) =>
    len <= room + FIT_SLACK ? 1 : Math.ceil((len - overlap) / (room - overlap));
  return { cols: n(sw, area.width), rows: n(sh, area.height) };
}

/** The least room at the foot of a tile for its label (M16-11): a label never covers the page. */
export const LABEL_ROOM = mm(5);

function tileSheets(
  p: SourcePage,
  o: LayoutOptions,
  h: Extract<Handling, { mode: 'tile' }>,
): Sheet[] {
  const c = contentOf(p);
  // Labels go in the bottom margin; a smaller margin grows to a strip for them.
  const margins: Margins =
    h.labels && o.margins.bottom < LABEL_ROOM ? { ...o.margins, bottom: LABEL_ROOM } : o.margins;
  const s = h.percent / 100;
  const sw = c.width * s;
  const sh = c.height * s;
  if (o.paper === 'match') return [sizeSheet(p, o, 'custom', h.percent)];
  const paper = o.paper;
  const choices =
    o.orientation === 'auto'
      ? [landscape(sw, sh), !landscape(sw, sh)]
      : [o.orientation === 'landscape'];
  // A page no larger than the paper prints on one sheet, as Size › shrink at this scale.
  const fitsPaper = choices.some((l) => {
    const sz = oriented(paper, l);
    return sw <= sz.width + FIT_SLACK && sh <= sz.height + FIT_SLACK;
  });
  if (fitsPaper) {
    const one = sizeSheet(p, o, 'custom', h.percent);
    const pl = one.placements[0];
    if (pl) {
      const fit = Math.min(
        pl.cell.width / (pl.turned ? c.height : c.width),
        pl.cell.height / (pl.turned ? c.width : c.height),
      );
      if (fit < s) return [sizeSheet(p, o, 'fit', 100)];
    }
    return [one];
  }
  let best: { l: boolean; cols: number; rows: number; area: Rect; w: number; h: number } | null =
    null;
  for (const l of choices) {
    const sz = oriented(paper, l);
    const area = printable(sz.width, sz.height, margins);
    const overlap = Math.min(h.overlap, area.width / 2, area.height / 2);
    const { cols, rows } = tileCount(sw, sh, area, overlap);
    if (!best || cols * rows < best.cols * best.rows)
      best = { l, cols, rows, area, w: sz.width, h: sz.height };
  }
  if (!best) return [];
  const { cols, rows, area } = best;
  const overlap = Math.min(h.overlap, area.width / 2, area.height / 2);
  const stepX = area.width - overlap;
  const stepY = area.height - overlap;
  const sheets: Sheet[] = [];
  for (let r = 0; r < rows; r++)
    for (let k = 0; k < cols; k++) {
      // The tile's window in scaled content space, from the content's top-left.
      const X0 = k * stepX;
      const Y0 = r * stepY;
      const wX = Math.min(area.width, sw - X0);
      const hY = Math.min(area.height, sh - Y0);
      const clip: Rect = {
        x: c.x + X0 / s,
        y: c.y + c.height - (Y0 + hY) / s,
        width: wX / s,
        height: hY / s,
      };
      const top = area.y + area.height;
      const matrix = clean([s, 0, 0, s, area.x - s * c.x - X0, top - s * (c.y + c.height) + Y0]);
      const sheet: Sheet = {
        width: best.w,
        height: best.h,
        placements: [{ pageIndex: p.pageIndex, matrix, clip, turned: false, scale: s, cell: area }],
        tile: { pageIndex: p.pageIndex, row: r + 1, col: k + 1, rows, cols },
        cutMarks: [],
        borders: [],
      };
      // The tile's own part (not shared with the tile before it): trim lines.
      if (h.cutMarks) {
        const left = area.x + (k > 0 ? overlap : 0);
        const right = area.x + wX;
        const topY = top - (r > 0 ? overlap : 0);
        const bottom = top - hY;
        sheet.cutMarks = cropMarks({ left, right, top: topY, bottom }, area, margins);
      }
      if (h.labels) {
        // In the bottom margin (at least LABEL_ROOM), between the tile's own trim lines so
        // no cut mark runs through it.
        const room = margins.bottom;
        const left = area.x + (k > 0 ? overlap : 0) + mm(2);
        sheet.label = {
          x: left,
          y: Math.max(2, (room - 6) / 2),
          size: Math.min(7, room - 2),
          maxWidth: Math.max(mm(10), area.x + wX - mm(2) - left),
        };
      }
      sheets.push(sheet);
    }
  return sheets;
}

/**
 * Crop-mark ticks at the trim lines: from the printable area's edge out into
 * the margin, or inward along the edge when the margin is under 2 mm.
 */
function cropMarks(
  t: { left: number; right: number; top: number; bottom: number },
  area: Rect,
  m: Margins,
): Line[] {
  const out: Line[] = [];
  const tick = (room: number, at: number, edge: number, dir: 1 | -1, vertical: boolean) => {
    const outside = room >= mm(2);
    const len = outside ? Math.min(mm(6), room - 1) : mm(4);
    const a = outside ? edge + dir : edge;
    const b = outside ? edge + dir * (1 + len) : edge - dir * len;
    out.push(vertical ? [at, a, at, b] : [a, at, b, at]);
  };
  const right = area.x + area.width;
  const top = area.y + area.height;
  for (const x of [t.left, t.right]) {
    tick(m.top, x, top, 1, true);
    tick(m.bottom, x, area.y, -1, true);
  }
  for (const y of [t.top, t.bottom]) {
    tick(m.left, y, area.x, -1, false);
    tick(m.right, y, right, 1, false);
  }
  return out;
}

/** Every tile of a tiled page, for the preview's overview (M16-11). */
export interface TileMap {
  pageIndex: number;
  rows: number;
  cols: number;
  /** The part of the page tiled (displayed space, y up): the page, or the part in view. */
  content: Rect;
  /** Each tile's part of the page (its clip), rows from the top, columns from the left. */
  tiles: Rect[];
  /** The tile on the sheet asked for, 0-based in `tiles`. */
  current: number;
}

/** The tiles of the page sheet `index` shows a tile of (null: not a tile). */
export function tileMapOf(sheets: readonly Sheet[], index: number): TileMap | null {
  const t = sheets[index]?.tile;
  if (!t) return null;
  const current = (t.row - 1) * t.cols + (t.col - 1);
  const run = sheets.slice(index - current, index - current + t.rows * t.cols);
  const tiles = run.flatMap((s) =>
    s.tile?.pageIndex === t.pageIndex && s.placements[0] ? [s.placements[0].clip] : [],
  );
  if (tiles.length !== t.rows * t.cols) return null;
  const x0 = Math.min(...tiles.map((r) => r.x));
  const y0 = Math.min(...tiles.map((r) => r.y));
  const x1 = Math.max(...tiles.map((r) => r.x + r.width));
  const y1 = Math.max(...tiles.map((r) => r.y + r.height));
  return {
    pageIndex: t.pageIndex,
    rows: t.rows,
    cols: t.cols,
    content: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 },
    tiles,
    current,
  };
}

/** The whole tiled part of the page on a sheet of its own size, drawn small for the overview. */
export function overviewSheet(map: TileMap): Sheet {
  const c = map.content;
  return {
    width: c.width,
    height: c.height,
    placements: [
      {
        pageIndex: map.pageIndex,
        matrix: clean([1, 0, 0, 1, -c.x, -c.y]),
        clip: c,
        turned: false,
        scale: 1,
        cell: { x: 0, y: 0, width: c.width, height: c.height },
      },
    ],
    cutMarks: [],
    borders: [],
  };
}

// --------------------------------------------------------------- multiple

const GRID: Record<PerSheet, [number, number]> = {
  2: [1, 2],
  4: [2, 2],
  6: [2, 3],
  9: [3, 3],
  16: [4, 4],
};

function cellsOf(
  area: Rect,
  cols: number,
  rows: number,
  gap: number,
): { width: number; height: number; at: (col: number, row: number) => Rect } {
  const width = (area.width - (cols - 1) * gap) / cols;
  const height = (area.height - (rows - 1) * gap) / rows;
  return {
    width,
    height,
    at: (col, row) => ({
      x: area.x + col * (width + gap),
      y: area.y + area.height - (row + 1) * height - row * gap,
      width,
      height,
    }),
  };
}

function multipleSheets(
  pages: readonly SourcePage[],
  o: LayoutOptions,
  h: Extract<Handling, { mode: 'multiple' }>,
): Sheet[] {
  const first = pages[0];
  if (!first) return [];
  const paper: Paper =
    o.paper === 'match'
      ? { width: Math.min(first.width, first.height), height: Math.max(first.width, first.height) }
      : o.paper;
  const gap = h.gap ?? mm(3);
  const [pc, pr] = GRID[h.perSheet];
  const layoutFor = (l: boolean) => {
    const sz = oriented(paper, l);
    const area = printable(sz.width, sz.height, o.margins);
    const [cols, rows] = l ? [pr, pc] : [pc, pr];
    return { l, sz, area, cols, rows, cells: cellsOf(area, cols, rows, gap) };
  };
  let lay = layoutFor(o.orientation === 'landscape');
  if (o.orientation === 'auto') {
    // The orientation that gives the first page the larger cell.
    const c = contentOf(first);
    const portrait = layoutFor(false);
    const land = layoutFor(true);
    // A turned page counts a little less: a 6-up of portrait pages goes on landscape paper
    // rather than on portrait paper with every page turned.
    const score = (cells: { width: number; height: number }) => {
      const f = bestFit(c.width, c.height, cells, o.autoRotate);
      return f.scale * (f.turned ? 0.99 : 1);
    };
    lay = score(land.cells) > score(portrait.cells) * 1.001 ? land : portrait;
  }
  const n = h.perSheet;
  const sheets: Sheet[] = [];
  for (let i = 0; i < pages.length; i += n) {
    const sheet: Sheet = {
      width: lay.sz.width,
      height: lay.sz.height,
      placements: [],
      cutMarks: [],
      borders: [],
    };
    pages.slice(i, i + n).forEach((p, k) => {
      const col = h.order === 'across' ? k % lay.cols : Math.floor(k / lay.rows);
      const row = h.order === 'across' ? Math.floor(k / lay.cols) : k % lay.rows;
      const cell = lay.cells.at(col, row);
      const c = contentOf(p);
      const { scale, turned } = bestFit(c.width, c.height, cell, o.autoRotate);
      const pw = (turned ? c.height : c.width) * scale;
      const ph = (turned ? c.width : c.height) * scale;
      const px = cell.x + (cell.width - pw) / 2;
      const py = cell.y + (cell.height - ph) / 2;
      sheet.placements.push({
        pageIndex: p.pageIndex,
        matrix: place(c, scale, turned, px, py),
        clip: c,
        turned,
        scale,
        cell,
      });
      if (h.border) sheet.borders.push({ x: px, y: py, width: pw, height: ph });
    });
    sheets.push(sheet);
  }
  return sheets;
}

// ------------------------------------------------------------------ entry

/** The sheets for `pages` (in print order) with these options. */
export function layoutSheets(pages: readonly SourcePage[], o: LayoutOptions): Sheet[] {
  const h = o.handling;
  if (h.mode === 'multiple') return multipleSheets(pages, o, h);
  if (h.mode === 'tile') return pages.flatMap((p) => tileSheets(p, o, h));
  return pages.map((p) => sizeSheet(p, o, h.size, h.percent ?? 100));
}
