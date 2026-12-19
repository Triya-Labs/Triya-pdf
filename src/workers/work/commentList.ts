// Print › Summarize comments in the Work worker (M16-12, D-97, ADR-039
// Amendment 3): the numbers beside the comments on the sheets, and the
// comment list that follows the document. The list is shaped in the shipped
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
const META_SIZE = 9;
const TEXT_SIZE = 9.5;
const NUMBER_GAP = 10;
const ENTRY_GAP = 9;
const REPLY_GAP = 4;
const REPLY_INDENT = 12;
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

export interface LaidListSheet {
  runs: Run[];
  /** Each number's box on the sheet and the page (0-based) its comment is on. */
  links: { rect: [number, number, number, number]; page: number }[];
}

export interface LaidList {
  width: number;
  height: number;
  sheets: LaidListSheet[];
}

interface ListPara extends Para {
  x: number;
  width: number;
  size: number;
  color: Rgb;
  all: Line[];
  /** The comment's number, drawn beside this paragraph's first line. */
  number?: { lines: Line[]; page: number };
}

/**
 * Shapes, wraps and paginates the list. No comments: no sheets. `checkpoint`
 * is awaited between comments (rule 2).
 */
export async function layoutList(
  store: FaceStore,
  req: ListRequest,
  checkpoint: () => Promise<void>,
): Promise<LaidList> {
  const { width, height } = req;
  if (!req.entries.length) return { width, height, sheets: [] };
  const family = sheetFamily();
  const body = req.entries
    .flatMap((e) => [e.meta, e.text, ...e.replies.flatMap((r) => [r.meta, r.text])])
    .join('\n');
  const heads = [req.title, req.continued, ...req.entries.map((e) => e.number)].join('\n');
  const regular = await store.prepare(family, false, false, body);
  const bold = await store.prepare(family, true, false, heads);
  const shape = (text: string, f: CommentFaces, size: number, w: number): Line[] =>
    layout(clean(text), f.primary, f.fallbacks, size, w);

  // A paper too small for the margin still gets a column to write in.
  const margin = Math.min(req.margin, width / 6, height / 6);
  const numbers = req.entries.map((e) => shape(e.number, bold, META_SIZE, 1e6));
  const numberW = Math.max(0, ...numbers.map((l) => l[0]?.width ?? 0)) + NUMBER_GAP;
  const left = margin + numberW;
  const bodyW = Math.max(40, width - margin - left);

  const paras: ListPara[] = [];
  const add = (
    text: string,
    kind: 'meta' | 'text',
    indent: number,
    before: number,
    keepWithNext: boolean,
  ): ListPara => {
    const size = kind === 'meta' ? META_SIZE : TEXT_SIZE;
    const w = Math.max(40, bodyW - indent);
    const all = shape(text, regular, size, w);
    const p: ListPara = {
      lines: all.length,
      lineHeight: size * LINE,
      before,
      keepWithNext,
      x: left + indent,
      width: w,
      size,
      color: kind === 'meta' ? GREY : BLACK,
      all,
    };
    paras.push(p);
    return p;
  };
  for (const [i, e] of req.entries.entries()) {
    if (i % 20 === 0) await checkpoint();
    const text = clean(e.text);
    const head = add(e.meta, 'meta', 0, i === 0 ? 0 : ENTRY_GAP, text !== '');
    head.number = { lines: numbers[i] ?? [], page: e.page };
    if (text) add(text, 'text', 0, 1, false);
    for (const r of e.replies) {
      const indent = REPLY_INDENT * (Math.min(MAX_DEPTH, Math.max(0, r.depth)) + 1);
      const rt = clean(r.text);
      add(r.meta, 'meta', indent, REPLY_GAP, rt !== '');
      if (rt) add(rt, 'text', indent, 1, false);
    }
  }

  const titleH = TITLE_SIZE * LINE;
  const areaTop = height - margin - titleH - TITLE_GAP;
  const cut = paginate(paras, Math.max(TEXT_SIZE * LINE, areaTop - margin));
  const title = (text: string): Run => ({
    lines: shape(text, bold, TITLE_SIZE, 1e6).slice(0, 1),
    faces: bold,
    at: {
      x: margin,
      top: height - margin,
      width: width - 2 * margin,
      size: TITLE_SIZE,
      lineHeight: LINE,
      color: BLACK,
    },
  });
  const sheets = cut.map((slices, k): LaidListSheet => {
    const runs: Run[] = [title(k === 0 ? req.title : req.continued)];
    const links: LaidListSheet['links'] = [];
    for (const s of slices) {
      const p = paras[s.para];
      if (!p) continue;
      const top = areaTop - s.y;
      runs.push({
        lines: p.all.slice(s.from, s.to),
        faces: regular,
        at: { x: p.x, top, width: p.width, size: p.size, lineHeight: LINE, color: p.color },
      });
      if (p.number && s.from === 0) {
        const w = numberW - NUMBER_GAP;
        runs.push({
          lines: p.number.lines.slice(0, 1),
          faces: bold,
          at: { x: margin, top, width: w, size: META_SIZE, lineHeight: LINE, color: BLACK },
        });
        links.push({ rect: [margin, top - p.lineHeight, margin + w, top], page: p.number.page });
      }
    }
    return { runs, links };
  });
  return { width, height, sheets };
}

/** The content of one sheet of the list. */
export function drawListSheet(sheet: LaidListSheet, text: SheetText, fonts: Set<string>): string {
  return sheet.runs
    .map((r) => text.draw(r.lines, r.faces, r.at, fonts))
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
