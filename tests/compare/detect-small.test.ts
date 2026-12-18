// M16-07 (D-99, S40): small changes and Group nearby, pure pieces. The
// second look (twice the resolution, where the first look saw one-sided ink)
// lists a mark the first look's tolerance hid, keeps the first look's entries
// and keys, and is not drawn where nothing differs. Group nearby collates
// changes closer than its text heights into one entry naming its parts; the
// minimum size applies after; a collated entry is ticked by its parts.
import { describe, expect, it } from 'vitest';
import { DiffDetector } from '../../src/model/compare/detect/detector';
import {
  settledCells,
  sheetDiff,
  type DiffSettings,
  type SheetMaterial,
} from '../../src/model/compare/detect/entries';
import { FineLook, fineCandidates, fineWindows } from '../../src/model/compare/detect/fine';
import type { TextChange } from '../../src/model/compare/detect/textDiff';
import {
  DEFAULT_DIFF,
  checkedIds,
  sheetState,
  shownEntries,
  toggleChecked,
  type DiffView,
} from '../../src/features/compare/diff/diffState';
import type { Sheet } from '../../src/features/compare/overlay/overlayState';
import { rasterSize, type RasterBand } from '../../src/model/compare/material';

/** A rectangle of ink on the sheet: x0, y0, x1, y1 in pt. */
type Rect = [number, number, number, number];

const SHEET = { width: 120, height: 80 };

/** Ink (255) where a pixel's centre falls in a rectangle, at `dpi`. */
function rasterOf(rects: readonly Rect[], dpi: number): RasterBand {
  const { width, height } = rasterSize(SHEET.width, SHEET.height, dpi);
  const data = new Uint8Array(width * height);
  const k = 72 / dpi;
  for (const [x0, y0, x1, y1] of rects)
    for (let y = Math.floor(y0 / k); y <= Math.ceil(y1 / k); y++)
      for (let x = Math.floor(x0 / k); x <= Math.ceil(x1 / k); x++) {
        const cx = (x + 0.5) * k;
        const cy = (y + 0.5) * k;
        if (x < width && y < height && cx >= x0 && cx < x1 && cy >= y0 && cy < y1)
          data[y * width + x] = 255;
      }
  return { width, height, top: 0, rows: height, data };
}

/** The rows and columns of a whole raster inside a window. */
function cut(r: RasterBand, left: number, top: number, cols: number, rows: number): RasterBand {
  const data = new Uint8Array(cols * rows);
  for (let y = 0; y < rows; y++)
    data.set(
      r.data.subarray((top + y) * r.width + left, (top + y) * r.width + left + cols),
      y * cols,
    );
  return { width: cols, height: r.height, top, rows, data };
}

/**
 * Both looks, as the Compare worker runs them: the first at 150 dpi, then the
 * windows it plans drawn at 300 dpi. `exact`: A drawn with no transform.
 */
function looked(a: readonly Rect[], b: readonly Rect[], exact = true) {
  const ca = rasterOf(a, 150);
  const cb = rasterOf(b, 150);
  const det = new DiffDetector(ca.width, ca.height, 150, 96);
  det.add(ca, cb);
  const cells = det.cells();
  const fine = rasterSize(SHEET.width, SHEET.height, 300);
  const windows = fineWindows(cells, fineCandidates(cells, exact, settledCells(cells)), fine);
  const look = new FineLook({ dpi: 300, ...fine, windows }, cells, 96);
  const fa = rasterOf(a, 300);
  const fb = rasterOf(b, 300);
  windows.forEach((w, i) => {
    look.add(i, cut(fa, w.left, w.top, w.cols, w.rows), cut(fb, w.left, w.top, w.cols, w.rows));
  });
  delete cells.touched;
  const m: SheetMaterial = { cells, texts: [], scan: false, ...SHEET };
  const f = look.result();
  return { windows, first: m, both: f.index.length ? { ...m, fine: f } : m };
}

const at = (s: Partial<DiffSettings> = {}): DiffSettings => ({
  sensitivity: 'normal',
  minSize: 0,
  zones: [],
  group: 'none',
  ...s,
});

// A digit's stem (0.5 pt wide, 6 pt tall) and, in B, a second stroke 0.5 pt
// beside it (as 1 becomes 11, or 3 becomes 8): 2 px away at 150 dpi, inside
// Normal's tolerance; 3 px at 300 dpi, outside it.
const STEM: Rect = [40, 30, 40.5, 36];
const BESIDE: Rect = [41, 30, 41.5, 36];

describe('the second look (S40)', () => {
  it('lists a stroke added beside another, which the first look missed at Normal', () => {
    const { first, both } = looked([STEM], [STEM, BESIDE]);
    expect(sheetDiff(first, at()).entries).toEqual([]);
    const d = sheetDiff(both, at());
    expect(d.entries).toHaveLength(1);
    expect(d.entries[0]).toMatchObject({ kind: 'added', type: 'geometry' });
    const box = d.entries[0]?.box ?? [0, 0, 0, 0];
    expect(box[0]).toBeLessThanOrEqual(BESIDE[0]);
    expect(box[2]).toBeGreaterThanOrEqual(BESIDE[2]);
    // High finds it too; Low keeps the first look only.
    expect(sheetDiff(both, at({ sensitivity: 'high' })).entries.length).toBeGreaterThan(0);
    expect(sheetDiff(both, at({ sensitivity: 'low' })).entries).toEqual([]);
  });

  it('keeps the first look’s entries and keys; a change at their edge is not listed twice', () => {
    // A box removed far away (a first-look entry), and the stroke beside the stem.
    const gone: Rect = [90, 50, 110, 70];
    const { first, both } = looked([STEM, gone], [STEM, BESIDE]);
    const before = sheetDiff(first, at()).entries;
    const after = sheetDiff(both, at()).entries;
    expect(before).toHaveLength(1);
    expect(after).toHaveLength(2);
    expect(after).toContainEqual(before[0]);
    // The box's edge, drawn again, adds nothing of its own.
    expect(after.filter((e) => e.box[0] >= 80)).toHaveLength(1);
  });

  it('draws nothing again where nothing differs, or where the first look already lists', () => {
    expect(looked([STEM], [STEM]).windows).toEqual([]);
    const big: Rect = [10, 10, 60, 60];
    expect(looked([], [big]).windows).toEqual([]);
    // Through an alignment every edge may be a pixel off: only cells with ink 2 px or
    // more from the other side's are drawn again.
    const nudged: Rect = [40.48, 30, 40.98, 36];
    expect(looked([STEM], [nudged], true).windows).toHaveLength(1);
    expect(looked([STEM], [nudged], false).windows).toEqual([]);
    expect(looked([STEM], [STEM, BESIDE], false).windows).toHaveLength(1);
  });

  it('is cut to windows of the cells that differ, a cell around them', () => {
    const far: Rect = [100, 60, 100.5, 66];
    const farBeside: Rect = [101, 60, 101.5, 66];
    const { windows } = looked([STEM, far], [STEM, BESIDE, far, farBeside]);
    expect(windows).toHaveLength(2);
    // 3 pt cells: 12 px at 300 dpi; each window is a few cells, never the sheet.
    for (const w of windows) {
      expect(w.left % 12).toBe(0);
      expect(w.cols * w.rows).toBeLessThan(0.1 * 500 * 334);
    }
  });
});

/** A word changed (the text layer): 6 pt high. */
const word = (text: string, kind: TextChange['kind'], x: number, y: number): TextChange => ({
  text,
  kind,
  box: [x, y, x + 12, y + 6],
  cx: x + 6,
  cy: y + 3,
  size: 6,
});

describe('Group nearby (Q25)', () => {
  // Two values changed on two lines 8 pt apart: more than one text height (6 pt), less than two.
  const texts = [
    word('12', 'removed', 20, 20),
    word('13', 'added', 20, 20),
    word('4.5', 'removed', 20, 34),
    word('45', 'added', 20, 34),
  ];
  const m = (): SheetMaterial => {
    const { first } = looked([], []);
    return { ...first, texts };
  };

  it('collates changes closer than its text heights into one entry naming its parts', () => {
    const none = sheetDiff(m(), at()).entries;
    expect(none.map((e) => `${e.old} → ${e.new}`)).toEqual(['12 → 13', '4.5 → 45']);
    expect(sheetDiff(m(), at({ group: 'tight' })).entries).toHaveLength(2);
    expect(sheetDiff(m(), at({ group: 'normal' })).entries).toHaveLength(2);
    const [wide, ...rest] = sheetDiff(m(), at({ group: 'wide' })).entries;
    expect(rest).toEqual([]);
    expect(wide).toMatchObject({
      kind: 'changed',
      type: 'text',
      old: '12 4.5',
      new: '13 45',
      box: [20, 20, 32, 40],
      parts: none.map((e) => e.key),
      key: `${none[0]?.key ?? ''}+2`,
    });
  });

  it('applies the minimum size to what it collated', () => {
    // 15 pt: each change alone (12 × 6 pt) is smaller, the two together (12 × 20 pt) are not.
    expect(sheetDiff(m(), at({ minSize: 15 })).entries).toEqual([]);
    expect(sheetDiff(m(), at({ minSize: 15, group: 'wide' })).entries).toHaveLength(1);
  });
});

describe('ticks of a collated entry', () => {
  const entry = (key: string, parts?: string[]) => ({
    key,
    kind: 'changed' as const,
    type: 'geometry' as const,
    box: [0, 0, 1, 1] as [number, number, number, number],
    removed: 1,
    added: 1,
    old: '',
    new: '',
    ...(parts ? { parts } : {}),
  });
  const sheets: Sheet[] = [
    { a: { docId: 'a', page: 0, file: 0 }, b: { docId: 'b', page: 0, file: 0 }, pair: 0 },
  ];
  const v: DiffView = {
    ...DEFAULT_DIFF,
    results: {
      0: { entries: [entry('1:1+2', ['1:1', '2:2']), entry('9:9')], percent: 1, scan: false },
    },
  };

  it('ticks its parts, and is ticked only when every part is', () => {
    const ticked = toggleChecked(v, '0|1:1+2');
    expect(ticked.checked).toEqual(['0|1:1', '0|2:2']);
    expect(checkedIds(ticked).has('0|1:1+2')).toBe(true);
    // One part ticked (as a file saved ungrouped may have it): not checked yet.
    const part = { ...v, checked: ['0|2:2'] };
    expect(checkedIds(part).has('0|1:1+2')).toBe(false);
    expect(toggleChecked(part, '0|1:1+2').checked).toEqual(['0|2:2', '0|1:1']);
    expect(toggleChecked(ticked, '0|1:1+2').checked).toEqual([]);
  });

  it('hides it with Hide checked and marks the sheet done once every entry is', () => {
    const ticked = toggleChecked(v, '0|1:1+2');
    const hide = { ...ticked, filter: { ...ticked.filter, hideChecked: true } };
    expect(shownEntries(hide, sheets, 0).map((e) => e.id)).toEqual(['0|9:9']);
    const sheet = sheets[0];
    if (!sheet) throw new Error('no sheet');
    expect(sheetState(ticked, sheet)).toMatchObject({ status: 'changed' });
    expect(sheetState(toggleChecked(ticked, '0|9:9'), sheet)).toMatchObject({ status: 'done' });
  });
});
