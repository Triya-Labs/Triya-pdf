// The print sheet layout (D-97; spike S39, M16-04), written test-first. Which page
// lands where on which sheet is pure code (src/model/print/layout.ts, moved
// there by M16-08). Every case is a realistic print: an A3 drawing on A4,
// a contract four to a sheet, an A0 plan tiled on A4, turned and cropped pages.
/* eslint-disable @typescript-eslint/non-nullable-type-assertion-style -- test sheets known to exist */
import { describe, expect, it } from 'vitest';
import {
  PAPERS,
  applyAffine,
  displayFromUser,
  layoutSheets,
  mm,
  overviewSheet,
  selectPages,
  tileMapOf,
  type LayoutOptions,
  type Rect,
  type Sheet,
  type SourcePage,
} from '../../src/model/print/layout';

const A4 = PAPERS.A4;
const A3L: SourcePage = { pageIndex: 0, width: 1190.55, height: 841.89 };
const A4P = (i: number): SourcePage => ({ pageIndex: i, ...PAPERS.A4 });
const A0L: SourcePage = { pageIndex: 0, width: 3370.39, height: 2383.94 };
const MARGIN = mm(10);
const margins = { top: MARGIN, right: MARGIN, bottom: MARGIN, left: MARGIN };

const opts = (o: Partial<LayoutOptions>): LayoutOptions => ({
  paper: A4,
  orientation: 'auto',
  margins,
  handling: { mode: 'size', size: 'fit' },
  autoRotate: true,
  autoCentre: true,
  ...o,
});

/** Where a placement puts the displayed page's corners on the sheet. */
function box(sheet: Sheet, k = 0): Rect {
  const p = sheet.placements[k];
  if (!p) throw new Error('no placement');
  const { x, y, width, height } = p.clip;
  const pts = [
    applyAffine(p.matrix, x, y),
    applyAffine(p.matrix, x + width, y),
    applyAffine(p.matrix, x, y + height),
    applyAffine(p.matrix, x + width, y + height),
  ];
  const xs = pts.map((q) => q[0]);
  const ys = pts.map((q) => q[1]);
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  return { x: x0, y: y0, width: Math.max(...xs) - x0, height: Math.max(...ys) - y0 };
}

const close = (a: number, b: number, digits = 2) => {
  expect(a).toBeCloseTo(b, digits);
};

describe('S39 paper table and page subsets', () => {
  it('knows the ISO, ANSI and Arch sizes in points, portrait', () => {
    close(PAPERS.A4.width, 595.28);
    close(PAPERS.A4.height, 841.89);
    close(PAPERS.A0.width, 2383.94);
    expect(PAPERS.Letter).toEqual({ width: 612, height: 792 });
    expect(PAPERS.Tabloid).toEqual({ width: 792, height: 1224 });
    expect(PAPERS.AnsiD).toEqual({ width: 1584, height: 2448 });
    expect(PAPERS.ArchD).toEqual({ width: 1728, height: 2592 });
    for (const p of Object.values(PAPERS)) expect(p.width).toBeLessThanOrEqual(p.height);
  });

  it('keeps odd or even page numbers of the chosen pages, and reverses them', () => {
    const chosen = [0, 1, 2, 3, 4, 9];
    expect(selectPages(chosen, 'odd', false)).toEqual([0, 2, 4]);
    expect(selectPages(chosen, 'even', false)).toEqual([1, 3, 9]);
    expect(selectPages(chosen, 'all', true)).toEqual([9, 4, 3, 2, 1, 0]);
    expect(selectPages(chosen, 'even', true)).toEqual([9, 3, 1]);
  });
});

describe('S39 size', () => {
  it('fits an A3 drawing on landscape A4 inside the margins, centred', () => {
    const [s] = layoutSheets([A3L], opts({}));
    if (!s) throw new Error('no sheet');
    close(s.width, A4.height);
    close(s.height, A4.width);
    const b = box(s);
    const scale = (A4.width - 2 * MARGIN) / A3L.height;
    close(b.height, A3L.height * scale);
    close(b.x, (s.width - b.width) / 2);
    close(b.y, MARGIN);
    expect(s.placements[0]?.turned).toBe(false);
  });

  it('prints an A4 page on A4 at actual size without margins exactly as it is', () => {
    const zero = { top: 0, right: 0, bottom: 0, left: 0 };
    const [s] = layoutSheets(
      [A4P(0)],
      opts({ margins: zero, handling: { mode: 'size', size: 'actual' } }),
    );
    expect(s?.placements[0]?.matrix).toEqual([1, 0, 0, 1, 0, 0]);
  });

  it('shrinks only oversized pages', () => {
    const a5: SourcePage = { pageIndex: 1, width: 419.53, height: 595.28 };
    const sheets = layoutSheets([A3L, a5], opts({ handling: { mode: 'size', size: 'shrink' } }));
    expect(sheets[0]?.placements[0]?.scale).toBeLessThan(1);
    expect(sheets[1]?.placements[0]?.scale).toBe(1);
  });

  it('takes a custom percent and anchors the page top-left when not centred', () => {
    const [s] = layoutSheets(
      [A4P(0)],
      opts({ handling: { mode: 'size', size: 'custom', percent: 50 }, autoCentre: false }),
    );
    if (!s) throw new Error('no sheet');
    const b = box(s);
    close(b.width, A4.width / 2);
    close(b.x, MARGIN);
    close(b.y + b.height, s.height - MARGIN);
  });

  it('turns a landscape page on fixed portrait paper when auto-rotate is on', () => {
    const [on] = layoutSheets([A3L], opts({ orientation: 'portrait' }));
    const [off] = layoutSheets([A3L], opts({ orientation: 'portrait', autoRotate: false }));
    expect(on?.width).toBeLessThan(on?.height ?? 0);
    expect(on?.placements[0]?.turned).toBe(true);
    expect(off?.placements[0]?.turned).toBe(false);
    expect(on?.placements[0]?.scale ?? 0).toBeGreaterThan(off?.placements[0]?.scale ?? 0);
  });

  it('gives each sheet its own page size with Match page size (the print-ready copy)', () => {
    const sheets = layoutSheets(
      [A3L, A4P(1)],
      opts({ paper: 'match', handling: { mode: 'size', size: 'actual' } }),
    );
    expect(sheets.map((s) => [Math.round(s.width), Math.round(s.height)])).toEqual([
      [1191, 842],
      [595, 842],
    ]);
    expect(sheets.every((s) => s.placements[0]?.matrix.join() === '1,0,0,1,0,0')).toBe(true);
  });

  it('prints the current view or a selected area as its own part of the page', () => {
    // A 200 × 100 pt area, 50 pt from the left and 80 pt from the top of an A4 page.
    const area: SourcePage = { ...A4P(0), region: { x: 50, y: 80, width: 200, height: 100 } };
    const [s] = layoutSheets([area], opts({}));
    const p = s?.placements[0];
    close(p?.clip.x ?? 0, 50);
    close(p?.clip.y ?? 0, 841.89 - 180);
    expect([p?.clip.width, p?.clip.height]).toEqual([200, 100]);
    close(box(s as Sheet).width, A4.height - 2 * MARGIN);
  });
});

describe('S39 displayed page space', () => {
  it('maps a turned, cropped page to what the viewer shows', () => {
    // Crop box 10 20 → 410 320 (400 × 300), /Rotate 90: shown 300 wide, 400 tall.
    const m = displayFromUser([10, 20, 410, 320], 90);
    // The crop box's top-left corner is shown at the top-right.
    expect(applyAffine(m, 10, 320).map((v) => Math.round(v))).toEqual([300, 400]);
    expect(applyAffine(m, 10, 20).map((v) => Math.round(v))).toEqual([0, 400]);
    expect(applyAffine(m, 410, 20).map((v) => Math.round(v))).toEqual([0, 0]);
    expect(applyAffine(displayFromUser([0, 0, 100, 50], 180), 0, 0)).toEqual([100, 50]);
    expect(applyAffine(displayFromUser([0, 0, 100, 50], 270), 0, 0)).toEqual([50, 0]);
  });
});

describe('S39 tile', () => {
  const tile = {
    mode: 'tile',
    percent: 100,
    overlap: mm(10),
    cutMarks: true,
    labels: true,
  } as const;

  it('tiles an A0 plan at 100 % on A4 with 10 mm overlap and covers the whole page', () => {
    const sheets = layoutSheets([A0L], opts({ handling: tile }));
    const t = sheets[0]?.tile;
    expect(t && t.rows * t.cols).toBe(sheets.length);
    // Landscape A4 needs fewer sheets than portrait for this page (5 × 5, not 7 × 4).
    expect(sheets.length).toBe(25);
    expect(sheets[0]?.width).toBeGreaterThan(sheets[0]?.height ?? 0);
    // Rows top to bottom, columns left to right; labels name both.
    expect(sheets.slice(0, 2).map((s) => [s.tile?.row, s.tile?.col])).toEqual([
      [1, 1],
      [1, 2],
    ]);
    // Neighbouring tiles overlap by 10 mm, and every part of the page is on a sheet.
    const [first, second] = sheets.map((s) => s.placements[0]?.clip);
    close((first?.x ?? 0) + (first?.width ?? 0) - (second?.x ?? 0), mm(10));
    const area = new Set<string>();
    for (let x = 5; x < A0L.width; x += 50)
      for (let y = 5; y < A0L.height; y += 50)
        if (sheets.some((s) => inside(s.placements[0]?.clip, x, y)))
          area.add(`${String(x)},${String(y)}`);
    expect(area.size).toBe(Math.ceil((A0L.width - 5) / 50) * Math.ceil((A0L.height - 5) / 50));
    // A tile is printed at 100 % and its top-left corner sits at the printable area's.
    const b = box(sheets[0] as Sheet);
    close(sheets[0]?.placements[0]?.scale ?? 0, 1);
    close(b.x, MARGIN);
    close(b.y + b.height, (sheets[0]?.height ?? 0) - MARGIN);
    expect(sheets[0]?.cutMarks.length).toBeGreaterThan(0);
    expect(sheets[0]?.label).toBeDefined();
  });

  it('prints a page no larger than the paper on one sheet, shrunk into the margins', () => {
    // An A4 transmittal page in a set of A0 sheets tiled on A4.
    const sheets = layoutSheets([A4P(0)], opts({ handling: tile }));
    expect(sheets).toHaveLength(1);
    expect(sheets[0]?.tile).toBeUndefined();
    close(sheets[0]?.placements[0]?.scale ?? 0, (A4.width - 2 * MARGIN) / A4.width);
  });
});

const inside = (r: Rect | undefined, x: number, y: number): boolean =>
  !!r && x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;

describe('S39 multiple pages per sheet', () => {
  it('puts a 500-page contract four to a sheet, across then down', () => {
    const pages = Array.from({ length: 500 }, (_, i) => A4P(i));
    const sheets = layoutSheets(
      pages,
      opts({ handling: { mode: 'multiple', perSheet: 4, order: 'across', border: false } }),
    );
    expect(sheets).toHaveLength(125);
    const s = sheets[1] as Sheet;
    expect(s.placements.map((p) => p.pageIndex)).toEqual([4, 5, 6, 7]);
    const [p0, p1, p2] = [box(s, 0), box(s, 1), box(s, 2)];
    expect(p1.x).toBeGreaterThan(p0.x); // 2nd to the right of the 1st
    close(p1.y, p0.y);
    expect(p2.y).toBeLessThan(p0.y); // 3rd below the 1st
  });

  it('puts six portrait pages on a landscape sheet, down then across, last sheet part-filled', () => {
    const pages = Array.from({ length: 8 }, (_, i) => A4P(i));
    const sheets = layoutSheets(
      pages,
      opts({ handling: { mode: 'multiple', perSheet: 6, order: 'down', border: true } }),
    );
    expect(sheets).toHaveLength(2);
    const s = sheets[0] as Sheet;
    expect(s.width).toBeGreaterThan(s.height); // 3 columns × 2 rows
    const [p0, p1, p2] = [box(s, 0), box(s, 1), box(s, 2)];
    close(p1.x, p0.x);
    expect(p1.y).toBeLessThan(p0.y); // 2nd below the 1st
    expect(p2.x).toBeGreaterThan(p0.x);
    expect(s.borders).toHaveLength(6);
    expect(sheets[1]?.placements).toHaveLength(2);
  });

  it('turns a landscape drawing in a portrait cell when auto-rotate is on', () => {
    const sheets = layoutSheets(
      [A4P(0), { ...A3L, pageIndex: 1 }],
      opts({
        orientation: 'portrait',
        handling: { mode: 'multiple', perSheet: 4, order: 'across', border: false },
      }),
    );
    const s = sheets[0] as Sheet;
    expect(s.placements.map((p) => p.turned)).toEqual([false, true]);
    // Each page stays inside its cell.
    for (const [k, p] of s.placements.entries()) {
      const b = box(s, k);
      expect(b.x).toBeGreaterThanOrEqual(p.cell.x - 0.01);
      expect(b.y + b.height).toBeLessThanOrEqual(p.cell.y + p.cell.height + 0.01);
    }
  });
});

// M16-11 (D-97, plan §11): Tile and Multiple as the dialog uses them.
describe('M16-11 tile', () => {
  const A1L: SourcePage = { pageIndex: 3, width: 2383.94, height: 1683.78 };
  const A3 = PAPERS.A3;
  const zero = { top: 0, right: 0, bottom: 0, left: 0 };
  const tile = (o: Partial<{ labels: boolean; cutMarks: boolean; percent: number }> = {}) =>
    ({
      mode: 'tile',
      percent: 100,
      overlap: mm(10),
      cutMarks: true,
      labels: true,
      ...o,
    }) as const;

  it('keeps a strip at the foot for the label when there is no margin, so it never covers the drawing', () => {
    const sheets = layoutSheets([A1L], opts({ paper: A3, margins: zero, handling: tile() }));
    expect(sheets.length).toBeGreaterThan(1);
    for (const s of sheets) {
      const cell = s.placements[0]?.cell as Rect;
      const label = s.label;
      if (!label) throw new Error('no label');
      // The tile starts above the strip; the label sits in it, on the paper.
      close(cell.y, mm(5));
      expect(label.y).toBeGreaterThan(0);
      expect(label.y + label.size).toBeLessThanOrEqual(cell.y + 0.01);
      // Between the tile's trim lines: no cut mark in the bottom margin runs through it.
      const ticks = s.cutMarks.filter(([x1, y1, x2]) => x1 === x2 && y1 < cell.y);
      expect(ticks.length).toBeGreaterThan(0);
      for (const [x] of ticks) expect(x < label.x || x > label.x + label.maxWidth).toBe(true);
      const b = box(s);
      expect(b.y).toBeGreaterThanOrEqual(cell.y - 0.01);
    }
    // Without labels the tile takes the whole sheet.
    const bare = layoutSheets(
      [A1L],
      opts({ paper: A3, margins: zero, handling: tile({ labels: false }) }),
    );
    close(bare[0]?.placements[0]?.cell.y ?? -1, 0);
    expect(bare[0]?.label).toBeUndefined();
  });

  it('tiles only the part in view when that part is larger than the paper', () => {
    // 1,500 × 900 pt of an A0 plan, from 400 pt in and 300 pt down, on A4 at 100 %.
    const view: SourcePage = { ...A0L, region: { x: 400, y: 300, width: 1500, height: 900 } };
    const sheets = layoutSheets([view], opts({ handling: tile() }));
    const map = tileMapOf(sheets, 0);
    if (!map) throw new Error('no tile map');
    expect(map.tiles).toHaveLength(sheets.length);
    // The tiles cover exactly the part in view (displayed space, y up).
    close(map.content.x, 400);
    close(map.content.y, A0L.height - 300 - 900);
    close(map.content.width, 1500);
    close(map.content.height, 900);
  });

  it('keeps a fixed orientation for the tiles', () => {
    const sheets = layoutSheets([A0L], opts({ orientation: 'portrait', handling: tile() }));
    expect(sheets.every((s) => s.width < s.height)).toBe(true);
    expect(sheets[0]?.tile).toMatchObject({ rows: 4, cols: 7 });
  });

  it('maps every tile of a page for the preview: its parts, the one shown and the whole page', () => {
    const sheets = layoutSheets(
      [A4P(0), A0L, { ...A0L, pageIndex: 1 }],
      opts({ handling: tile() }),
    );
    // The A4 page prints on one sheet, then two A0 pages of 25 tiles each.
    expect(sheets).toHaveLength(51);
    expect(tileMapOf(sheets, 0)).toBeNull();
    const map = tileMapOf(sheets, 32); // page 2's 7th tile: row 2, column 2
    if (!map) throw new Error('no tile map');
    expect(map).toMatchObject({ pageIndex: 1, rows: 5, cols: 5, current: 6 });
    expect(map.tiles).toHaveLength(25);
    expect(map.tiles[6]).toEqual(sheets[32]?.placements[0]?.clip);
    close(map.content.width, A0L.width);
    close(map.content.height, A0L.height);
    // The whole page, drawn small for the overview: the page at actual size on its own sheet.
    const whole = overviewSheet(map);
    expect([whole.width, whole.height]).toEqual([map.content.width, map.content.height]);
    expect(whole.placements[0]?.pageIndex).toBe(1);
    expect(box(whole)).toEqual({
      x: 0,
      y: 0,
      width: map.content.width,
      height: map.content.height,
    });
  });
});

describe('M16-11 multiple pages per sheet', () => {
  const multiple = (perSheet: 2 | 4 | 6 | 9 | 16, order: 'across' | 'down' = 'across') =>
    ({ mode: 'multiple', perSheet, order, border: false }) as const;

  it('puts two A4 pages side by side on landscape A4, and nine or sixteen in square grids', () => {
    const pages = Array.from({ length: 16 }, (_, i) => A4P(i));
    const [two] = layoutSheets(pages, opts({ handling: multiple(2) }));
    expect(two?.width).toBeGreaterThan(two?.height ?? 0);
    const [l, r] = [box(two as Sheet, 0), box(two as Sheet, 1)];
    expect(r.x).toBeGreaterThan(l.x + l.width);
    close(r.y, l.y);
    for (const [n, side] of [
      [9, 3],
      [16, 4],
    ] as const) {
      const [s] = layoutSheets(pages, opts({ handling: multiple(n) }));
      expect(s?.placements).toHaveLength(n);
      const xs = new Set(s?.placements.map((p) => Math.round(p.cell.x)));
      const ys = new Set(s?.placements.map((p) => Math.round(p.cell.y)));
      expect([xs.size, ys.size]).toEqual([side, side]);
    }
  });

  it('draws the border round the page as placed, not round its cell', () => {
    const [s] = layoutSheets(
      [A4P(0), { ...A3L, pageIndex: 1 }],
      opts({ handling: { ...multiple(4), border: true } }),
    );
    if (!s) throw new Error('no sheet');
    s.placements.forEach((p, k) => {
      const b = box(s, k);
      const border = s.borders[k] as Rect;
      close(border.x, b.x);
      close(border.y, b.y);
      close(border.width, b.width);
      close(border.height, b.height);
      expect(border.width).toBeLessThanOrEqual(p.cell.width + 0.01);
    });
  });
});
