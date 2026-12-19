// Place on Pages geometry (M16-15, D-98): anchors, margins and the same spot
// on pages that are turned and cropped.
import { describe, expect, it } from 'vitest';
import {
  pagesToStamp,
  placedRect,
  placedSpot,
  spotOf,
  spotRect,
  uprightMatrix,
  viewSize,
  type PageView,
} from '../../src/model/stamps/pagesPlace';

const A4: PageView = { crop: [0, 0, 595, 842], rotate: 0 };
const anchor = (a: Parameters<typeof placedSpot>[3] & { anchor: string }) => a;

describe('anchors', () => {
  it('puts a stamp in the bottom right corner inside the margins', () => {
    const r = placedRect(
      A4,
      120,
      40,
      anchor({ anchor: 'bottom-right', marginX: 20, marginY: 30, scale: 1 }),
    );
    expect(r).toEqual([595 - 20 - 120, 30, 595 - 20, 70]);
  });

  it('centres on an edge and in the middle', () => {
    expect(placedRect(A4, 100, 50, { anchor: 'top', marginX: 10, marginY: 10, scale: 1 })).toEqual([
      247.5, 782, 347.5, 832,
    ]);
    expect(
      placedRect(A4, 100, 50, { anchor: 'centre', marginX: 10, marginY: 10, scale: 1 }),
    ).toEqual([247.5, 396, 347.5, 446]);
  });

  it('follows the crop box', () => {
    const cropped: PageView = { crop: [50, 100, 450, 700], rotate: 0 };
    expect(
      placedRect(cropped, 100, 40, { anchor: 'top-left', marginX: 10, marginY: 10, scale: 1 }),
    ).toEqual([60, 650, 160, 690]);
  });

  it('lands in the corner the reader sees on a page turned a quarter', () => {
    // A portrait sheet shown as landscape (/Rotate 90): the reader's bottom right
    // is the unturned page's top right.
    const turned: PageView = { crop: [0, 0, 595, 842], rotate: 90 };
    expect(viewSize(turned)).toEqual({ width: 842, height: 595 });
    const r = placedRect(turned, 120, 40, {
      anchor: 'bottom-right',
      marginX: 20,
      marginY: 30,
      scale: 1,
    });
    // Across on the unturned page: 40 wide, 120 high.
    expect(r).toEqual([595 - 30 - 40, 842 - 20 - 120, 595 - 30, 842 - 20]);
    expect(uprightMatrix(90)).toEqual([0, 1, -1, 0, 0, 0]);
  });

  it('handles a half turn and a three-quarter turn on a cropped page', () => {
    const crop: [number, number, number, number] = [10, 20, 410, 620];
    const half = placedRect({ crop, rotate: 180 }, 100, 40, {
      anchor: 'top-left',
      marginX: 5,
      marginY: 7,
      scale: 1,
    });
    expect(half).toEqual([410 - 5 - 100, 20 + 7, 410 - 5, 20 + 7 + 40]);
    const three = placedRect({ crop, rotate: 270 }, 100, 40, {
      anchor: 'top-left',
      marginX: 5,
      marginY: 7,
      scale: 1,
    });
    expect(three).toEqual([410 - 7 - 40, 620 - 5 - 100, 410 - 7, 620 - 5]);
  });

  it('scales the stamp, and shrinks one that does not fit', () => {
    const big = placedSpot(A4, 120, 40, { anchor: 'centre', marginX: 0, marginY: 0, scale: 2 });
    expect([big.width, big.height]).toEqual([240, 80]);
    const small: PageView = { crop: [0, 0, 100, 100], rotate: 0 };
    const fit = placedSpot(small, 240, 80, {
      anchor: 'centre',
      marginX: 10,
      marginY: 10,
      scale: 1,
    });
    expect(fit.width).toBeCloseTo(80);
    expect(fit.height).toBeCloseTo(80 / 3);
  });
});

describe('the same spot', () => {
  it('reads a stamp box as the reader sees it and puts it back', () => {
    for (const rotate of [0, 90, 180, 270]) {
      const p: PageView = { crop: [10, 20, 410, 620], rotate };
      const rect: [number, number, number, number] = [60, 80, 180, 120];
      expect(spotRect(p, spotOf(p, rect))).toEqual(rect);
    }
  });

  it('keeps the offset from the top left on a turned page', () => {
    const spot = spotOf(A4, [400, 700, 520, 740]);
    expect(spot).toEqual({ x: 400, y: 102, width: 120, height: 40 });
    const turned: PageView = { crop: [0, 0, 842, 595], rotate: 90 };
    // Displayed 595 × 842, like the A4 page: the same place for the reader.
    expect(placedRect(turned, 0, 0, { spot })).toEqual([102, 400, 142, 520]);
  });

  it('moves a spot back onto a smaller page', () => {
    const small: PageView = { crop: [0, 0, 300, 300], rotate: 0 };
    const s = placedSpot(small, 0, 0, { spot: { x: 400, y: 102, width: 120, height: 40 } });
    expect(s).toEqual({ x: 180, y: 102, width: 120, height: 40 });
  });
});

describe('pages', () => {
  it('takes every page, a range, and odd or even page numbers', () => {
    expect(pagesToStamp(5, null, 'all')).toEqual([0, 1, 2, 3, 4]);
    expect(pagesToStamp(5, null, 'odd')).toEqual([0, 2, 4]);
    expect(pagesToStamp(5, null, 'even')).toEqual([1, 3]);
    expect(pagesToStamp(10, [7, 2, 3, 2, 12], 'all')).toEqual([2, 3, 7]);
    expect(pagesToStamp(10, [1, 2, 3, 4], 'even')).toEqual([1, 3]);
  });
});
