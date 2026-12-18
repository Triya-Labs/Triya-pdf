// Spike S38 (M16-03, D-98): where a stamp goes on a page as the reader sees
// it, pure (M16-15's Place on Pages builds on this, test-first). A page's
// /Rotate turns it clockwise for display and its crop box is what shows; an
// anchor (corner, edge, centre) and margins are in that displayed view, the
// stamp upright to the reader. The result is the /Rect in user space and the
// appearance's /Matrix that turns the drawing back by the page's rotation.

export type Box = [number, number, number, number];
export type Anchor =
  | 'top-left'
  | 'top'
  | 'top-right'
  | 'left'
  | 'centre'
  | 'right'
  | 'bottom-left'
  | 'bottom'
  | 'bottom-right';

export interface PageView {
  /** The crop box (the media box when there is none), user space. */
  crop: Box;
  /** /Rotate: 0, 90, 180 or 270 (clockwise). */
  rotate: number;
}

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

/**
 * The /Rect (user space) of a stamp `w` × `h` points as the reader sees it, at
 * `anchor` with margins `mx`, `my` from the displayed page's edges.
 */
export function anchoredRect(
  p: PageView,
  w: number,
  h: number,
  anchor: Anchor,
  mx: number,
  my: number,
): Box {
  const v = viewSize(p);
  const col = anchor.endsWith('left') ? 0 : anchor.endsWith('right') ? 2 : 1;
  const row = anchor.startsWith('top') ? 0 : anchor.startsWith('bottom') ? 2 : 1;
  const sx = col === 0 ? mx : col === 2 ? v.width - mx - w : (v.width - w) / 2;
  const sy = row === 0 ? my : row === 2 ? v.height - my - h : (v.height - h) / 2;
  const a = toUser(p, sx, sy);
  const b = toUser(p, sx + w, sy + h);
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
}

/** Millimetres to points. */
export const mm = (v: number): number => (v * 72) / 25.4;
