// Print › Summarize comments in the Work worker (M16-12, D-97, ADR-039
// Amendment 3): the numbers beside the comments on the sheets, and the
// comment list that follows the document: a table for a glance (number, page,
// author, comment, status). The list is shaped in the shipped
// font (HarfBuzz, as captions and tile labels are), wrapped to the paper and
// cut into sheets here (rule 1); the cutting itself is pure code
// (src/model/print/commentList.ts). The laid-out list is kept by the print
// sessions; the sheet builder draws one of its sheets where a sheet names it.
import { paginate, type ListRequest, type Para } from '../../model/print/commentList';
import type { SheetNumber } from '../../model/print/layout';
import type { Rgb } from '../render/commentFonts/appearance';
import type { CommentFaces, FaceStore } from '../render/commentFonts/faces';
import { layout, type Line } from '../render/commentFonts/layout';
import { sheetFamily, type SheetText, type TextPlace } from './sheetLabels';

const LINE = 1.4;
const TITLE_SIZE = 14;
const TITLE_GAP = 8;
const SIZE = 9;
const COLUMN_GAP = 10;
const ROW_GAP = 9;
const REPLY_INDENT = 10;
const MAX_DEPTH = 4;
const BLACK: Rgb = [0, 0, 0];
const GREY: Rgb = [0.35, 0.35, 0.35];
const WHITE: Rgb = [1, 1, 1];
/** The badge behind a number on a page: the app's blue, or dark grey on a grayscale job. */
const BADGE: Rgb = [0.145, 0.388, 0.922];
const BADGE_GRAY: Rgb = [0.2, 0.2, 0.2];

/** Tabs to spaces, other control characters out, no blank lines at the ends. */
const clean = (s: string): string =>
  s
    .replace(/\r\n|\r/gu, '\n')
    .replace(/\t/gu, ' ')
    // eslint-disable-next-line no-control-regex -- control characters cannot be drawn
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/gu, '')
    .replace(/^\n+|\s+$/gu, '');

interface Run {
  lines: Line[];
  faces: CommentFaces;
  at: TextPlace;
}

/** A horizontal rule: from x0 to x1 at y, its grey level and width. */
type Rule = [x0: number, y: number, x1: number, grey: number, width: number];

export interface LaidListSheet {
  runs: Run[];
  rules: Rule[];
  /** Each number's box on the sheet and the page (0-based) its comment is on. */
  links: { rect: [number, number, number, number]; page: number }[];
}

export interface LaidList {
  width: number;
  height: number;
  sheets: LaidListSheet[];
}

/** One line of a cell: where it starts within the cell, and how it is drawn. */
interface CellLine {
  line: Line;
  dx: number;
  color: Rgb;
  faces: CommentFaces;
}

interface Row extends Para {
  /** The cells in column order (number, page, author, comment, status). */
  cells: CellLine[][];
  page: number;
}

/**
 * Shapes, wraps and paginates the table: a heading, the column headings on
 * every sheet, one row per comment (number, page, author, comment with its
 * replies under it, status). No comments: no sheets. `checkpoint` is awaited
 * between comments (rule 2).
 */
export async function layoutList(
  store: FaceStore,
  req: ListRequest,
  checkpoint: () => Promise<void>,
): Promise<LaidList> {
  const { width, height } = req;
  if (!req.entries.length) return { width, height, sheets: [] };
  const family = sheetFamily();
  const c = req.columns;
  const body = req.entries
    .flatMap((e) => [
      e.where,
      e.author,
      e.status,
      e.text,
      ...e.replies.flatMap((r) => [r.meta, r.text]),
    ])
    .join('\n');
  const heads = [
    req.title,
    req.continued,
    c.number,
    c.page,
    c.author,
    c.comment,
    c.status,
    ...req.entries.map((e) => e.number),
  ].join('\n');
  const regular = await store.prepare(family, false, false, body);
  const bold = await store.prepare(family, true, false, heads);
  const shape = (text: string, f: CommentFaces, w: number, size = SIZE): Line[] =>
    layout(clean(text), f.primary, f.fallbacks, size, w);
  const widest = (texts: readonly string[], f: CommentFaces): number =>
    Math.max(0, ...texts.flatMap((t) => shape(t, f, 1e6).map((l) => l.width)));

  // A paper too small for the margin still gets a table.
  const margin = Math.min(req.margin, width / 6, height / 6);
  const full = width - 2 * margin;
  const hasStatus = req.entries.some((e) => e.status !== '');
  // Narrow columns take what their words need, up to a share of the width; the comment gets the rest.
  const fit = (label: string, texts: readonly string[], share: number): number =>
    Math.min(Math.max(widest([label], bold), widest(texts, regular)), full * share);
  const numberW = Math.max(
    widest([c.number], bold),
    widest(
      req.entries.map((e) => e.number),
      bold,
    ),
  );
  const pageW = fit(
    c.page,
    req.entries.map((e) => e.where),
    0.16,
  );
  const authorW = fit(
    c.author,
    req.entries.map((e) => e.author),
    0.2,
  );
  const statusW = hasStatus
    ? fit(
        c.status,
        req.entries.map((e) => e.status),
        0.16,
      )
    : 0;
  const gaps = COLUMN_GAP * (hasStatus ? 4 : 3);
  const commentW = Math.max(40, full - numberW - pageW - authorW - statusW - gaps);
  const widths = [numberW, pageW, authorW, commentW, ...(hasStatus ? [statusW] : [])];
  const xs: number[] = [];
  widths.reduce((x, w) => {
    xs.push(x);
    return x + w + COLUMN_GAP;
  }, margin);
  const right = (xs[xs.length - 1] ?? margin) + (widths[widths.length - 1] ?? 0);

  const lineH = SIZE * LINE;
  const cell = (
    text: string,
    f: CommentFaces,
    w: number,
    color: Rgb = BLACK,
    dx = 0,
  ): CellLine[] =>
    text === ''
      ? []
      : shape(text, f, Math.max(20, w - dx)).map((line) => ({ line, dx, color, faces: f }));
  const rows: Row[] = [];
  for (const [i, e] of req.entries.entries()) {
    if (i % 20 === 0) await checkpoint();
    const comment = cell(clean(e.text), regular, commentW);
    for (const r of e.replies) {
      const dx = REPLY_INDENT * (Math.min(MAX_DEPTH, Math.max(0, r.depth)) + 1);
      comment.push(...cell(r.meta, regular, commentW, GREY, dx));
      comment.push(...cell(clean(r.text), regular, commentW, BLACK, dx));
    }
    const cells = [
      cell(e.number, bold, 1e6),
      cell(e.where, regular, pageW),
      cell(e.author, regular, authorW),
      comment,
      ...(hasStatus ? [cell(e.status, regular, statusW)] : []),
    ];
    rows.push({
      lines: Math.max(1, ...cells.map((x) => x.length)),
      lineHeight: lineH,
      before: ROW_GAP,
      cells,
      page: e.page,
    });
  }

  const headTop = height - margin - TITLE_SIZE * LINE - TITLE_GAP;
  const headRule = headTop - lineH - 3;
  const areaTop = headRule - ROW_GAP / 2;
  const cut = paginate(rows, Math.max(lineH, areaTop - margin));
  const run = (cl: CellLine, x: number, top: number, w: number): Run => ({
    lines: [cl.line],
    faces: cl.faces,
    at: { x: x + cl.dx, top, width: w - cl.dx, size: SIZE, lineHeight: LINE, color: cl.color },
  });
  const labels = [c.number, c.page, c.author, c.comment, ...(hasStatus ? [c.status] : [])];
  const sheets = cut.map((slices, k): LaidListSheet => {
    const runs: Run[] = [
      {
        lines: shape(k === 0 ? req.title : req.continued, bold, 1e6, TITLE_SIZE).slice(0, 1),
        faces: bold,
        at: {
          x: margin,
          top: height - margin,
          width: full,
          size: TITLE_SIZE,
          lineHeight: LINE,
          color: BLACK,
        },
      },
    ];
    labels.forEach((label, j) => {
      const line = shape(label, bold, 1e6)[0];
      if (line)
        runs.push(run({ line, dx: 0, color: BLACK, faces: bold }, xs[j] ?? margin, headTop, 1e4));
    });
    const rules: Rule[] = [[margin, headRule, right, 0.3, 0.6]];
    const links: LaidListSheet['links'] = [];
    for (const [n, s] of slices.entries()) {
      const row = rows[s.para];
      if (!row) continue;
      const top = areaTop - s.y;
      if (n > 0) rules.push([margin, top + ROW_GAP / 2, right, 0.8, 0.3]);
      row.cells.forEach((lines, j) => {
        lines.slice(s.from, s.to).forEach((cl, m) => {
          runs.push(run(cl, xs[j] ?? margin, top - m * lineH, widths[j] ?? 0));
        });
      });
      if (s.from === 0)
        links.push({ rect: [margin, top - lineH, margin + numberW, top], page: row.page });
    }
    return { runs, rules, links };
  });
  return { width, height, sheets };
}

/** The content of one sheet of the list. */
export function drawListSheet(sheet: LaidListSheet, text: SheetText, fonts: Set<string>): string {
  return [
    ...sheet.rules.map(
      ([x0, y, x1, grey, w]) =>
        `q ${f3(grey)} G ${f3(w)} w ${f3(x0)} ${f3(y)} m ${f3(x1)} ${f3(y)} l S Q`,
    ),
    ...sheet.runs.map((r) => text.draw(r.lines, r.faces, r.at, fonts)),
  ]
    .filter((s) => s !== '')
    .join('\n');
}

const f3 = (n: number): string => String(Math.round(n * 1000) / 1000 + 0);

/** A rectangle with round corners, as a path. */
function roundRect(x: number, y: number, w: number, h: number, r: number): string {
  const k = r * 0.5523;
  const p = (...n: number[]): string => n.map(f3).join(' ');
  return [
    `${p(x + r, y)} m`,
    `${p(x + w - r, y)} l`,
    `${p(x + w - r + k, y, x + w, y + r - k, x + w, y + r)} c`,
    `${p(x + w, y + h - r)} l`,
    `${p(x + w, y + h - r + k, x + w - r + k, y + h, x + w - r, y + h)} c`,
    `${p(x + r, y + h)} l`,
    `${p(x + r - k, y + h, x, y + h - r + k, x, y + h - r)} c`,
    `${p(x, y + r)} l`,
    `${p(x, y + r - k, x + r - k, y, x + r, y)} c`,
    'h',
  ].join(' ');
}

/** The faces the numbers on the sheets are drawn with (null: no sheet has a number). */
export async function numberFaces(
  store: FaceStore,
  sheets: readonly { numbers?: SheetNumber[] }[],
): Promise<CommentFaces | null> {
  const texts = new Set(sheets.flatMap((s) => (s.numbers ?? []).map((n) => n.text)));
  if (!texts.size) return null;
  return store.prepare(sheetFamily(), true, false, [...texts].join('\n'));
}

/** The numbers of one sheet: a small badge centred on each comment's corner, the number in it. */
export function drawNumbers(
  numbers: readonly SheetNumber[],
  faces: CommentFaces,
  gray: boolean,
  text: SheetText,
  fonts: Set<string>,
): string {
  const fill = (gray ? BADGE_GRAY : BADGE).map(f3).join(' ');
  const out: string[] = [];
  for (const n of numbers) {
    const lines = layout(n.text, faces.primary, faces.fallbacks, n.size, 1e6).slice(0, 1);
    const tw = lines[0]?.width ?? 0;
    const h = 1.5 * n.size;
    const w = Math.max(h, tw + 0.8 * n.size);
    out.push(`q ${fill} rg ${roundRect(n.x - w / 2, n.y - h / 2, w, h, 0.3 * n.size)} f Q`);
    const ops = text.draw(
      lines,
      faces,
      {
        x: n.x - w / 2,
        top: n.y + h / 2,
        width: w,
        size: n.size,
        lineHeight: 1.5,
        color: WHITE,
        align: 1,
      },
      fonts,
    );
    if (ops) out.push(ops);
  }
  return out.join('\n');
}
