// M16-12 (D-97): Print › Summarize comments, the pure part, written
// test-first: where a comment's number lands on a sheet, the list's paper,
// and how the list is cut into sheets.
import { describe, expect, it } from 'vitest';
import {
  LIST_MARGIN_MIN,
  displayedPoint,
  listSheetSize,
  paginate,
  withNumbers,
  type Para,
} from '../../src/model/print/commentList';
import { PAPERS, layoutSheets, mm, type LayoutOptions } from '../../src/model/print/layout';

const A4 = PAPERS.A4;
const none = { top: 0, right: 0, bottom: 0, left: 0 };
const opts = (o: Partial<LayoutOptions>): LayoutOptions => ({
  paper: A4,
  orientation: 'auto',
  margins: none,
  handling: { mode: 'size', size: 'actual' },
  autoRotate: false,
  autoCentre: true,
  ...o,
});

describe('numbers beside the comments', () => {
  it('an A4 page at actual size: the number sits on the corner of the comment', () => {
    const page = { ...A4, rotation: 0 };
    const sheets = layoutSheets([{ pageIndex: 0, ...A4 }], opts({}));
    const out = withNumbers(sheets, new Map([[0, [{ x: 100, y: 50, text: '3' }]]]), [page]);
    expect(out[0]?.numbers).toEqual([{ x: 100, y: A4.height - 50, size: 7, text: '3' }]);
  });

  it('a page turned a quarter: the corner follows the page as shown', () => {
    // Stored upright A4, shown landscape (/Rotate 90): its top-left goes to the top-right.
    const shown = { width: A4.height, height: A4.width, rotation: 1 };
    expect(displayedPoint({ x: 0, y: 0 }, shown)).toEqual([A4.height, A4.width]);
    expect(displayedPoint({ x: 100, y: 50 }, shown)).toEqual([A4.height - 50, A4.width - 100]);
  });

  it('four pages a sheet: smaller digits, each number on its own page', () => {
    const pages = [0, 1, 2, 3].map((pageIndex) => ({ pageIndex, ...A4 }));
    const sheets = layoutSheets(
      pages,
      opts({ handling: { mode: 'multiple', perSheet: 4, order: 'across', border: false } }),
    );
    const marks = new Map([
      [0, [{ x: 10, y: 10, text: '1' }]],
      [3, [{ x: 10, y: 10, text: '2' }]],
    ]);
    const boxes = pages.map(() => ({ ...A4, rotation: 0 }));
    const [sheet] = withNumbers(sheets, marks, boxes);
    expect(sheet?.numbers?.map((n) => n.text)).toEqual(['1', '2']);
    const [a, b] = sheet?.numbers ?? [];
    expect(a?.size).toBeLessThan(7);
    expect(a?.size).toBeGreaterThanOrEqual(4);
    // Page 1 is top-left, page 4 bottom-right.
    expect(a && b && a.x < b.x && a.y > b.y).toBe(true);
  });

  it('a tiled page: a number prints on the tiles that show its comment', () => {
    const big = { pageIndex: 0, width: A4.width * 2, height: A4.height * 2 };
    const sheets = layoutSheets(
      [big],
      opts({
        handling: { mode: 'tile', percent: 100, overlap: 0, cutMarks: false, labels: false },
      }),
    );
    const marks = new Map([[0, [{ x: 20, y: 20, text: '1' }]]]);
    const out = withNumbers(sheets, marks, [{ ...big, rotation: 0 }]);
    expect(out.map((s) => s.numbers?.length ?? 0)).toEqual([1, 0, 0, 0]);
  });
});

describe("the list's paper", () => {
  it('the chosen paper upright, landscape only when the job is; never under 12 mm of margin', () => {
    expect(listSheetSize(opts({}), undefined)).toEqual({ ...A4, margin: LIST_MARGIN_MIN });
    const m = mm(20);
    expect(
      listSheetSize(
        opts({ orientation: 'landscape', margins: { top: m, right: m, bottom: m, left: m } }),
        undefined,
      ),
    ).toEqual({ width: A4.height, height: A4.width, margin: m });
  });

  it("Match page size: the last sheet's size", () => {
    const a3 = { width: PAPERS.A3.height, height: PAPERS.A3.width };
    expect(listSheetSize(opts({ paper: 'match' }), a3)).toEqual({ ...a3, margin: LIST_MARGIN_MIN });
  });
});

describe('cutting the list into sheets', () => {
  const head: Para = { lines: 1, lineHeight: 10, before: 8, keepWithNext: true };
  const body = (lines: number): Para => ({ lines, lineHeight: 12, before: 2 });

  it('comments follow each other with their gaps; no gap at the top of a sheet', () => {
    const sheets = paginate([head, body(2), head, body(1)], 200);
    expect(sheets).toEqual([
      [
        { para: 0, from: 0, to: 1, y: 0 },
        { para: 1, from: 0, to: 2, y: 12 },
        { para: 2, from: 0, to: 1, y: 44 },
        { para: 3, from: 0, to: 1, y: 56 },
      ],
    ]);
  });

  it('long text continues on the next sheet, line by line', () => {
    const sheets = paginate([head, body(20)], 100);
    // 100 pt: the heading (10), a gap (2), then 7 lines of 12 pt; 8 lines fill a sheet after that.
    expect(sheets.map((s) => s.map((x) => [x.para, x.from, x.to]))).toEqual([
      [
        [0, 0, 1],
        [1, 0, 7],
      ],
      [[1, 7, 15]],
      [[1, 15, 20]],
    ]);
    expect(sheets[1]?.[0]?.y).toBe(0);
  });

  it("a comment's heading never ends a sheet: it moves on with its first line of text", () => {
    // 30 pt left after the first comment: the heading alone would fit, its text would not.
    const sheets = paginate([head, body(5), head, body(3)], 100);
    expect(sheets.map((s) => s.map((x) => x.para))).toEqual([
      [0, 1],
      [2, 3],
    ]);
    expect(sheets[1]?.[0]?.y).toBe(0);
  });
});
