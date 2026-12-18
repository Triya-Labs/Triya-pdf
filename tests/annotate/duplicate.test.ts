// Duplicate (M16-05, D-94, owner Q2): where the copy lands and what a field copy is called.
import { describe, expect, it } from 'vitest';
import {
  copyFieldName,
  displayedStep,
  duplicateOffset,
} from '../../src/features/annotate/duplicateModel';
import { toPagePoint } from '../../src/features/view/pagePoint';

const LETTER = { width: 612, height: 792 };

describe('duplicate offset', () => {
  it('lands 10 pt right and 10 pt down on an upright page', () => {
    expect(duplicateOffset({ x: 100, y: 100, width: 80, height: 20 }, LETTER, 0)).toEqual({
      dx: 10,
      dy: 10,
    });
  });

  it('goes the other way on an axis where the copy would leave the page', () => {
    // At the right edge: left instead, still down.
    expect(duplicateOffset({ x: 540, y: 100, width: 70, height: 20 }, LETTER, 0)).toEqual({
      dx: -10,
      dy: 10,
    });
    // In the bottom-right corner: left and up.
    expect(duplicateOffset({ x: 540, y: 770, width: 70, height: 20 }, LETTER, 0)).toEqual({
      dx: -10,
      dy: -10,
    });
  });

  it('is right and down as the page is displayed when it is turned', () => {
    // A page point moved by the step shows 10 px right and 10 px down at scale 1.
    const size = { width: 400, height: 300 };
    for (const turns of [0, 1, 2, 3]) {
      const { dx, dy } = displayedStep(turns);
      const at = { x: 200, y: 150 };
      const shown = (p: { x: number; y: number }) => {
        // Search the offset that toPagePoint maps to p (it is the inverse of drawing).
        const w = turns % 2 ? size.height : size.width;
        const h = turns % 2 ? size.width : size.height;
        for (let u = 0; u <= w; u++)
          for (let v = 0; v <= h; v++) {
            const q = toPagePoint({ x: u, y: v }, size, turns, 1);
            if (q.x === p.x && q.y === p.y) return { u, v };
          }
        return null;
      };
      const a = shown(at);
      const b = shown({ x: at.x + dx, y: at.y + dy });
      expect(a && b && { right: b.u - a.u, down: b.v - a.v }).toEqual({ right: 10, down: 10 });
    }
  });
});

describe('field copy name', () => {
  it('takes the next free number of the name', () => {
    expect(copyFieldName('Text3', new Set(['Text1', 'Text2', 'Text3']))).toBe('Text4');
    expect(copyFieldName('Check Box1', new Set(['Check Box1']))).toBe('Check Box2');
    expect(copyFieldName('Name', new Set(['Name']))).toBe('Name1');
  });

  it('never makes a name with periods (a hierarchy) or an empty one', () => {
    expect(copyFieldName('order.total2', new Set(['order.total2']))).toBe('ordertotal1');
    expect(copyFieldName('12', new Set(['12']))).toBe('Field1');
  });
});
