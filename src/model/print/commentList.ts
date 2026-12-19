// Print › Summarize comments (M16-12, D-97, ADR-039 Amendment 3). Pure code:
// where each comment's number goes on the sheets, the size of the list's
// sheets, and how the list's paragraphs are cut into sheets. The text itself
// is shaped in a shipped font, laid out and drawn in the Work worker
// (src/workers/work/commentList.ts); its words come from the main thread
// (rule 11).
//
// The list holds comments only: measurements have their own export and
// summary table (D-76). Numbers are the Comments pane's (Show Numbers on
// Page, M3-Q5), so a number on paper is the number on screen and in the CRS.
import {
  PAPERS,
  applyAffine,
  mm,
  type LayoutOptions,
  type Sheet,
  type SheetNumber,
} from './layout';

/** A comment's number on its page: the top-left corner of the comment's box. */
export interface PageMark {
  /** The viewer's page space: points from the top-left of the page as stored (not turned). */
  x: number;
  y: number;
  /** The number as printed ("12"). */
  text: string;
}

/** A page as the viewer has it: its displayed size and quarter turns (/Rotate). */
export interface MarkPage {
  width: number;
  height: number;
  rotation: number;
}

/** The size of a number's digits on a sheet at 100 %, and the smallest it shrinks to. */
export const NUMBER_SIZE = 7;
const NUMBER_MIN = 4;

/**
 * A point of the stored page (top-left origin, y down) in its displayed
 * space (/Rotate applied, origin bottom-left, y up), as placements draw it.
 */
export function displayedPoint(p: { x: number; y: number }, page: MarkPage): [number, number] {
  const W = page.width;
  const H = page.height;
  switch (((page.rotation % 4) + 4) % 4) {
    case 1: // turned a quarter clockwise: the stored page is H wide, W high
      return [W - p.y, H - p.x];
    case 2:
      return [W - p.x, p.y];
    case 3:
      return [p.y, p.x];
    default:
      return [p.x, H - p.y];
  }
}

/**
 * The sheets with each comment's number beside it: on every placement of the
 * comment's page whose drawn part holds the comment's corner. Digits shrink
 * with the page (several pages a sheet), down to a size that still reads.
 */
export function withNumbers(
  sheets: readonly Sheet[],
  marks: ReadonlyMap<number, readonly PageMark[]>,
  pages: readonly (MarkPage | undefined)[],
): Sheet[] {
  if (marks.size === 0) return [...sheets];
  return sheets.map((sheet) => {
    const numbers: SheetNumber[] = [];
    for (const p of sheet.placements) {
      const list = marks.get(p.pageIndex);
      const page = pages[p.pageIndex];
      if (!list || !page) continue;
      const size = Math.max(NUMBER_MIN, Math.min(NUMBER_SIZE, NUMBER_SIZE * p.scale));
      const c = p.clip;
      for (const m of list) {
        const d = displayedPoint(m, page);
        if (d[0] < c.x || d[0] > c.x + c.width || d[1] < c.y || d[1] > c.y + c.height) continue;
        const [x, y] = applyAffine(p.matrix, d[0], d[1]);
        numbers.push({ x, y, size, text: m.text });
      }
    }
    return numbers.length ? { ...sheet, numbers } : sheet;
  });
}

// ------------------------------------------------------------------ the list

/** A reply under its comment. */
export interface ListReply {
  /** 0: a reply to the comment; 1: a reply to that reply… */
  depth: number;
  /** Who wrote it (and when), one line. */
  meta: string;
  text: string;
}

/** One comment of the list, its words already localized. */
export interface ListEntry {
  /** The number as printed ("12"). */
  number: string;
  /** The page it is on (0-based): the number links to the sheet that shows it. */
  page: number;
  /** One line: the page or sheet number, the author, the status where set. */
  meta: string;
  text: string;
  replies: ListReply[];
}

/** What the Work worker lays out. */
export interface ListRequest {
  /** The sheets' size in points and the margin on every side. */
  width: number;
  height: number;
  margin: number;
  /** The heading of the first sheet ("Comments") and of the ones after it. */
  title: string;
  continued: string;
  entries: ListEntry[];
}

/** The list never prints closer to the paper's edge than this. */
export const LIST_MARGIN_MIN = mm(12);

/**
 * The list's sheets: "the same paper" as the document. A chosen paper,
 * upright unless the job is landscape; with Match page size, the size of the
 * last sheet of the document.
 */
export function listSheetSize(
  o: Pick<LayoutOptions, 'paper' | 'orientation' | 'margins'>,
  last: Pick<Sheet, 'width' | 'height'> | undefined,
): { width: number; height: number; margin: number } {
  const margin = Math.max(LIST_MARGIN_MIN, o.margins.left);
  if (o.paper === 'match') {
    const s = last ?? PAPERS.A4;
    return { width: s.width, height: s.height, margin };
  }
  const { width, height } = o.paper;
  return o.orientation === 'landscape'
    ? { width: height, height: width, margin }
    : { width, height, margin };
}

/** The sheets of a laid-out list, to follow the document's. */
export function listSheets(
  id: string,
  count: number,
  size: { width: number; height: number },
): Sheet[] {
  return Array.from({ length: count }, (_, index) => ({
    width: size.width,
    height: size.height,
    placements: [],
    cutMarks: [],
    borders: [],
    list: { id, index },
  }));
}

/** A paragraph of the list as pagination sees it. */
export interface Para {
  /** How many lines it has, and each line's height in points. */
  lines: number;
  lineHeight: number;
  /** Space above it (dropped at the top of a sheet). */
  before: number;
  /** A heading line: it stays on the sheet of the next paragraph's first line. */
  keepWithNext?: boolean;
}

/** Lines `from` … `to` (exclusive) of paragraph `para`, starting `y` points under the top of the list's area. */
export interface Slice {
  para: number;
  from: number;
  to: number;
  y: number;
}

/**
 * Cuts the paragraphs into sheets `height` points tall. A long paragraph
 * continues on the next sheet, line by line; a heading never ends a sheet. A
 * line taller than the sheet still gets a sheet of its own.
 */
export function paginate(paras: readonly Para[], height: number): Slice[][] {
  const sheets: Slice[][] = [];
  let cur: Slice[] = [];
  let y = 0;
  const next = (): void => {
    sheets.push(cur);
    cur = [];
    y = 0;
  };
  // What must fit with a paragraph's first line: a heading holds on to what follows it.
  const needOf = (i: number): number => {
    const p = paras[i];
    const n = paras[i + 1];
    if (!p) return 0;
    if (!p.keepWithNext || !n) return p.lineHeight;
    return p.lines * p.lineHeight + n.before + needOf(i + 1);
  };
  for (let i = 0; i < paras.length; i++) {
    const p = paras[i];
    if (!p || p.lines <= 0) continue;
    const need = needOf(i);
    let from = 0;
    while (from < p.lines) {
      const gap = cur.length && from === 0 ? p.before : 0;
      const first = from === 0 ? need : p.lineHeight;
      if (cur.length && y + gap + first > height + 1e-6) {
        next();
        continue;
      }
      const room = Math.floor((height - y - gap + 1e-6) / p.lineHeight);
      const take = Math.max(1, Math.min(p.lines - from, room));
      cur.push({ para: i, from, to: from + take, y: y + gap });
      y += gap + take * p.lineHeight;
      from += take;
      if (from < p.lines) next();
    }
  }
  if (cur.length) sheets.push(cur);
  return sheets;
}
