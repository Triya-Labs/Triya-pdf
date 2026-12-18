/* eslint-disable @typescript-eslint/no-non-null-assertion -- spike code: pack entries known to exist */
// Spike S38 (M16-03, D-98): the owner pack, four self-made files (rule 13)
// built with the app's own engine and saved with Ctrl+S (incremental):
//
//   S38_1_stamps          vector stamps of every layout, shape, border and symbol, two
//                         fonts, one placed larger; page 2: values changed after a save
//   S38_2_picture_stamps  PNG with see-through parts, JPG, a PDF page, a page area as a
//                         300 dpi picture and as a vector copy
//   S38_3_sixty_sheets    one stamp on 60 sheets of mixed sizes, turned and cropped pages,
//                         one shared drawing; then one moved and two values changed
//   S38_4_markup_order    the same overlapping markups twice, page 2 after Arrange
import { PdfAnnotationSubtype } from '@embedpdf/models';
import { Doc, num } from '../../e2e/fixtures/comparison-corpus/pdf.ts';
import { winAnsi } from '../../e2e/fixtures/comparison-corpus/fonts.ts';
import { placeNotePopup } from '../../src/workers/render/notePopups.ts';
import type { Engine } from '../s34-measure-markups/engine.ts';
import { Session, type SaveResult } from '../s36-page-content/session.ts';
import { iconName, type StampDesign, type Values } from './design.ts';
import { mm, type Box } from './geometry.ts';
import { annotOrder, arrange, type Arrange } from './order.ts';
import {
  allText,
  areaPicture,
  areaVector,
  lastTrim,
  jpg,
  placePicture,
  png,
  seal,
  sitePhoto,
  vectorSealPdf,
} from './pictures.ts';
import {
  AUTHOR,
  changeValues,
  pageAnnots,
  placeOnPages,
  placeStamp,
  stagePageData,
  WHEN,
  writeIconNames,
  type Placed,
  type Spread,
} from './place.ts';

export const A4 = { w: 595.28, h: 841.89 };
export const A3 = { w: 1190.55, h: 841.89 };
export const FILES = {
  stamps: 'S38_1_stamps.pdf',
  pictures: 'S38_2_picture_stamps.pdf',
  sheets: 'S38_3_sixty_sheets.pdf',
  order: 'S38_4_markup_order.pdf',
} as const;

export interface Pack {
  file: string;
  bytes: Uint8Array;
  saves: (SaveResult & { name: string })[];
  notes: Record<string, unknown>;
}

export const INFO = {
  author: 'Triya PDF spike S38',
  subject: 'Self-made test file for the M16 owner pack',
  creationDate: 'D:20261218120000Z',
  modDate: 'D:20261218120000Z',
};
const FOOT = 'Triya PDF spike S38 (M16-03) - self-made test file - stamps drawn by Triya PDF';

// ------------------------------------------------------------- page text

class Text {
  readonly ops: string[] = [];
  at(x: number, y: number, s: string, size = 10, bold = false, grey = 0): this {
    this.ops.push(
      `BT /${bold ? 'F2' : 'F1'} ${num(size)} Tf ${num(grey)} g ${num(x)} ${num(y)} Td ${winAnsi(s)} Tj ET`,
    );
    return this;
  }
  head(title: string, lines: string[], top = A4.h, width = A4.w): this {
    this.at(48, top - 60, title, 17, true);
    lines.forEach((l, i) => this.at(48, top - 84 - i * 13, l, 9.5, false, 0.25));
    const y = top - 92 - lines.length * 13;
    this.ops.push(`q 0.8 G 0.5 w 48 ${num(y)} m ${num(width - 48)} ${num(y)} l S Q`);
    return this;
  }
  /** A dashed outline (an area the page points at). */
  dashed(r: Box, grey = 0.5): this {
    this.ops.push(
      `q ${num(grey)} G 0.8 w [4 3] 0 d ${num(r[0])} ${num(r[1])} ${num(r[2] - r[0])} ${num(r[3] - r[1])} re S Q`,
    );
    return this;
  }
  raw(ops: string): this {
    this.ops.push(ops);
    return this;
  }
  toString(): string {
    return this.ops.join('\n');
  }
}

// --------------------------------------------------------------- stamps

const GREEN = '#15803d';
const RED = '#b91c1c';
const BLUE = '#1d4ed8';
const AMBER = '#b45309';
const GREY = '#475569';
const word = (title: string, color: string, more: Partial<StampDesign> = {}): StampDesign => ({
  layout: 'word',
  title,
  shape: 'rounded',
  border: 'single',
  color,
  titleFont: 'inter',
  bodyFont: 'barlowcondensed',
  ...more,
});

export const DESIGNS = {
  approved: word('Approved', GREEN, { symbol: 'tick', values: '{reviewer} · {date}' }),
  rejected: word('Rejected', RED, { symbol: 'cross', shape: 'rectangle', border: 'double' }),
  ifc: word('Issued for Construction', BLUE, {
    symbol: 'arrow',
    border: 'heavy',
    subtitle: 'Rev {revision} · {date}',
  }),
  hold: word('Hold Point', AMBER, {
    symbol: 'warning',
    shape: 'oval',
    border: 'dashed',
    subtitle: 'निरीक्षण बिंदु · {date}',
  }),
  confidential: word('Confidential', GREY, { symbol: 'lock', shape: 'none' }),
  info: word('For Information', BLUE, { symbol: 'information' }),
  final: word('Final', GREEN, { symbol: 'star' }),
  void: word('Void', RED, {
    shape: 'rectangle',
    border: 'double',
    titleFont: 'tinos',
    bodyFont: 'tinos',
  }),
  checked: {
    layout: 'signoff',
    title: 'Checked by',
    rows: [
      { label: 'Name', cells: ['{reviewer}'] },
      { label: 'Date', cells: ['{date}'] },
      { label: 'Signature', cells: [''] },
    ],
    shape: 'rounded',
    border: 'single',
    symbol: 'tick',
    color: BLUE,
    titleFont: 'inter',
    bodyFont: 'barlowcondensed',
  },
  pca: {
    layout: 'signoff',
    title: 'Prepared / Checked / Approved',
    rows: [
      { label: 'Prepared', cells: ['{Prepared by}', '{date}'] },
      { label: 'Checked', cells: ['{Checked by}', ''] },
      { label: 'Approved', cells: ['', ''] },
    ],
    shape: 'rectangle',
    border: 'single',
    color: GREY,
    titleFont: 'inter',
    bodyFont: 'barlowcondensed',
  },
  received: {
    layout: 'date',
    title: 'Received',
    date: '{date}',
    time: '{time}',
    shape: 'rounded',
    border: 'double',
    symbol: 'clock',
    color: BLUE,
    titleFont: 'inter',
    bodyFont: 'barlowcondensed',
  },
  date: {
    layout: 'date',
    title: '',
    date: '{date}',
    shape: 'rectangle',
    border: 'single',
    color: GREY,
    titleFont: 'inter',
    bodyFont: 'barlowcondensed',
  },
} satisfies Record<string, StampDesign>;

export const VALUES: Values = {
  reviewer: 'S. Patil',
  date: '18 Dec 2026',
  time: '15:00',
  revision: 'C',
  'Prepared by': 'A. Kumar',
  'Checked by': 'S. Patil',
};
export const LATER: Values = {
  ...VALUES,
  reviewer: 'R. Mehta',
  date: '19 Dec 2026',
  time: '10:15',
};

/** What each stamp on page 1 is, for its caption and the checklist. */
const PAGE1: { key: keyof typeof DESIGNS; note: string; scale?: number }[] = [
  { key: 'approved', note: 'Word, rounded, tick, values in the second font' },
  { key: 'rejected', note: 'Word, rectangle, double border, cross' },
  { key: 'ifc', note: 'Word, heavy border, arrow, subtitle with revision and date' },
  { key: 'hold', note: 'Word, oval, dashed, warning, a Hindi subtitle' },
  { key: 'confidential', note: 'Word, no shape, lock' },
  { key: 'info', note: 'Word, information symbol' },
  { key: 'final', note: 'Word, star' },
  { key: 'void', note: 'Restyled classic: a serif font (Tinos)' },
  { key: 'checked', note: 'Sign-off: name, date, a blank to sign in' },
  { key: 'received', note: 'Date: caption, date, time, clock' },
  { key: 'pca', note: 'Sign-off: three rows of a name and a date' },
  { key: 'date', note: 'Date alone, rectangle' },
  { key: 'approved', note: 'The first stamp placed at 150 % (dragged larger)', scale: 1.5 },
];

/** Positions of page 1's stamps (bottom left, user space), filled by the builder. */
function grid(
  sizes: { w: number; h: number }[],
  top: number,
): { x: number; y: number; caption: [number, number] }[] {
  const out: { x: number; y: number; caption: [number, number] }[] = [];
  const colX = [48, 318];
  let y = top;
  let i = 0;
  while (i < sizes.length) {
    const a = sizes[i]!;
    const b = sizes[i + 1];
    // Two in a row when both fit in their column, else one alone.
    const pair = b !== undefined && a.w <= 262 && b.w <= 240;
    const rowH = Math.max(a.h, pair ? b.h : 0);
    const base = y - 14 - rowH;
    out.push({ x: colX[0]!, y: base + (rowH - a.h), caption: [colX[0]!, y - 9] });
    if (pair) out.push({ x: colX[1]!, y: base + (rowH - b.h), caption: [colX[1]!, y - 9] });
    y = base - 12;
    i += pair ? 2 : 1;
  }
  return out;
}

// ------------------------------------------------------------- 1 stamps

export async function packStamps(e: Engine): Promise<Pack & { placed: Placed[] }> {
  const { drawStamp } = await import('./draw.ts');
  const { fill } = await import('./design.ts');
  // Sizes first (the page text names each stamp above it).
  const sizes = await Promise.all(
    PAGE1.map(async (p) => {
      const d = await drawStamp(e, fill(DESIGNS[p.key], VALUES));
      return { w: d.width * (p.scale ?? 1), h: d.height * (p.scale ?? 1) };
    }),
  );
  const top = A4.h - 128;
  const spots = grid(sizes, top);
  const t1 = new Text().head('S38 - 1  Vector stamps', [
    'Every stamp is a standard stamp with its own vector drawing, in fonts that ship with Triya PDF.',
    'Zoom in: edges and text stay sharp. Move, resize and turn a few, then save a copy and send it back.',
  ]);
  spots.forEach((s, i) => t1.at(s.caption[0], s.caption[1], PAGE1[i]!.note, 7, false, 0.45));
  t1.at(48, 30, FOOT, 7, false, 0.5);
  const t2 = new Text().head('S38 - 1  Page 2: values changed later', [
    'These three were saved with S. Patil, 18 Dec 2026, then their values were changed in Triya PDF',
    'to R. Mehta, 19 Dec 2026 and saved again. Only their own drawings were written the second time.',
    'Checked by was placed at 120 % first: it is drawn again at its own size.',
  ]);
  t2.at(48, 30, FOOT, 7, false, 0.5);
  const doc = new Doc();
  doc.addPage({ width: A4.w, height: A4.h, content: t1.toString() });
  doc.addPage({ width: A4.w, height: A4.h, content: t2.toString() });
  const s = await Session.open(e, doc.finish({ title: 'S38 vector stamps', ...INFO }, 's38-1'));
  const placed: Placed[] = [];
  for (const [i, p] of PAGE1.entries()) {
    const at = spots[i]!;
    placed.push(
      await placeStamp(
        s,
        0,
        `s38-1-${String(i + 1).padStart(2, '0')}`,
        DESIGNS[p.key],
        VALUES,
        at,
        p.scale ?? 1,
      ),
    );
  }
  // Page 2: three stamps, saved, then their values changed and saved again.
  const p2: Placed[] = [
    await placeStamp(s, 1, 's38-1-v1', DESIGNS.approved, VALUES, { x: 60, y: A4.h - 260 }),
    await placeStamp(s, 1, 's38-1-v2', DESIGNS.checked, VALUES, { x: 60, y: A4.h - 400 }, 1.2),
    await placeStamp(s, 1, 's38-1-v3', DESIGNS.received, VALUES, { x: 330, y: A4.h - 400 }),
  ];
  await stagePageData(s, 0, placed);
  await stagePageData(s, 1, p2);
  const names = (list: Placed[]) => list.map((p) => ({ ...p, name: iconName(p.design) }));
  writeIconNames(s, names([...placed, ...p2]));
  const first = await s.save();
  const changed: Placed[] = [];
  const ms: number[] = [];
  for (const p of p2) {
    const c = await changeValues(s, p, LATER);
    changed.push(c.placed);
    ms.push(c.ms);
  }
  await stagePageData(s, 1, changed);
  const second = await s.save();
  await s.close();
  return {
    file: FILES.stamps,
    bytes: second.bytes,
    saves: [
      { ...first, name: 'placed (16 stamps)' },
      { ...second, name: 'three values changed' },
    ],
    notes: {
      placeMs: placed.map((p) => Math.round(p.ms)),
      changeMs: ms.map(Math.round),
      fontBytes: placed.map((p) => p.fontBytes),
    },
    placed: [...placed, ...changed],
  };
}

// ------------------------------------------------------------- 2 pictures

/** A self-made detail drawing (page 2 of the pictures file): fine lines, hatching, small text. */
function detailDrawing(t: Text): Box {
  const ops: string[] = ['q 0 G 0.35 w'];
  const x0 = 70;
  const y0 = 300;
  // A flange: two circles of bolts, a bore, centre lines, hatching, dimensions.
  const cx = x0 + 160;
  const cy = y0 + 170;
  const circle = (r: number, x = cx, y = cy): string => {
    const k = 0.5523 * r;
    return `${num(x + r)} ${num(y)} m ${num(x + r)} ${num(y + k)} ${num(x + k)} ${num(y + r)} ${num(x)} ${num(y + r)} c ${num(x - k)} ${num(y + r)} ${num(x - r)} ${num(y + k)} ${num(x - r)} ${num(y)} c ${num(x - r)} ${num(y - k)} ${num(x - k)} ${num(y - r)} ${num(x)} ${num(y - r)} c ${num(x + k)} ${num(y - r)} ${num(x + r)} ${num(y - k)} ${num(x + r)} ${num(y)} c h S`;
  };
  ops.push('0.8 w', circle(120), circle(48), '0.35 w', circle(40));
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    ops.push(circle(7, cx + 88 * Math.cos(a), cy + 88 * Math.sin(a)));
  }
  ops.push('[6 2 1 2] 0 d 0.25 w');
  ops.push(`${num(cx - 135)} ${num(cy)} m ${num(cx + 135)} ${num(cy)} l S`);
  ops.push(`${num(cx)} ${num(cy - 135)} m ${num(cx)} ${num(cy + 135)} l S`);
  ops.push(circle(88), '[] 0 d');
  for (let i = -40; i <= 40; i += 4)
    ops.push(`${num(cx + i)} ${num(cy - 40)} m ${num(cx + i + 8)} ${num(cy - 32)} l S`);
  ops.push('Q');
  t.raw(ops.join('\n'));
  t.at(cx + 70, cy + 128, 'PCD 176', 6.5, false, 0.1);
  t.at(cx + 96, cy - 100, '12 x M12 holes', 6.5, false, 0.1);
  t.at(cx - 150, cy + 112, 'BORE 80 H7', 6.5, false, 0.1);
  t.at(cx + 16, cy - 128, 'Ra 1.6', 5.5, false, 0.1);
  t.at(x0, y0 - 20, 'FLANGE DN150 PN16 - DETAIL A (self-made drawing)', 8, true, 0.1);
  // The area copied as stamps: the top right quarter of the flange.
  const area: Box = [cx + 10, cy + 10, cx + 150, cy + 135];
  t.dashed([area[0] - 1, area[1] - 1, area[2] + 1, area[3] + 1], 0.4);
  t.at(area[0], area[3] + 5, 'Area copied on page 1', 7, false, 0.35);
  return area;
}

export async function packPictures(e: Engine): Promise<Pack> {
  const t1 = new Text().head('S38 - 2  Picture stamps', [
    'A PNG with see-through parts, a JPG photo and a PDF page, as Image Stamp places them today, and',
    'an area of page 2 copied two ways: a 300 dpi picture and a vector copy. Zoom in to 800 % on both.',
  ]);
  const cap: [number, number, string][] = [
    [48, 690, 'PNG with see-through corners and ring gaps (soft mask)'],
    [318, 690, 'JPG photo (no transparency)'],
    [48, 470, 'A PDF page as a stamp (vector)'],
    [48, 260, 'Page area as a 300 dpi picture'],
    [318, 260, 'Page area as a vector copy'],
  ];
  for (const [x, y, s] of cap) t1.at(x, y, s, 7.5, false, 0.4);
  t1.at(48, 30, FOOT, 7, false, 0.5);
  const t2 = new Text().head('S38 - 2  Page 2: the source drawing', [
    'The dashed box is the area copied on page 1.',
  ]);
  const area = detailDrawing(t2);
  t2.at(48, 30, FOOT, 7, false, 0.5);
  const doc = new Doc();
  doc.addPage({ width: A4.w, height: A4.h, content: t1.toString() });
  doc.addPage({ width: A4.w, height: A4.h, content: t2.toString() });
  const s = await Session.open(e, doc.finish({ title: 'S38 picture stamps', ...INFO }, 's38-2'));
  const sealPng = await png(seal());
  const photoJpg = await jpg(sitePhoto());
  const sealPdf = vectorSealPdf();
  const pic = await areaPicture(e, s.doc.id, 1, area, 300);
  // The page area as a vector copy: the whole page clipped, and the same with the objects
  // wholly outside the area taken out (what a stamp should carry).
  const whole = areaVector(e, s.doc.id, 1, area, false);
  const vec = areaVector(e, s.doc.id, 1, area, true);
  const trim = lastTrim;
  const aw = 200;
  const ah = (aw * (area[3] - area[1])) / (area[2] - area[0]);
  await placePicture(s, 0, 's38-2-png', sealPng, [60, 520, 220, 680], 'Site office seal (PNG)');
  await placePicture(s, 0, 's38-2-jpg', photoJpg, [318, 572, 498, 692 - 12], 'Site photo (JPG)');
  await placePicture(s, 0, 's38-2-pdf', sealPdf, [60, 300, 220, 460], 'Site office seal (PDF)');
  await placePicture(
    s,
    0,
    's38-2-area-png',
    pic.png,
    [48, 250 - ah, 48 + aw, 250],
    'Detail A (picture)',
  );
  await placePicture(
    s,
    0,
    's38-2-area-pdf',
    vec,
    [318, 250 - ah, 318 + aw, 250],
    'Detail A (vector)',
  );
  const saved = await s.save();
  // Each source's cost in the file: placed alone on a blank page and saved.
  const alone: Record<string, number> = {};
  for (const [name, data] of [
    ['png', sealPng],
    ['jpg', photoJpg],
    ['pdf', sealPdf],
    ['area-picture-300dpi', pic.png],
    ['area-vector', vec],
  ] as const) {
    const d = new Doc();
    d.addPage({ width: A4.w, height: A4.h, content: '' });
    const one = await Session.open(e, d.finish({ title: 'x', ...INFO }, `s38-2-${name}`));
    await placePicture(one, 0, `x-${name}`, data, [100, 100, 300, 300], name);
    alone[name] = (await one.save()).tail;
    await one.close();
  }
  await s.close();
  return {
    file: FILES.pictures,
    bytes: saved.bytes,
    saves: [{ ...saved, name: 'five picture stamps' }],
    notes: {
      sourceBytes: {
        png: sealPng.length,
        jpg: photoJpg.length,
        pdf: sealPdf.length,
        areaPicture: pic.png.length,
        areaPicturePixels: `${String(pic.width)} x ${String(pic.height)}`,
        areaVector: vec.length,
        areaVectorWholePage: whole.length,
      },
      areaVectorTrim: trim,
      // Text outside the area still inside the copy (hidden by the box, found by search/extract).
      hiddenTitleInWholeCopy: allText(e, whole).includes('FLANGE'),
      hiddenTitleInTrimmedCopy: allText(e, vec).includes('FLANGE'),
      fileTailAlone: alone,
    },
  };
}

// ------------------------------------------------------------- 3 sixty sheets

export interface SheetKind {
  w: number;
  h: number;
  rotate?: number;
  crop?: Box;
  label: string;
}

/** Sheet n (1-based): A3 landscape, with A4 landscape, turned and cropped sheets among them. */
export function sheetKind(n: number): SheetKind {
  if (n >= 21 && n <= 25) return { w: 841.89, h: 595.28, label: 'A4 landscape' };
  if (n >= 31 && n <= 35)
    return { w: A3.h, h: A3.w, rotate: 90, label: 'A3 portrait media turned 90 degrees' };
  if (n >= 41 && n <= 45)
    return { w: A3.w, h: A3.h, crop: [40, 30, A3.w - 25, A3.h - 40], label: 'A3 with a crop box' };
  return { w: A3.w, h: A3.h, label: 'A3 landscape' };
}

/** A sheet as the reader sees it: border, grid of lines, title block bottom right. */
function sheetContent(n: number, k: SheetKind): string {
  // Everything is drawn in the displayed frame (origin bottom left of what the reader sees).
  // A page turned 90 degrees clockwise shows user point (x, y) at (y, w - x), so the frame
  // maps back with x = w - v, y = u. A cropped page starts at its crop box corner.
  const turned = k.rotate === 90;
  const [cx0, cy0, cx1, cy1] = k.crop ?? [0, 0, k.w, k.h];
  const w = turned ? k.h : cx1 - cx0;
  const h = turned ? k.w : cy1 - cy0;
  const ops: string[] = [
    turned ? `q 0 1 -1 0 ${num(k.w)} 0 cm` : `q 1 0 0 1 ${num(cx0)} ${num(cy0)} cm`,
  ];
  const m = mm(10);
  ops.push(`0 G 1.2 w ${num(m)} ${num(m)} ${num(w - 2 * m)} ${num(h - 2 * m)} re S`);
  const tbW = mm(170);
  const tbH = mm(50);
  const tx = w - m - tbW;
  const ty = m;
  ops.push(`0.8 w ${num(tx)} ${num(ty)} ${num(tbW)} ${num(tbH)} re S`);
  ops.push(`0.5 w ${num(tx)} ${num(ty + tbH / 2)} m ${num(tx + tbW)} ${num(ty + tbH / 2)} l S`);
  ops.push(`${num(tx + tbW * 0.6)} ${num(ty)} m ${num(tx + tbW * 0.6)} ${num(ty + tbH)} l S`);
  // A light grid standing in for a drawing.
  ops.push('0.75 G 0.3 w');
  for (let x = m + 40; x < w - m - 10; x += 60)
    ops.push(`${num(x)} ${num(tbH + m + 20)} m ${num(x)} ${num(h - m - 20)} l S`);
  for (let y = tbH + m + 40; y < h - m - 10; y += 60)
    ops.push(`${num(m + 20)} ${num(y)} m ${num(w - m - 20)} ${num(y)} l S`);
  const sheet = `S-${String(100 + n)}`;
  const text = (x: number, y: number, s: string, size: number, bold = false): string =>
    `BT /${bold ? 'F2' : 'F1'} ${num(size)} Tf 0 g ${num(x)} ${num(y)} Td ${winAnsi(s)} Tj ET`;
  ops.push(text(tx + 10, ty + tbH * 0.62, `Sheet ${sheet}  (${String(n)} of 60)`, 14, true));
  ops.push(text(tx + 10, ty + 12, k.label, 9));
  ops.push(text(tx + tbW * 0.6 + 10, ty + tbH * 0.62, 'Triya Project 7', 9, true));
  ops.push(text(tx + tbW * 0.6 + 10, ty + 12, 'Self-made sheet', 8));
  ops.push(
    text(
      m + 20,
      h - m - 30,
      `Stamp check sheet ${sheet}: the stamp sits above the title block.`,
      12,
      true,
    ),
  );
  ops.push('Q');
  return ops.join('\n');
}

export async function packSheets(
  e: Engine,
): Promise<Pack & { spread: Spread; moved: { page: number }; changed: number[] }> {
  const doc = new Doc();
  for (let n = 1; n <= 60; n++) {
    const k = sheetKind(n);
    doc.addPage({
      width: k.w,
      height: k.h,
      content: sheetContent(n, k),
      ...(k.rotate ? { rotate: k.rotate } : {}),
      ...(k.crop ? { extra: `/CropBox [${k.crop.map(num).join(' ')}]` } : {}),
    });
  }
  const s = await Session.open(e, doc.finish({ title: 'S38 sixty sheets', ...INFO }, 's38-3'));
  const pages = Array.from({ length: 60 }, (_, i) => i);
  // Above the title block: 10 mm border + 50 mm block + 6 mm, 12 mm from the right.
  const spread = await placeOnPages(
    s,
    pages,
    DESIGNS.ifc,
    VALUES,
    'bottom-right',
    { x: mm(12), y: mm(66) },
    'wrapped',
    's38-3',
  );
  const placedSave = await s.save();
  const placedOn = (i: number, rect = spread.rects[i]!): Placed => ({
    id: spread.ids[i]!,
    page: i,
    rect,
    design: DESIGNS.ifc,
    entry: { template: DESIGNS.ifc, values: VALUES, rect },
    fontBytes: 0,
    ms: 0,
  });
  // Sheet 5: moved and made larger through EmbedPDF (as a drag in Triya PDF does); its
  // Triya data follows the new box (/Rc), as the app's move does.
  const pg = s.doc.pages[4]!;
  const anns = await pageAnnots(e, s.doc, pg);
  const a = anns.find((x) => x.id === spread.ids[4])!;
  const next = {
    ...a,
    rect: {
      origin: { x: a.rect.origin.x - 420, y: a.rect.origin.y - 300 },
      size: { width: a.rect.size.width * 1.4, height: a.rect.size.height * 1.4 },
    },
  };
  const args: unknown[] = [s.doc, pg, next];
  await (
    e.native.updatePageAnnotation.bind(e.native) as (...x: unknown[]) => {
      toPromise(): Promise<unknown>;
    }
  )(...args).toPromise();
  e.tracker.recordMutation('updatePageAnnotation', args);
  const H = pg.size.height;
  const { origin: o, size: z } = next.rect;
  await stagePageData(s, 4, [placedOn(4, [o.x, H - o.y - z.height, o.x + z.width, H - o.y])]);
  // Sheets 7 and 33 (turned): values changed to revision D, each drawn again on its own.
  const changed = [6, 32];
  for (const i of changed) {
    const k = sheetKind(i + 1);
    const later = { ...VALUES, revision: 'D', date: '19 Dec 2026' };
    const c = await changeValues(s, placedOn(i), later, k.rotate ?? 0);
    await stagePageData(s, i, [c.placed]);
  }
  // EmbedPDF wrote /Name /Custom on the updated ones: the app's /Name key is staged (sticky).
  writeIconNames(
    s,
    [4, ...changed].map((i) => ({ id: spread.ids[i]!, page: i, name: iconName(DESIGNS.ifc) })),
  );
  const changedSave = await s.save();
  await s.close();
  return {
    file: FILES.sheets,
    bytes: changedSave.bytes,
    saves: [
      { ...placedSave, name: '60 stamps placed (one shared drawing)' },
      { ...changedSave, name: 'sheet 5 moved, sheets 7 and 33 values changed' },
    ],
    notes: { spreadMs: spread.ms, objects: spread.objects },
    spread,
    moved: { page: 4 },
    changed,
  };
}

// ------------------------------------------------------------- 4 markup order

/** The cluster each page holds, bottom to top as drawn: id, label. */
export const ORDER_SET = [
  ['sq', '1 Red square'],
  ['st', '2 Stamp APPROVED'],
  ['ink', '3 Blue ink'],
  ['ft', '4 Text box'],
  ['ci', '5 Yellow circle'],
  ['note', '6 Sticky note (pop-up open)'],
] as const;

/** Page 2's Arrange commands, in order. */
export const ORDER_STEPS: [string, Arrange][] = [
  ['sq', 'front'],
  ['st', 'back'],
  ['note', 'back'],
  ['ci', 'backward'],
  ['ink', 'forward'],
];

export async function packOrder(e: Engine): Promise<Pack & { before: string[]; after: string[] }> {
  const lines = (title: string, extra: string[]) =>
    new Text().head(title, [
      "Six markups overlap. Later in the page's list = drawn on top.",
      ...extra,
    ]);
  const t1 = lines('S38 - 4  Markup order: as drawn', [
    'Bottom to top: 1 red square, 2 stamp, 3 blue ink, 4 text box, 5 yellow circle, 6 sticky note.',
  ]);
  const t2 = lines('S38 - 4  Page 2: after Arrange', [
    'Bring to Front 1, Send to Back 2, Send to Back 6, Send Backward 5, Bring Forward 3.',
    'Bottom to top now: 6 note, 2 stamp, 5 circle, 3 ink, 4 text box, 1 red square.',
  ]);
  for (const t of [t1, t2]) t.at(48, 30, FOOT, 7, false, 0.5);
  const doc = new Doc();
  doc.addPage({ width: A4.w, height: A4.h, content: t1.toString() });
  doc.addPage({ width: A4.w, height: A4.h, content: t2.toString() });
  const s = await Session.open(e, doc.finish({ title: 'S38 markup order', ...INFO }, 's38-4'));
  for (const page of [0, 1]) {
    const pg = s.doc.pages[page]!;
    const id = (k: string) => `s38-4-${String(page + 1)}-${k}`;
    const H = pg.size.height;
    // EmbedPDF's device rects (top-left origin): the cluster in the middle of the page.
    const R = (x: number, y: number, w: number, h: number) => ({
      origin: { x, y: H - y - h },
      size: { width: w, height: h },
    });
    const base = { pageIndex: page, flags: ['print'], opacity: 1, author: AUTHOR, created: WHEN };
    const create = async (a: Record<string, unknown>) => {
      const args: unknown[] = [s.doc, pg, { ...base, ...a }];
      await (
        e.native.createPageAnnotation.bind(e.native) as (...x: unknown[]) => {
          toPromise(): Promise<unknown>;
        }
      )(...args).toPromise();
      e.tracker.recordMutation('createPageAnnotation', args);
    };
    await create({
      id: id('sq'),
      type: PdfAnnotationSubtype.SQUARE,
      rect: R(100, 520, 160, 120),
      color: '#f87171',
      strokeColor: '#991b1b',
      strokeWidth: 2,
      contents: '1 Red square',
    });
    const st = await placeStamp(s, page, id('st'), DESIGNS.approved, VALUES, { x: 160, y: 490 });
    await stagePageData(s, page, [st]);
    await create({
      id: id('ink'),
      type: PdfAnnotationSubtype.INK,
      rect: R(195, 410, 195, 120),
      inkList: [
        {
          points: Array.from({ length: 36 }, (_, i) => ({
            x: 200 + i * 5,
            y: H - 420 - 95 * Math.abs(Math.sin(i / 4)),
          })),
        },
      ],
      strokeColor: '#1d4ed8',
      color: '#1d4ed8',
      strokeWidth: 9,
      contents: '3 Blue ink',
    });
    await create({
      id: id('ft'),
      type: PdfAnnotationSubtype.FREETEXT,
      rect: R(280, 400, 160, 70),
      contents: '4 Text box on a white fill',
      fontSize: 13,
      fontColor: '#111827',
      fontFamily: 4,
      textAlign: 0,
      verticalAlign: 0,
      color: '#ffffff',
      backgroundColor: '#ffffff',
      strokeColor: '#111827',
      strokeWidth: 1,
    });
    await create({
      id: id('ci'),
      type: PdfAnnotationSubtype.CIRCLE,
      rect: R(380, 330, 130, 110),
      color: '#fde047',
      strokeColor: '#a16207',
      strokeWidth: 2,
      contents: '5 Yellow circle',
    });
    await create({
      id: id('note'),
      type: PdfAnnotationSubtype.TEXT,
      rect: R(495, 395, 24, 24),
      color: '#facc15',
      contents: '6 Sticky note: its pop-up stays with it after Arrange.',
    });
    placeNotePopup(e.mod, e.native, s.doc, pg, id('note'), R(330, 160, 170, 80));
    e.tracker.recordMutation('updatePageAnnotation', [s.doc, pg, { id: id('note') }]);
  }
  writeIconNames(
    s,
    [0, 1].map((p) => ({
      id: `s38-4-${String(p + 1)}-st`,
      page: p,
      name: iconName(DESIGNS.approved),
    })),
  );
  const name = (x: { id: string; parent?: string }) =>
    x.parent ? `popup(${x.parent.replace(/^s38-4-\d-/u, '')})` : x.id.replace(/^s38-4-\d-/u, '');
  const before = annotOrder(e, s.doc.id, 1).map(name);
  for (const [k, how] of ORDER_STEPS) arrange(s, 1, `s38-4-2-${k}`, how);
  const after = annotOrder(e, s.doc.id, 1).map(name);
  const saved = await s.save();
  await s.close();
  return {
    file: FILES.order,
    bytes: saved.bytes,
    saves: [{ ...saved, name: 'two clusters, page 2 arranged' }],
    notes: {},
    before,
    after,
  };
}
