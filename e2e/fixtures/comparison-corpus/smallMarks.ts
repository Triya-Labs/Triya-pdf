// Overlay corpus pairs 20 and 21 (M16-07, spike S40, D-99): the small marks a
// revision changes in a schedule table, the kind the overlay missed before
// 1.3.0. A single digit (5 → 3, 3 → 8, 1 → 7), a decimal point added,
// removed and moved, a minus sign added and removed, each at text heights of
// 1.8, 2.5 and 3.5 mm, once as real text (sheet 1) and once as stroked
// outlines as CAD exports draw text (sheet 2). Sheet 3 is a dense table that
// does not change and sheet 4 an unchanged framing plan: the controls. Sheet 5
// is sheet 2 re-plotted from another origin in Rev B (the whole sheet moved),
// so it is compared through an alignment, not as is. Pair 21
// is sheet 2 of both revisions as a scan (1-bit, 200 dpi, a little noise, the
// new one turned and shifted a little), reported and not gating.
//
// The seeds (where each change is, in the displayed page's points) are
// computed here and read by the acceptance suite, so the test and the files
// cannot drift apart.

import { Canvas } from './canvas.ts';
import type { PairFiles } from './drawings.ts';
import { Doc, MM, rng, type DocInfo, type FontKey, type PageSpec } from './pdf.ts';
import { framingPlan, type FramingSpec } from './plans.ts';
import {
  frame,
  label,
  pagePt,
  SHEETS,
  titleBlock,
  titleBlockHeight,
  type Box,
  type Sheet,
  type TitleBlock,
} from './sheet.ts';

const PROJECT = 'RIVERSIDE PROCESS PLANT (SAMPLE)';
const DATE_A = 'D:20260901090000Z';
const DATE_B = 'D:20261015090000Z';
const SHEET: Sheet = SHEETS.A2;

const info = (title: string, pair: string, date: string): DocInfo => ({
  title,
  author: 'Triya PDF corpus generator',
  subject: `Comparison corpus pair ${pair}, self-made`,
  creationDate: date,
  modDate: date,
});

type Rev = 'A' | 'B';

/** What a seeded change is, for the test's messages. */
export type SeedKind =
  'digit' | 'point added' | 'point removed' | 'point moved' | 'minus added' | 'minus removed';

export interface Seed {
  kind: SeedKind;
  /** Text height in millimetres. */
  height: number;
  old: string;
  new: string;
  /** Where the changed value is on B's displayed page: x0, y0, x1, y1 in pt, y down. */
  box: [number, number, number, number];
}

interface Column {
  head: string;
  /** Width in text heights. */
  w: number;
  align: 'left' | 'center' | 'right';
}

const COLUMNS: Column[] = [
  { head: 'MARK', w: 9, align: 'left' },
  { head: 'QTY', w: 4.5, align: 'center' },
  { head: 'LENGTH', w: 7, align: 'right' },
  { head: 'ELEV', w: 7, align: 'right' },
  { head: 'OFFSET', w: 7, align: 'right' },
  { head: 'LOAD', w: 6.5, align: 'right' },
  { head: 'TYPE', w: 9, align: 'left' },
];

/** Rev A's support schedule: mark, qty, length, elevation, offset, load, type. */
const ROWS_A: string[][] = [
  ['PS-101', '2', '1.250', '4.200', '150', '12.4', 'GUIDE'],
  ['PS-102', '5', '2.400', '-0.350', '200', '15', 'ANCHOR'],
  ['PS-103', '3', '0.850', '3.100', '75', '2.5', 'REST'],
  ['PS-104', '1', '3.600', '6.450', '300', '12.50', 'GUIDE'],
  ['PS-105', '4', '1.100', '2.750', '125', '8.0', 'SPRING'],
  ['PS-106', '6', '2.050', '5.900', '250', '22.5', 'REST'],
  ['PS-107', '2', '0.600', '1.800', '100', '6.5', 'ANCHOR'],
  ['PS-108', '8', '4.200', '7.350', '180', '30.0', 'GUIDE'],
];

/** Rev B's edits: row, column, new value, kind (QTY 1, ELEV 3, LOAD 5). */
const EDITS: { row: number; col: number; value: string; kind: SeedKind }[] = [
  { row: 1, col: 1, value: '3', kind: 'digit' }, // 5 → 3
  { row: 2, col: 1, value: '8', kind: 'digit' }, // 3 → 8
  { row: 3, col: 1, value: '7', kind: 'digit' }, // 1 → 7
  { row: 0, col: 3, value: '-4.200', kind: 'minus added' },
  { row: 1, col: 3, value: '0.350', kind: 'minus removed' },
  { row: 1, col: 5, value: '1.5', kind: 'point added' }, // 15 → 1.5
  { row: 2, col: 5, value: '25', kind: 'point removed' }, // 2.5 → 25
  { row: 3, col: 5, value: '125.0', kind: 'point moved' }, // 12.50 → 125.0
];

function rowsOf(rev: Rev): string[][] {
  const rows = ROWS_A.map((r) => [...r]);
  if (rev === 'B')
    for (const e of EDITS) {
      const row = rows[e.row];
      if (row) row[e.col] = e.value;
    }
  return rows;
}

/** Text heights of the three schedules, left to right, and where they start (mm from the left). */
const BLOCKS: { h: number; x: number }[] = [
  { h: 3.5, x: 32 },
  { h: 2.5, x: 260 },
  { h: 1.8, x: 425 },
];
const TOP = 392;

const width = (h: number): number => COLUMNS.reduce((n, c) => n + c.w, 0) * h;
const rowH = (h: number): number => 2.8 * h;

/** The pen of stroked text: a tenth of its height, round caps (a plotter's round pen). */
const pen = (h: number): number => Math.max(0.13, h / 10);

/** One schedule: ruled grid, a header row and eight rows of values. Returns the seeds' boxes. */
function schedule(
  c: Canvas,
  curves: boolean,
  rev: Rev,
  h: number,
  x0: number,
  yTop: number,
  title: string,
): { box: [number, number, number, number]; edit: (typeof EDITS)[number] }[] {
  const rows = rowsOf(rev);
  const rh = rowH(h);
  const w = width(h);
  const n = rows.length + 1;
  const y0 = yTop - n * rh;
  // Title above the table.
  c.save();
  if (curves) c.width(pen(h)).capRound();
  label(c, curves, 'F2', h, x0, yTop + h * 0.8, title);
  if (curves) c.strokePath();
  c.restore();
  // The grid.
  c.save()
    .stroke(0)
    .width(0.35)
    .rect(x0, y0, w, n * rh)
    .strokePath();
  c.width(0.18);
  for (let i = 1; i < n; i++) c.line(x0, y0 + i * rh, x0 + w, y0 + i * rh);
  let cx = x0;
  for (const col of COLUMNS.slice(0, -1)) {
    cx += col.w * h;
    c.line(cx, y0, cx, y0 + n * rh);
  }
  c.strokePath().restore();
  // Header and values.
  const seeds: { box: [number, number, number, number]; edit: (typeof EDITS)[number] }[] = [];
  c.save();
  if (curves) c.width(pen(h)).capRound();
  const at = (r: number, k: number, s: string, font: FontKey): void => {
    const col = COLUMNS[k];
    if (!col) return;
    const left = x0 + COLUMNS.slice(0, k).reduce((m, q) => m + q.w, 0) * h;
    const pad = 0.8 * h;
    const tx =
      col.align === 'left'
        ? left + pad
        : col.align === 'center'
          ? left + (col.w * h) / 2
          : left + col.w * h - pad;
    const ty = yTop - (r + 1) * rh + (rh - h) / 2;
    label(c, curves, font, h, tx, ty, s, col.align);
  };
  COLUMNS.forEach((col, k) => {
    at(0, k, col.head, 'F2');
  });
  rows.forEach((row, r) => {
    row.forEach((v, k) => {
      at(r + 1, k, v, 'F1');
    });
  });
  if (curves) c.strokePath();
  c.restore();
  for (const e of EDITS) {
    const left = x0 + COLUMNS.slice(0, e.col).reduce((m, q) => m + q.w, 0) * h;
    const cw = (COLUMNS[e.col]?.w ?? 0) * h;
    const top = yTop - (e.row + 1) * rh;
    // The value's cell, in mm (y up): the change is inside it.
    seeds.push({ box: [left, top - rh, left + cw, top], edit: e });
  }
  return seeds;
}

/** A note line under the schedules: the words of a changed note collate into one entry. */
const NOTE: Record<Rev, string> = {
  A: '1. ALL SUPPORTS FIXING BOLT M12 x 40',
  B: '1. ALL SUPPORTS FIXING BOLT M16 x 50 & WASHER',
};

function tb(sheetNo: number): TitleBlock {
  return {
    project: PROJECT,
    title: [
      'PIPE SUPPORT SCHEDULE',
      sheetNo === 1
        ? 'TEXT'
        : sheetNo === 2
          ? 'TEXT AS CURVES'
          : sheetNo === 3
            ? 'SUMMARY'
            : 'FRAMING',
    ],
    drawingNo: `PS-500-00${String(sheetNo)}`,
    // The title block is the same in both revisions: every difference is a seed.
    rev: 'A',
    date: '2026-09-01',
    scale: 'NTS',
    status: 'FOR CONSTRUCTION',
    drawn: 'S.K.',
    checked: 'R.M.',
    approved: 'A.N.',
    sheet: `${String(sheetNo)} OF 5`,
    revisions: [
      { rev: 'A', date: '2026-09-01', desc: 'ISSUED FOR CONSTRUCTION', by: 'SK', chk: 'RM' },
    ],
  };
}

const toPt = (s: Sheet, b: [number, number, number, number]): [number, number, number, number] => {
  const H = s.h * MM;
  return [b[0] * MM, H - b[3] * MM, b[2] * MM, H - b[1] * MM];
};

/** Sheets 1 and 2: the three schedules and the note, as text or as curves. */
function scheduleSheet(
  rev: Rev,
  curves: boolean,
  sheetNo = curves ? 2 : 1,
): { content: string; seeds: Seed[] } {
  const c = new Canvas();
  frame(c, SHEET, curves);
  const seeds: Seed[] = [];
  for (const { h, x } of BLOCKS) {
    const placed = schedule(c, curves, rev, h, x, TOP, `SUPPORT SCHEDULE ${h.toFixed(1)} mm`);
    for (const p of placed) {
      const old = ROWS_A[p.edit.row]?.[p.edit.col] ?? '';
      seeds.push({ kind: p.edit.kind, height: h, old, new: p.edit.value, box: toPt(SHEET, p.box) });
    }
  }
  // The note, under the largest schedule.
  c.save();
  if (curves) c.width(pen(3.5)).capRound();
  label(c, curves, 'F1', 3.5, 32, 250, 'NOTES');
  label(c, curves, 'F1', 3.5, 32, 240, NOTE[rev]);
  if (curves) c.strokePath();
  c.restore();
  titleBlock(c, SHEET, tb(sheetNo), curves);
  return { content: c.toString(), seeds };
}

/** Sheet 3: a dense table of values that does not change, half as text and half as curves. */
function denseSheet(): string {
  const c = new Canvas();
  frame(c, SHEET);
  const r = rng(2020);
  const h = 2.5;
  const rh = 2.6 * h;
  const cols = 9;
  const cw = 6.5 * h;
  const rows = 40;
  for (const [x0, curves] of [
    [32, false],
    [32 + cols * cw + 20, true],
  ] as const) {
    const yTop = 400;
    c.save().stroke(0).width(0.18);
    for (let i = 0; i <= rows; i++) c.line(x0, yTop - i * rh, x0 + cols * cw, yTop - i * rh);
    for (let k = 0; k <= cols; k++) c.line(x0 + k * cw, yTop, x0 + k * cw, yTop - rows * rh);
    c.strokePath().restore();
    c.save();
    if (curves) c.width(pen(h)).capRound();
    for (let i = 0; i < rows; i++)
      for (let k = 0; k < cols; k++) {
        const v = (r() * 200 - 20).toFixed(k % 3);
        label(
          c,
          curves,
          'F1',
          h,
          x0 + (k + 1) * cw - 0.8 * h,
          yTop - (i + 1) * rh + (rh - h) / 2,
          v,
          'right',
        );
      }
    if (curves) c.strokePath();
    c.restore();
  }
  titleBlock(c, SHEET, tb(3));
  return c.toString();
}

const FRAMING: FramingSpec = {
  gridX: ['1', '2', '3', '4', '5', '6'],
  gridY: ['A', 'B', 'C', 'D'],
  bayX: [70, 70, 70, 70, 70],
  bayY: [60, 60, 60],
  scale: 100,
  beamX: (i, j) => (j % 2 ? 'W310x39' : `W360x${String(45 + ((i * 7) % 12))}`),
  beamY: (i) => (i % 2 ? 'W250x33' : 'W200x27'),
  hatched: [{ i: 1, j: 1, angle: 45 }],
  secondaries: 2,
  notes: ['1. DIMENSIONS IN MILLIMETRES.', '2. TOP OF STEEL +6.450 UNLESS NOTED.'],
};

/** Sheet 4: an unchanged framing plan. */
function framingSheet(): string {
  const c = new Canvas();
  const inner = frame(c, SHEET);
  const t = tb(4);
  const lift = titleBlockHeight(t) + 6;
  const box: Box = { x: inner.x + 4, y: inner.y + lift, w: inner.w - 8, h: inner.h - lift - 4 };
  framingPlan(c, box, FRAMING);
  titleBlock(c, SHEET, t);
  return c.toString();
}

const pageOf = (content: string): PageSpec => ({ ...pagePt(SHEET), content });

/** Sheet 5's re-plot: Rev B's whole sheet moved by this much (mm, x right, y up). */
const REPLOT: [number, number] = [3.7, -2.1];

/** Sheet 5: sheet 2 again; in Rev B plotted from another origin. */
function replotSheet(rev: Rev): string {
  const content = scheduleSheet(rev, true, 5).content;
  if (rev === 'A') return content;
  return `q 1 0 0 1 ${(REPLOT[0] * MM).toFixed(3)} ${(REPLOT[1] * MM).toFixed(3)} cm\n${content}\nQ`;
}

/** Seeds of pair 20, per sheet (sheets 3 and 4 have none; sheet 5's are on B's moved sheet). */
export function smallMarkSeeds(): Seed[][] {
  const curves = scheduleSheet('B', true).seeds;
  const dx = REPLOT[0] * MM;
  const dy = -REPLOT[1] * MM;
  const moved = curves.map((s) => ({
    ...s,
    box: [s.box[0] + dx, s.box[1] + dy, s.box[2] + dx, s.box[3] + dy] as Seed['box'],
  }));
  return [scheduleSheet('B', false).seeds, curves, [], [], moved];
}

/** The note line of pair 20's sheets 1 and 2 in B's displayed page (pt). */
export function smallMarkNote(): [number, number, number, number] {
  const h = 3.5;
  return toPt(SHEET, [32, 240 - 0.5 * h, 200, 240 + 1.5 * h]);
}

export function pair20(): PairFiles {
  const build = (rev: Rev): Uint8Array => {
    const doc = new Doc();
    doc.addPage(pageOf(scheduleSheet(rev, false).content));
    doc.addPage(pageOf(scheduleSheet(rev, true).content));
    doc.addPage(pageOf(denseSheet()));
    doc.addPage(pageOf(framingSheet()));
    doc.addPage(pageOf(replotSheet(rev)));
    return doc.finish(
      info('PS-500 pipe support schedule', '20', rev === 'A' ? DATE_A : DATE_B),
      `pair20-${rev}`,
    );
  };
  return {
    old: build('A'),
    new: build('B'),
    facts: { seeds: String(smallMarkSeeds().flat().length) },
  };
}

// --- Pair 21: the same schedule as a scan ---------------------------------

/** Scan resolution and the new revision's misplacement (degrees, mm). */
const SCAN_DPI = 200;
const SCAN_TURN = 0.15;
const SCAN_SHIFT: [number, number] = [1.6, -1.1];

/** Where a point of pair 20's sheet 2 (B's displayed page, pt) lands on pair 21's new scan. */
export function onNewScan(x: number, y: number): [number, number] {
  const rad = (SCAN_TURN * Math.PI) / 180;
  const cx = (SHEET.w / 2) * MM;
  const cy = (SHEET.h / 2) * MM;
  // Displayed space is y down: the turn is clockwise there, the shift's y flips.
  const dx = x - cx;
  const dy = y - cy;
  return [
    cx + dx * Math.cos(rad) + dy * Math.sin(rad) + SCAN_SHIFT[0] * MM,
    cy - dx * Math.sin(rad) + dy * Math.cos(rad) - SCAN_SHIFT[1] * MM,
  ];
}

interface Stroke {
  /** Polyline in mm, y up. */
  pts: [number, number][];
  /** Pen in mm. */
  w: number;
}

/**
 * The strokes and white fills of a content stream this generator wrote (m, l,
 * re, h, w, S, f, g, q, Q and colour operators; no transforms are used).
 */
function strokesOf(content: string): {
  strokes: Stroke[];
  wipes: [number, number, number, number][];
} {
  const strokes: Stroke[] = [];
  const wipes: [number, number, number, number][] = [];
  const stack: number[] = [];
  let lw = 1;
  let path: [number, number][][] = [];
  let rects: [number, number, number, number][] = [];
  const nums: number[] = [];
  for (const tok of content.split(/\s+/)) {
    if (!tok) continue;
    const v = Number(tok);
    if (!Number.isNaN(v) && /^[-+.\d]/.test(tok)) {
      nums.push(v);
      continue;
    }
    const n = (i: number): number => (nums[nums.length - i] ?? 0) / MM;
    switch (tok) {
      case 'w':
        lw = n(1);
        break;
      case 'q':
        stack.push(lw);
        break;
      case 'Q':
        lw = stack.pop() ?? lw;
        break;
      case 'm':
        path.push([[n(2), n(1)]]);
        break;
      case 'l':
        path[path.length - 1]?.push([n(2), n(1)]);
        break;
      case 'h': {
        const sub = path[path.length - 1];
        if (sub?.[0]) sub.push(sub[0]);
        break;
      }
      case 're': {
        const [x, y, w, h] = [n(4), n(3), n(2), n(1)];
        rects.push([x, y, w, h]);
        path.push([
          [x, y],
          [x + w, y],
          [x + w, y + h],
          [x, y + h],
          [x, y],
        ]);
        break;
      }
      case 'S':
        for (const pts of path) strokes.push({ pts, w: lw });
        path = [];
        rects = [];
        break;
      case 'f':
        // Only the title block's white wipeout is filled.
        wipes.push(...rects);
        path = [];
        rects = [];
        break;
      default:
        break;
    }
    nums.length = 0;
  }
  return { strokes, wipes };
}

/** Rasterises strokes to a 1-bit page (1 = paper), through a placement (turn about the centre, shift). */
function scanOf(
  content: string,
  seed: number,
  turn: number,
  shift: [number, number],
): { data: Uint8Array; w: number; h: number } {
  const k = SCAN_DPI / 25.4;
  const W = Math.round(SHEET.w * k);
  const H = Math.round(SHEET.h * k);
  const ink = new Uint8Array(W * H);
  const { strokes } = strokesOf(content);
  const rad = (turn * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cx = SHEET.w / 2;
  const cy = SHEET.h / 2;
  const place = ([x, y]: [number, number]): [number, number] => {
    const dx = x - cx;
    const dy = y - cy;
    return [
      (cx + dx * cos - dy * sin + shift[0]) * k,
      (SHEET.h - (cy + dx * sin + dy * cos + shift[1])) * k,
    ];
  };
  for (const s of strokes) {
    // A scanner sees at least a pixel's worth of any line.
    const r = Math.max(0.6, (s.w * k) / 2);
    for (let i = 1; i < s.pts.length; i++) {
      const p = s.pts[i - 1];
      const q = s.pts[i];
      if (!p || !q) continue;
      const [ax, ay] = place(p);
      const [bx, by] = place(q);
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - r - 1));
      const x1 = Math.min(W - 1, Math.ceil(Math.max(ax, bx) + r + 1));
      const y0 = Math.max(0, Math.floor(Math.min(ay, by) - r - 1));
      const y1 = Math.min(H - 1, Math.ceil(Math.max(ay, by) + r + 1));
      const vx = bx - ax;
      const vy = by - ay;
      const len2 = vx * vx + vy * vy;
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5 - ax;
          const py = y + 0.5 - ay;
          const t = len2 > 0 ? Math.max(0, Math.min(1, (px * vx + py * vy) / len2)) : 0;
          const ex = px - t * vx;
          const ey = py - t * vy;
          if (ex * ex + ey * ey <= r * r) ink[y * W + x] = 1;
        }
    }
  }
  // Scanner noise: specks on the paper and a few dropouts in the ink.
  const rand = rng(seed);
  const specks = Math.round(W * H * 4e-5);
  for (let i = 0; i < specks; i++) {
    const x = Math.floor(rand() * (W - 2));
    const y = Math.floor(rand() * (H - 2));
    const big = rand() < 0.3;
    ink[y * W + x] = 1;
    if (big) ink[y * W + x + 1] = 1;
  }
  for (let i = 0; i < specks; i++) {
    const at = Math.floor(rand() * W * H);
    if (ink[at] && rand() < 0.5) ink[at] = 0;
  }
  // 1-bit rows, 1 = white.
  const stride = Math.ceil(W / 8);
  const data = new Uint8Array(stride * H).fill(0xff);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (ink[y * W + x]) {
        const byte = y * stride + (x >> 3);
        data[byte] = (data[byte] ?? 0) & ~(0x80 >> (x & 7));
      }
  return { data, w: W, h: H };
}

export function pair21(): PairFiles {
  const build = (rev: Rev): Uint8Array => {
    const content = scheduleSheet(rev, true).content;
    const scan =
      rev === 'A' ? scanOf(content, 2101, 0, [0, 0]) : scanOf(content, 2102, SCAN_TURN, SCAN_SHIFT);
    const doc = new Doc();
    const img = doc.w.add({
      dict: `<< /Type /XObject /Subtype /Image /Width ${String(scan.w)} /Height ${String(scan.h)} /ColorSpace /DeviceGray /BitsPerComponent 1 >>`,
      stream: scan.data,
    });
    const { width, height } = pagePt(SHEET);
    doc.addPage({
      width,
      height,
      content: `q ${width.toFixed(3)} 0 0 ${height.toFixed(3)} 0 0 cm /Im0 Do Q`,
      extraResources: `/XObject << /Im0 ${String(img)} 0 R >>`,
    });
    return doc.finish(
      info('PS-500 pipe support schedule (scan)', '21', rev === 'A' ? DATE_A : DATE_B),
      `pair21-${rev}`,
    );
  };
  return {
    old: build('A'),
    new: build('B'),
    facts: { dpi: String(SCAN_DPI), turn: String(SCAN_TURN), shift: SCAN_SHIFT.join(' / ') },
  };
}
