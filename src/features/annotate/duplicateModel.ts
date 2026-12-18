// Duplicate (M16-05, D-94, owner Q2): the copy lands 10 pt right and 10 pt
// down as the page is displayed, the other way on an axis where that would
// leave the page; a form field's copy takes the next free name of its kind.
// Pure.
import { namePrefix, nextName } from '../forms/fieldModel';

/** How far right and down (points, as displayed) a duplicate lands from its original. */
export const DUPLICATE_STEP = 10;

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

/**
 * "Right and down as displayed" in page points (top-left origin, unturned) on
 * a page shown `turns` quarter turns clockwise (its own /Rotate plus the
 * view's): the inverse of how a page point is drawn (view/pagePoint.ts).
 */
export function displayedStep(turns: number, step = DUPLICATE_STEP): { dx: number; dy: number } {
  switch (((turns % 4) + 4) % 4) {
    case 1:
      return { dx: step, dy: -step };
    case 2:
      return { dx: -step, dy: -step };
    case 3:
      return { dx: -step, dy: step };
    default:
      return { dx: step, dy: step };
  }
}

/**
 * The move from the originals (their bounds on one page) to their copies:
 * `displayedStep`, reversed on an axis where the copies would leave the page.
 */
export function duplicateOffset(
  bounds: Box,
  page: Size,
  turns: number,
  step = DUPLICATE_STEP,
): { dx: number; dy: number } {
  const d = displayedStep(turns, step);
  const leaves = (at: number, len: number, by: number, room: number): boolean =>
    at + by < 0 || at + len + by > room;
  return {
    dx: leaves(bounds.x, bounds.width, d.dx, page.width) ? -d.dx : d.dx,
    dy: leaves(bounds.y, bounds.height, d.dy, page.height) ? -d.dy : d.dy,
  };
}

/**
 * A form field copy's name: the original's name without its number, then
 * the first free number ("Text3" → "Text4" when 1 to 3 are taken; "Name" →
 * "Name1"), as a new field of the Form tab is named.
 */
export function copyFieldName(name: string, taken: ReadonlySet<string>): string {
  return nextName(namePrefix(name.replace(/\d+$/, '')), taken);
}
