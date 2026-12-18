// Fit Box by Text Content (M16-05, D-94): the width that keeps the wrap, and
// where the box goes (top-left fixed, turned boxes along their own axes,
// callouts keep tip and knee).
import { describe, expect, it } from 'vitest';
import { calculateRotatedRectAABB, rotatePointAround, type Rect } from '@embedpdf/models';
import {
  fitPatch,
  fitWidth,
  innerWidthOf,
  type CalloutHelpers,
  type FitTarget,
} from '../../src/model/textBoxFit';

/** A monospaced greedy wrap: 6 pt a character, a line fits if its text with its trailing space does. */
const courier =
  (text: string, countSpace: boolean) =>
  (width: number): string[] => {
    const out: string[] = [];
    let line = '';
    for (const word of text.split(' ')) {
      const next = line ? `${line} ${word}` : word;
      const w = (next.length + (countSpace ? 1 : 0)) * 6;
      if (line && w > width) {
        out.push(line);
        line = word;
      } else line = next;
    }
    out.push(line);
    return out;
  };

const TEXT = 'Hello world this is a longer test of wrapping text in a box';

const linesOf = (wrap: (w: number) => string[], at: number) =>
  wrap(at).map((t) => ({ text: t, width: t.length * 6 }));

describe('fitWidth', () => {
  it('takes the longest line when the layout lets a trailing space hang', () => {
    const wrap = courier(TEXT, false);
    const lines = linesOf(wrap, 148);
    const w = fitWidth(lines, wrap, 6);
    expect(w).toBe(Math.max(...lines.map((l) => l.width)) + 0.5);
  });

  it('adds the space a line wrapped at when the layout counts it (PDFium)', () => {
    const wrap = courier(TEXT, true);
    const lines = linesOf(wrap, 148);
    const w = fitWidth(lines, wrap, 6);
    expect(w).not.toBeNull();
    expect(wrap(w ?? 0)).toEqual(lines.map((l) => l.text));
    expect(w).toBeLessThan(148);
  });

  it('keeps the width when no narrower one keeps the wrap', () => {
    const lines = [{ text: 'a', width: 6 }];
    expect(fitWidth(lines, () => ['a', 'b'], 6)).toBeNull();
    expect(fitWidth([], () => [], 6)).toBeNull();
  });
});

const helpers: CalloutHelpers = {
  connectionPoint: (knee, box) => ({ x: box.origin.x, y: knee.y }),
  overallRect: (box, line) => {
    const xs = [box.origin.x, box.origin.x + box.size.width, ...line.map((p) => p.x)];
    const ys = [box.origin.y, box.origin.y + box.size.height, ...line.map((p) => p.y)];
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { origin: { x, y }, size: { width: Math.max(...xs) - x, height: Math.max(...ys) - y } };
  },
  rd: (rect, box) => ({
    left: box.origin.x - rect.origin.x,
    top: box.origin.y - rect.origin.y,
    right: rect.origin.x + rect.size.width - box.origin.x - box.size.width,
    bottom: rect.origin.y + rect.size.height - box.origin.y - box.size.height,
  }),
};

const rect = (x: number, y: number, width: number, height: number): Rect => ({
  origin: { x, y },
  size: { width, height },
});

describe('fitPatch', () => {
  it('sizes a text box to its text plus border, top-left fixed', () => {
    const box: FitTarget = {
      rect: rect(100, 100, 150, 80),
      strokeColor: '#ff0000',
      strokeWidth: 1,
    };
    expect(innerWidthOf(box)).toBe(148);
    expect(fitPatch(box, { width: 138.5, height: 31.5 }, helpers)).toEqual({
      rect: rect(100, 100, 140.5, 33.5),
    });
  });

  it('gives a typewriter no padding, and changes nothing when it fits already', () => {
    const tw: FitTarget = {
      rect: rect(50, 60, 80, 12),
      intent: 'FreeTextTypeWriter',
      strokeColor: '#000000',
      strokeWidth: 1,
    };
    expect(innerWidthOf(tw)).toBe(80);
    expect(fitPatch(tw, { width: 80, height: 12 }, helpers)).toBeNull();
  });

  it('keeps a turned box’s top-left corner where it is on the page', () => {
    const u = rect(100, 100, 150, 80);
    const turned: FitTarget = {
      rect: calculateRotatedRectAABB(u, 30),
      unrotatedRect: u,
      rotation: 30,
      strokeColor: '#ff0000',
      strokeWidth: 1,
    };
    const p = fitPatch(turned, { width: 98, height: 40 }, helpers);
    const nu = p?.unrotatedRect;
    expect(nu?.size).toEqual({ width: 100, height: 42 });
    const corner = (r: Rect) =>
      rotatePointAround(
        r.origin,
        { x: r.origin.x + r.size.width / 2, y: r.origin.y + r.size.height / 2 },
        30,
      );
    const before = corner(u);
    const after = corner(nu ?? u);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
    expect(p?.rect).toEqual(calculateRotatedRectAABB(nu ?? u, 30));
  });

  it('keeps a callout’s tip and knee and meets the new text box', () => {
    const callout: FitTarget = {
      rect: rect(50, 50, 200, 130),
      rectangleDifferences: { left: 50, top: 50, right: 0, bottom: 0 },
      calloutLine: [
        { x: 60, y: 60 },
        { x: 80, y: 80 },
        { x: 100, y: 120 },
      ],
      intent: 'FreeTextCallout',
      strokeColor: '#ff0000',
      strokeWidth: 1,
    };
    // The text box is 150 × 80 at (100, 100); text inset by border 1 + 2.
    expect(innerWidthOf(callout)).toBe(144);
    const p = fitPatch(callout, { width: 60, height: 24 }, helpers);
    expect(p?.calloutLine?.slice(0, 2)).toEqual([
      { x: 60, y: 60 },
      { x: 80, y: 80 },
    ]);
    expect(p?.calloutLine?.[2]).toEqual({ x: 100, y: 80 });
    // The text box (rect less RD): top-left at (100, 100), 66 × 30.
    const rd = p?.rectangleDifferences;
    const r = p?.rect;
    expect(r && rd ? r.origin.x + rd.left : NaN).toBe(100);
    expect(r && rd ? r.origin.y + rd.top : NaN).toBe(100);
    expect(r && rd ? r.size.width - rd.left - rd.right : NaN).toBe(66);
    expect(r && rd ? r.size.height - rd.top - rd.bottom : NaN).toBe(30);
  });
});
