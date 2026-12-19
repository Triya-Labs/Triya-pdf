// Where a stamp goes on a page (M16-13, D-98; spike S38's geometry): boxes in
// EmbedPDF's page space (the unturned page, top-left origin). A stamp is
// upright as the page is read, so on a page turned a quarter (/Rotate 90 or
// 270) its box lies across. Pure.
import type { Rect } from '@embedpdf/models';

export interface Size {
  width: number;
  height: number;
}

interface Pos {
  x: number;
  y: number;
}

/** The stamp's box on the unturned page: `w` × `h` as read, across on a page turned a quarter. */
export const onPage = (s: Size, rotation: number): Size =>
  rotation % 2 ? { width: s.height, height: s.width } : s;

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi);

/** A box of `size` centred on `at`, kept on the page. */
export function boxAt(at: Pos, size: Size, page: Size): Rect {
  const x = clamp(at.x - size.width / 2, 0, Math.max(0, page.width - size.width));
  const y = clamp(at.y - size.height / 2, 0, Math.max(0, page.height - size.height));
  return { origin: { x, y }, size };
}

/** A drag from `a` to `b` as a box of `aspect` (width / height), from `a` towards `b`. */
export function dragBox(a: Pos, b: Pos, aspect: number, page: Size): Rect {
  const dx = Math.abs(b.x - a.x);
  const dy = Math.abs(b.y - a.y);
  const width = Math.max(dx, dy * aspect);
  const height = width / aspect;
  const x = b.x < a.x ? a.x - width : a.x;
  const y = b.y < a.y ? a.y - height : a.y;
  const w = Math.min(width, page.width);
  const h = Math.min(height, page.height);
  return {
    origin: {
      x: clamp(x, 0, Math.max(0, page.width - w)),
      y: clamp(y, 0, Math.max(0, page.height - h)),
    },
    size: { width: w, height: h },
  };
}

/**
 * A stamp's new box when its words change (Q23): the same scale as now and
 * the corner the reader sees top left kept, on a page turned by `rotation`.
 */
export function redrawnBox(now: Rect, before: Size, after: Size, rotation: number): Rect {
  const shown = onPage(now.size, rotation);
  const k = before.width > 0 ? shown.width / before.width : 1;
  const next = onPage({ width: after.width * k, height: after.height * k }, rotation);
  const x0 = now.origin.x;
  const y0 = now.origin.y;
  const x1 = x0 + now.size.width;
  const y1 = y0 + now.size.height;
  switch (rotation) {
    case 1:
      return { origin: { x: x0, y: y1 - next.height }, size: next };
    case 2:
      return { origin: { x: x1 - next.width, y: y1 - next.height }, size: next };
    case 3:
      return { origin: { x: x1 - next.width, y: y0 }, size: next };
    default:
      return { origin: { x: x0, y: y0 }, size: next };
  }
}
