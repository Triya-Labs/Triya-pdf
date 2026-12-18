// Arrange (M16-05, D-94, owner Q26; S38 §5): the new /Annots order, and the moves that make it.
import { describe, expect, it } from 'vitest';
import { arrangePlan, movesFor, type OrderEntry } from '../../src/model/arrange';

// A page as drawn bottom to top: a note and its pop-up, a square, a link, an ink line, a text box.
const PAGE: OrderEntry[] = [
  { key: 'note', step: true },
  { key: '#12', step: false, parent: 'note' },
  { key: 'square', step: true },
  { key: 'link', step: false },
  { key: 'ink', step: true },
  { key: 'text', step: true },
];

/** The order after `moves`, as EPDFPage_MoveAnnots makes it. */
function play(start: readonly string[], moves: { keys: string[]; to: number }[]): string[] {
  let live = [...start];
  for (const m of moves) {
    const rest = live.filter((k) => !m.keys.includes(k));
    live = [...rest.slice(0, m.to), ...m.keys, ...rest.slice(m.to)];
  }
  return live;
}

const keys = PAGE.map((e) => e.key);

function arrange(picked: string[], how: Parameters<typeof arrangePlan>[2]): string[] | null {
  const plan = arrangePlan(PAGE, new Set(picked), how);
  if (!plan) return null;
  // The moves make exactly the planned order.
  expect(play(keys, movesFor(keys, plan.order, plan.units))).toEqual(plan.order);
  return plan.order;
}

describe('arrange', () => {
  it('brings markups to the front and sends them to the back with their pop-ups, in their order', () => {
    expect(arrange(['note', 'ink'], 'front')).toEqual([
      'square',
      'link',
      'text',
      'note',
      '#12',
      'ink',
    ]);
    expect(arrange(['text', 'square'], 'back')).toEqual([
      'square',
      'text',
      'note',
      '#12',
      'link',
      'ink',
    ]);
  });

  it('steps one markup forward or backward; pop-ups and links are not steps', () => {
    // Forward from the note: past the square (its pop-up comes along).
    expect(arrange(['note'], 'forward')).toEqual(['square', 'note', '#12', 'link', 'ink', 'text']);
    // Backward from the ink: past the link to before the square.
    expect(arrange(['ink'], 'backward')).toEqual(['note', '#12', 'ink', 'square', 'link', 'text']);
    // Forward from the square: past the ink, after its own pop-ups (none), the link stays.
    expect(arrange(['square'], 'forward')).toEqual([
      'note',
      '#12',
      'link',
      'ink',
      'square',
      'text',
    ]);
  });

  it('changes nothing when the markups are already there, and keeps picked ones in order', () => {
    expect(arrange(['text'], 'front')).toBeNull();
    expect(arrange(['note'], 'backward')).toBeNull();
    // The top one can't go further, and the one below it never jumps past it.
    expect(arrange(['ink', 'text'], 'forward')).toBeNull();
    expect(arrange(['square', 'ink'], 'forward')).toEqual([
      'note',
      '#12',
      'link',
      'text',
      'square',
      'ink',
    ]);
  });
});
