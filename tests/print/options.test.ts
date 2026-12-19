// M2-15, M16-08 (D-97): print range parsing, raster math, the pages and
// sheets the options make, the kept options, the print route per browser and
// the picture document's paper sizes.
import { describe, expect, it } from 'vitest';
import { PAPERS } from '../../src/model/print/layout';
import {
  MAX_PIXELS,
  bands,
  defaultOptions,
  keptOf,
  lengthToPoints,
  optionsError,
  paperOf,
  parseKept,
  parseRange,
  planSheets,
  pointsToText,
  rasterSize,
  type PrintOptions,
} from '../../src/features/print/options';
import { printCss } from '../../src/features/print/printFrame';
import { browserOf, routeFor } from '../../src/features/print/printRoute';

describe('parseRange', () => {
  it('reads numbers and spans, 1-based in, 0-based out, in the order written', () => {
    expect(parseRange('1-3, 8', 10)).toEqual({ ok: true, pages: [0, 1, 2, 7] });
    expect(parseRange('8,1', 10)).toEqual({ ok: true, pages: [7, 0] });
    expect(parseRange('5-3', 10)).toEqual({ ok: true, pages: [4, 3, 2] });
  });

  it('accepts open spans, semicolons, spaces and any dash', () => {
    expect(parseRange('8-', 10)).toEqual({ ok: true, pages: [7, 8, 9] });
    expect(parseRange('-2', 10)).toEqual({ ok: true, pages: [0, 1] });
    expect(parseRange('1;3 5', 10)).toEqual({ ok: true, pages: [0, 2, 4] });
    expect(parseRange('2–3', 10)).toEqual({ ok: true, pages: [1, 2] });
    expect(parseRange(' 1 ,  2 ', 10)).toEqual({ ok: true, pages: [0, 1] });
  });

  it('accepts full-width digits and punctuation (IME input)', () => {
    expect(parseRange('１－３，５', 10)).toEqual({ ok: true, pages: [0, 1, 2, 4] });
  });

  it('rejects empty, malformed and out-of-range input', () => {
    expect(parseRange('', 10)).toEqual({ ok: false, error: 'empty' });
    expect(parseRange(' , ', 10)).toEqual({ ok: false, error: 'empty' });
    expect(parseRange('a', 10)).toEqual({ ok: false, error: 'syntax' });
    expect(parseRange('1-2-3', 10)).toEqual({ ok: false, error: 'syntax' });
    expect(parseRange('-', 10)).toEqual({ ok: false, error: 'syntax' });
    expect(parseRange('1.5', 10)).toEqual({ ok: false, error: 'syntax' });
    expect(parseRange('0', 10)).toEqual({ ok: false, error: 'outOfRange' });
    expect(parseRange('11', 10)).toEqual({ ok: false, error: 'outOfRange' });
    expect(parseRange('3-12', 10)).toEqual({ ok: false, error: 'outOfRange' });
  });
});

describe('rasterSize', () => {
  it('A4 at 150 and 300 DPI', () => {
    expect(rasterSize({ width: 595, height: 842 }, 150)).toEqual({
      scale: 150 / 72,
      dpi: 150,
      width: 1240,
      height: 1754,
      capped: false,
    });
    expect(rasterSize({ width: 595, height: 842 }, 300)).toMatchObject({
      width: 2479,
      height: 3508,
    });
  });

  it('caps a page at MAX_PIXELS by lowering the DPI (A0 at 300 → about 200)', () => {
    const r = rasterSize({ width: 3370, height: 2384 }, 300);
    expect(r.capped).toBe(true);
    expect(r.width * r.height).toBeLessThanOrEqual(MAX_PIXELS);
    expect(r.dpi).toBeGreaterThanOrEqual(190);
    expect(r.dpi).toBeLessThan(300);
    expect(r.scale).toBe(r.dpi / 72);
  });

  it('never rounds a tiny region to zero pixels', () => {
    expect(rasterSize({ width: 0.1, height: 0.1 }, 150)).toMatchObject({ width: 1, height: 1 });
  });
});

describe('bands', () => {
  it('splits into 1,024-row bands with a short last one', () => {
    expect(bands(2500)).toEqual([
      { top: 0, rows: 1024 },
      { top: 1024, rows: 1024 },
      { top: 2048, rows: 452 },
    ]);
    expect(bands(1024)).toEqual([{ top: 0, rows: 1024 }]);
  });
});

describe('defaults per locale', () => {
  it('A4 in millimetres, or Letter (and inches) where they are usual', () => {
    expect(defaultOptions('en-IN')).toMatchObject({ paper: 'A4', unit: 'mm', size: 'fit' });
    expect(defaultOptions('de-DE')).toMatchObject({ paper: 'A4', unit: 'mm' });
    expect(defaultOptions('en-US')).toMatchObject({ paper: 'Letter', unit: 'in' });
    expect(defaultOptions('en-CA')).toMatchObject({ paper: 'Letter', unit: 'mm' });
  });
});

describe('the pages and sheets of a print', () => {
  const o = (patch: Partial<PrintOptions>): PrintOptions => ({
    ...defaultOptions('en-GB'),
    ...patch,
  });
  // A4 portrait, A3 landscape (stored portrait with /Rotate 90), A4 portrait.
  const boxes = [
    { width: 595.28, height: 841.89, rotation: 0 },
    { width: 1190.55, height: 841.89, rotation: 1 },
    { width: 595.28, height: 841.89, rotation: 0 },
  ];
  const all = [0, 1, 2].map((pageIndex) => ({ pageIndex, region: null }));

  it('odd pages in reverse, each fitted on A4 that turns with the page', () => {
    const { pages, sheets } = planSheets(all, boxes, o({ subset: 'odd', reverse: true }));
    expect(pages.map((p) => p.pageIndex)).toEqual([2, 0]);
    expect(sheets.map((s) => [Math.round(s.width), Math.round(s.height)])).toEqual([
      [595, 842],
      [595, 842],
    ]);
    const landscape = planSheets([{ pageIndex: 1, region: null }], boxes, o({})).sheets[0];
    expect([Math.round(landscape?.width ?? 0), Math.round(landscape?.height ?? 0)]).toEqual([
      842, 595,
    ]);
  });

  it('a selected area prints on an unrotated page only; a turned page prints whole', () => {
    const area = { x: 100, y: 100, width: 200, height: 100 };
    const flat = planSheets([{ pageIndex: 0, region: area }], boxes, o({ size: 'actual' }));
    expect(flat.pages[0]?.region).toEqual(area);
    const turned = planSheets([{ pageIndex: 1, region: area }], boxes, o({}));
    expect(turned.pages[0]?.region).toBeNull();
  });

  it('Match page size and actual size give each page its own sheet (the print-ready copy)', () => {
    const { sheets } = planSheets(all, boxes, o({ paper: 'match', size: 'actual' }));
    expect(sheets.map((s) => [Math.round(s.width), Math.round(s.height)])).toEqual([
      [595, 842],
      [1191, 842],
      [595, 842],
    ]);
    expect(sheets.every((s) => s.placements[0]?.scale === 1)).toBe(true);
  });

  it('Tile splits the turned A3 page over A4 at 100 % with 10 mm overlap; A4 pages print whole', () => {
    expect(o({})).toMatchObject({ handling: 'size', tilePercent: 100, cutMarks: true });
    expect(o({}).overlap).toBeCloseTo(lengthToPoints('10', 'mm') ?? 0, 5);
    const { sheets } = planSheets(all, boxes, o({ handling: 'tile', margin: 28.35 }));
    // With the overlap, the A3 page needs two by two landscape A4 sheets.
    expect(sheets.map((s) => s.tile && [s.tile.pageIndex, s.tile.row, s.tile.col])).toEqual([
      undefined,
      [1, 1, 1],
      [1, 1, 2],
      [1, 2, 1],
      [1, 2, 2],
      undefined,
    ]);
    expect(sheets[1]?.placements[0]?.scale).toBe(1);
    expect(sheets[1]?.cutMarks.length).toBeGreaterThan(0);
    expect(sheets[1]?.label).toBeDefined();
    const plain = planSheets(
      all,
      boxes,
      o({ handling: 'tile', cutMarks: false, tileLabels: false }),
    );
    expect(plain.sheets[1]?.cutMarks).toEqual([]);
    expect(plain.sheets[1]?.label).toBeUndefined();
  });

  it('Multiple puts the three pages four to a sheet, down then across, with borders', () => {
    const { sheets } = planSheets(
      all,
      boxes,
      o({ handling: 'multiple', perSheet: 4, order: 'down', border: true }),
    );
    expect(sheets).toHaveLength(1);
    expect(sheets[0]?.placements.map((p) => p.pageIndex)).toEqual([0, 1, 2]);
    expect(sheets[0]?.borders).toHaveLength(3);
    // Down then across: the second page is under the first.
    const [a, b] = sheets[0]?.placements ?? [];
    expect(a?.cell.x).toBe(b?.cell.x);
    expect(b?.cell.y ?? 0).toBeLessThan(a?.cell.y ?? 0);
  });

  it('refuses a scale, margin or paper size out of range', () => {
    expect(optionsError(o({ handling: 'tile', tilePercent: 500 }))).toBe('percent');
    expect(optionsError(o({ handling: 'tile', overlap: Number.NaN }))).toBe('overlap');
    expect(optionsError(o({ handling: 'size', overlap: Number.NaN }))).toBeNull();
    expect(optionsError(o({ size: 'custom', percent: 5 }))).toBe('percent');
    expect(optionsError(o({ margin: lengthToPoints('80', 'mm') ?? 0 }))).toBe('margin');
    expect(optionsError(o({ paper: 'match', margin: Number.NaN }))).toBeNull();
    expect(optionsError(o({ paper: 'match', handling: 'multiple', margin: Number.NaN }))).toBe(
      'margin',
    );
    expect(optionsError(o({ paper: 'custom', customWidth: 10 }))).toBe('paper');
    expect(optionsError(o({}))).toBeNull();
  });
});

describe('lengths and papers', () => {
  it('reads typed lengths in mm or inches and names the papers either way round', () => {
    expect(lengthToPoints('12,7', 'mm')).toBeCloseTo(36, 5);
    expect(lengthToPoints('0.5', 'in')).toBe(36);
    expect(lengthToPoints('-1', 'mm')).toBeNull();
    expect(pointsToText(36, 'mm')).toBe('12.7');
    expect(pointsToText(36, 'in')).toBe('0.5');
    expect(paperOf(PAPERS.A3.height, PAPERS.A3.width)).toBe('A3');
    expect(paperOf(612, 792)).toBe('Letter');
    expect(paperOf(500, 500)).toBeNull();
  });
});

describe('kept options', () => {
  it('reads back the choices used last; never the pages; junk keeps the defaults', () => {
    const base = defaultOptions('en-GB');
    const used: PrintOptions = {
      ...base,
      range: 'custom',
      custom: '2-4',
      subset: 'even',
      paper: 'A3',
      size: 'shrink',
      margin: 14.17,
      orientation: 'landscape',
      gray: true,
      markups: 'off',
      handling: 'multiple',
      perSheet: 9,
      order: 'down',
      border: true,
      tilePercent: 50,
      overlap: 0,
      cutMarks: false,
      tileLabels: false,
    };
    const back = parseKept(JSON.stringify(keptOf(used)), base);
    expect(back).toMatchObject({ handling: 'multiple', perSheet: 9, order: 'down', border: true });
    expect(back).toMatchObject({ tilePercent: 50, overlap: 0, cutMarks: false, tileLabels: false });
    expect(parseKept('{"handling":"booklet","perSheet":3,"overlap":-1}', base)).toEqual(base);
    expect(back).toMatchObject({ paper: 'A3', size: 'shrink', margin: 14.17, gray: true });
    expect(back).toMatchObject({ orientation: 'landscape', markups: 'off' });
    expect(back).toMatchObject({ range: 'all', custom: '', subset: 'all' });
    expect(parseKept('{"paper":"B7","margin":-3,"size":42}', base)).toEqual(base);
    expect(parseKept('not json', base)).toEqual(base);
  });
});

describe('print route (ADR-039 Amendment 3 decision 4)', () => {
  const CHROME =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36';
  const EDGE = `${CHROME} Edg/156.0.0.0`;
  const FIREFOX =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';
  const SAFARI =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
  const go = (ua: string, more: Partial<Parameters<typeof routeFor>[0]> = {}) =>
    routeFor({
      browser: browserOf(ua),
      pdfViewer: true,
      asImage: false,
      highQualityAllowed: true,
      ...more,
    });

  it('Chrome and Edge print through their PDF viewer; Firefox and Safari print pictures', () => {
    expect(go(CHROME)).toEqual({ route: 'viewer', why: null });
    expect(go(EDGE)).toEqual({ route: 'viewer', why: null });
    expect(go(FIREFOX)).toEqual({ route: 'pictures', why: 'browser' });
    expect(go(SAFARI)).toEqual({ route: 'pictures', why: 'browser' });
  });

  it('pictures when asked, without a viewer, and for low-quality-only documents (rule 9)', () => {
    expect(go(CHROME, { asImage: true })).toEqual({ route: 'pictures', why: 'asImage' });
    expect(go(CHROME, { pdfViewer: false })).toEqual({ route: 'pictures', why: 'browser' });
    expect(go(CHROME, { highQualityAllowed: false })).toEqual({
      route: 'pictures',
      why: 'quality',
    });
  });
});

describe('picture print document', () => {
  it('names each sheet size as its own page in points, so mixed sheets take one paper each', () => {
    const css = printCss([
      { width: 595.28, height: 841.89 },
      { width: 1190.55, height: 841.89 },
    ]);
    expect(css).toContain('@page s0 { size: 595.28pt 841.89pt; margin: 0; }');
    expect(css).toContain('@page s1 { size: 1190.55pt 841.89pt; margin: 0; }');
    expect(css).toContain('.sheet.s1 { page: s1; width: 1190.55pt; height: 841.89pt; }');
    expect(css).not.toMatch(/vw|vh/);
  });
});
