// Place on Pages (M16-15, D-98, plan §15; ADR-039 Amendment 2 decision 5,
// spike S38's geometry): where one stamp goes on each of many pages, as the
// reader sees the page. A page's /Rotate turns it clockwise for display and
// its crop box is what shows; an anchor (corner, edge, centre) with margins,
// or the spot the selected stamp has, is taken in that displayed view, the
// stamp upright to the reader. The result is the /Rect in user space; the
// appearance's /Matrix (`uprightMatrix`) turns the drawing back by the
// page's rotation. Pure.

export type Box = [number, number, number, number];

export const ANCHORS = [
  'top-left',
  'top',
  'top-right',
  'left',
  'centre',
  'right',
  'bottom-left',
  'bottom',
  'bottom-right',
] as const;
export type Anchor = (typeof ANCHORS)[number];

export interface PageView {
  /** The crop box (the media box when there is none), user space. */
  crop: Box;
  /** /Rotate: 0, 90, 180 or 270 (clockwise). */
  rotate: number;
}

/** A box on the page as displayed: points from its top-left corner, y down. */
export interface Spot {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where the stamp goes on every page: an anchor with margins and a scale, or one spot. */
export type Position =
  | { anchor: Anchor; marginX: number; marginY: number; scale: number }
  | { spot: Spot };

/** The scale a stamp may be placed at (1 = its own size). */
export const SCALE_MIN = 0.25;
export const SCALE_MAX = 4;

const norm = (r: number): number => (((Math.round(r / 90) * 90) % 360) + 360) % 360;

/** The page as displayed: width and height. */
export function viewSize(p: PageView): { width: number; height: number } {
  const w = p.crop[2] - p.crop[0];
  const h = p.crop[3] - p.crop[1];
  return norm(p.rotate) % 180 ? { width: h, height: w } : { width: w, height: h };
}

/** A displayed point (origin top left, y down) in user space. */
export function toUser(p: PageView, sx: number, sy: number): [number, number] {
  const [x0, y0, x1, y1] = p.crop;
  switch (norm(p.rotate)) {
    case 90:
      return [x0 + sy, y0 + sx];
    case 180:
      return [x1 - sx, y0 + sy];
    case 270:
      return [x1 - sy, y1 - sx];
    default:
      return [x0 + sx, y1 - sy];
  }
}

/** A user-space point as displayed (origin top left, y down). */
export function toView(p: PageView, ux: number, uy: number): [number, number] {
  const [x0, y0, x1, y1] = p.crop;
  switch (norm(p.rotate)) {
    case 90:
      return [uy - y0, ux - x0];
    case 180:
      return [x1 - ux, uy - y0];
    case 270:
      return [y1 - uy, x1 - ux];
    default:
      return [ux - x0, y1 - uy];
  }
}

/** The appearance /Matrix that keeps a drawing upright on a page turned by `rotate`. */
export function uprightMatrix(rotate: number): [number, number, number, number, number, number] {
  switch (norm(rotate)) {
    case 90:
      return [0, 1, -1, 0, 0, 0];
    case 180:
      return [-1, 0, 0, -1, 0, 0];
    case 270:
      return [0, -1, 1, 0, 0, 0];
    default:
      return [1, 0, 0, 1, 0, 0];
  }
}

/** A displayed box as a /Rect in user space. */
export function spotRect(p: PageView, s: Spot): Box {
  const a = toUser(p, s.x, s.y);
  const b = toUser(p, s.x + s.width, s.y + s.height);
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
}

/** A /Rect (user space) as the box the reader sees. */
export function spotOf(p: PageView, rect: Box): Spot {
  const a = toView(p, rect[0], rect[1]);
  const b = toView(p, rect[2], rect[3]);
  return {
    x: Math.min(a[0], b[0]),
    y: Math.min(a[1], b[1]),
    width: Math.abs(b[0] - a[0]),
    height: Math.abs(b[1] - a[1]),
  };
}

/**
 * The box of a stamp `w` × `h` points (as the reader sees it) on the
 * displayed page: at the anchor inside the margins, or at the spot. A stamp
 * larger than the page inside its margins is made smaller, its proportions
 * kept; a spot that would leave the page is moved back onto it.
 */
export function placedSpot(p: PageView, w: number, h: number, pos: Position): Spot {
  const v = viewSize(p);
  if ('spot' in pos) {
    const k = Math.min(1, v.width / pos.spot.width, v.height / pos.spot.height);
    const width = pos.spot.width * k;
    const height = pos.spot.height * k;
    return {
      x: Math.min(Math.max(0, pos.spot.x), v.width - width),
      y: Math.min(Math.max(0, pos.spot.y), v.height - height),
      width,
      height,
    };
  }
  const scale = Math.min(Math.max(pos.scale, SCALE_MIN), SCALE_MAX);
  // Margins never take more than a third of the page each.
  const mx = Math.min(Math.max(0, pos.marginX), v.width / 3);
  const my = Math.min(Math.max(0, pos.marginY), v.height / 3);
  const k = Math.min(scale, (v.width - 2 * mx) / w, (v.height - 2 * my) / h);
  const width = w * k;
  const height = h * k;
  const { anchor } = pos;
  const col = anchor.endsWith('left') ? 0 : anchor.endsWith('right') ? 2 : 1;
  const row = anchor.startsWith('top') ? 0 : anchor.startsWith('bottom') ? 2 : 1;
  return {
    x: col === 0 ? mx : col === 2 ? v.width - mx - width : (v.width - width) / 2,
    y: row === 0 ? my : row === 2 ? v.height - my - height : (v.height - height) / 2,
    width,
    height,
  };
}

/** The /Rect (user space) of a stamp `w` × `h` points placed by `pos` on the page. */
export const placedRect = (p: PageView, w: number, h: number, pos: Position): Box =>
  spotRect(p, placedSpot(p, w, h, pos));

export type PageSubset = 'all' | 'odd' | 'even';

/** The pages to stamp: every page or the ones typed, then odd or even page numbers only. */
export function pagesToStamp(
  pageCount: number,
  range: readonly number[] | null,
  subset: PageSubset,
): number[] {
  const all = range ?? Array.from({ length: pageCount }, (_, i) => i);
  const seen = new Set<number>();
  const out: number[] = [];
  for (const i of all) {
    if (!Number.isInteger(i) || i < 0 || i >= pageCount || seen.has(i)) continue;
    if (subset === 'odd' && i % 2 === 1) continue;
    if (subset === 'even' && i % 2 === 0) continue;
    seen.add(i);
    out.push(i);
  }
  return out.sort((a, b) => a - b);
}
