// Print options (D-25, D-97, §7.13; M2-15, rebuilt for one dialog by M16-08,
// page handling Size / Tile / Multiple by M16-11): pure parsing and math for
// the dialog and the print job. Page numbers in
// ranges are 1-based for people; indexes out of here are 0-based. Lengths are
// points; the dialog shows them in millimetres or inches.
import {
  PAPERS,
  layoutSheets,
  mm,
  selectPages,
  type Handling,
  type LayoutOptions,
  type PaperId,
  type PerSheet,
  type Sheet,
  type SizeMode,
  type SourcePage,
} from '../../model/print/layout';

export type RangeKind = 'all' | 'current' | 'view' | 'area' | 'custom';
export type Subset = 'all' | 'odd' | 'even';
export type Markups = 'on' | 'off' | 'only';
export type Quality = 'standard' | 'high';
export type PaperChoice = PaperId | 'match' | 'custom';
export type Orientation = 'auto' | 'portrait' | 'landscape';
export type LengthUnit = 'mm' | 'in';
/** How pages go on the paper (D-97, Q12): one per sheet, tiled when large, or several per sheet. */
export type HandlingMode = 'size' | 'tile' | 'multiple';
export type PageOrder = 'across' | 'down';
export type { PerSheet, SizeMode };

/** Pages per sheet the dialog offers, in order. */
export const PER_SHEET: readonly PerSheet[] = [2, 4, 6, 9, 16];

export interface PrintOptions {
  handling: HandlingMode;
  range: RangeKind;
  /** Custom range text, e.g. "1-3, 8". */
  custom: string;
  /** Odd or even page numbers of the range. */
  subset: Subset;
  reverse: boolean;
  size: SizeMode;
  /** Custom size in percent. */
  percent: number;
  /** Tile: the scale pages are tiled at, in percent. */
  tilePercent: number;
  /** Tile: how far neighbouring tiles overlap, in points. */
  overlap: number;
  cutMarks: boolean;
  /** Tile: "Page 5, row 2, column 3" in each tile's bottom margin. */
  tileLabels: boolean;
  /** Multiple: pages per sheet, their order and a thin border round each. */
  perSheet: PerSheet;
  order: PageOrder;
  border: boolean;
  paper: PaperChoice;
  /** A custom paper's sides in points. */
  customWidth: number;
  customHeight: number;
  /** Every side's margin in points. */
  margin: number;
  /** How lengths are shown and typed. */
  unit: LengthUnit;
  orientation: Orientation;
  /** Turn a page a quarter to fit paper of a fixed orientation. */
  autoRotate: boolean;
  /** Centre the page on the paper (off: top-left). */
  autoCentre: boolean;
  gray: boolean;
  /** Print pictures of the sheets (printing only: Save as PDF stays vector). */
  asImage: boolean;
  quality: Quality;
  markups: Markups;
  /**
   * Summarize comments (M16-12): a number beside each comment and the comment
   * list after the document. Only when markups are printed.
   */
  summary: boolean;
  /** Print the file's default drawing layers, not the layers as shown (M15-03, D-80). */
  fileLayers: boolean;
}

/** Regions that use Letter paper and, for some, inches (ANSI). */
const LETTER_REGIONS = new Set(['US', 'CA', 'MX', 'PH', 'PR', 'CL', 'CO', 'VE']);
const INCH_REGIONS = new Set(['US', 'PR', 'LR', 'MM']);

function regionOf(locale: string): string | undefined {
  try {
    return new Intl.Locale(locale).maximize().region;
  } catch {
    return undefined;
  }
}

/** The defaults for a locale: A4 and millimetres, or Letter (and inches) where they are usual. */
export function defaultOptions(locale: string): PrintOptions {
  const region = regionOf(locale) ?? '';
  return {
    handling: 'size',
    range: 'all',
    custom: '',
    subset: 'all',
    reverse: false,
    size: 'fit',
    percent: 100,
    tilePercent: 100,
    overlap: mm(10),
    cutMarks: true,
    tileLabels: true,
    perSheet: 2,
    order: 'across',
    border: false,
    paper: LETTER_REGIONS.has(region) ? 'Letter' : 'A4',
    customWidth: PAPERS.A4.width,
    customHeight: PAPERS.A4.height,
    margin: 0,
    unit: INCH_REGIONS.has(region) ? 'in' : 'mm',
    orientation: 'auto',
    autoRotate: true,
    autoCentre: true,
    gray: false,
    asImage: false,
    quality: 'standard',
    markups: 'on',
    summary: false,
    fileLayers: false,
  };
}

/** The papers in the order the dialog lists them, in groups. */
export const PAPER_GROUPS: readonly { id: 'iso' | 'us' | 'arch'; papers: readonly PaperId[] }[] = [
  { id: 'iso', papers: ['A0', 'A1', 'A2', 'A3', 'A4', 'A5'] },
  { id: 'us', papers: ['Letter', 'Legal', 'Tabloid', 'AnsiC', 'AnsiD', 'AnsiE'] },
  { id: 'arch', papers: ['ArchA', 'ArchB', 'ArchC', 'ArchD', 'ArchE'] },
];

const PAPER_IDS = new Set<string>(PAPER_GROUPS.flatMap((g) => g.papers));
export const isPaperId = (s: unknown): s is PaperId => typeof s === 'string' && PAPER_IDS.has(s);

export const POINTS_PER: Record<LengthUnit, number> = { mm: 72 / 25.4, in: 72 };
/** Decimals a length is shown with in each unit. */
export const DECIMALS: Record<LengthUnit, number> = { mm: 0, in: 2 };

/** A custom paper side: half an inch to 200 inches (PDF's largest page). */
export const PAPER_MIN = 36;
export const PAPER_MAX = 14_400;
/** A margin: up to 50 mm on every side (more leaves little to print on). */
export const MARGIN_MAX = (50 * 72) / 25.4;
/** A tile overlap: up to 50 mm (the layout also keeps it under half a tile). */
export const OVERLAP_MAX = (50 * 72) / 25.4;

/** A length typed in `unit` ("12,5" or "12.5") in points, or null when not a number ≥ 0. */
export function lengthToPoints(text: string, unit: LengthUnit): number | null {
  const s = text.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$|^\.\d+$/.test(s)) return null;
  return Number(s) * POINTS_PER[unit];
}

/** Points as text in `unit` (a dot as the decimal sign, as typed). */
export function pointsToText(pt: number, unit: LengthUnit, decimals = DECIMALS[unit] + 1): string {
  const r = Number((pt / POINTS_PER[unit]).toFixed(decimals));
  return String(Math.abs(r) < 1e-9 ? 0 : r);
}

export const isPaperSideValid = (pt: number): boolean =>
  Number.isFinite(pt) && pt >= PAPER_MIN - 1e-6 && pt <= PAPER_MAX + 1e-6;
export const isMarginValid = (pt: number): boolean =>
  Number.isFinite(pt) && pt >= 0 && pt <= MARGIN_MAX + 1e-6;
export const isOverlapValid = (pt: number): boolean =>
  Number.isFinite(pt) && pt >= 0 && pt <= OVERLAP_MAX + 1e-6;

/** Which paper `width` × `height` points is, either way round (null: none in the list). */
export function paperOf(width: number, height: number): PaperId | null {
  const [a, b] = width <= height ? [width, height] : [height, width];
  for (const g of PAPER_GROUPS)
    for (const id of g.papers) {
      const p = PAPERS[id];
      if (Math.abs(p.width - a) <= 2 && Math.abs(p.height - b) <= 2) return id;
    }
  return null;
}

/** Raster resolution per quality (ADR-013 finding 5). */
export const DPI: Record<Quality, number> = { standard: 150, high: 300 };
/** Pixels per printed sheet at most (ADR-013 decision 5: ~100 MP, A0 at ≤ 200 DPI). */
export const MAX_PIXELS = 100_000_000;
/** Rows per rendered band (ADR-013 finding 5). */
export const BAND_ROWS = 1024;
export const PERCENT_MIN = 10;
export const PERCENT_MAX = 400;

export type RangeError = 'empty' | 'syntax' | 'outOfRange';
export type RangeResult = { ok: true; pages: number[] } | { ok: false; error: RangeError };

/**
 * A custom range: numbers and spans ("3-5", "5-" to the end, "-3" from the
 * start) separated by commas, semicolons or spaces; any dash (-, –, —).
 * Pages keep the order written; repeats print again, as typed.
 */
export function parseRange(text: string, pageCount: number): RangeResult {
  const parts = text
    .normalize('NFKC') // full-width digits and punctuation
    .split(/[,;\s]+/)
    .filter((p) => p !== '');
  if (parts.length === 0) return { ok: false, error: 'empty' };
  const pages: number[] = [];
  for (const part of parts) {
    let from: number;
    let to: number;
    const span = /^(\d*)[-‐‑‒–—](\d*)$/.exec(part);
    if (span) {
      if (span[1] === '' && span[2] === '') return { ok: false, error: 'syntax' };
      from = span[1] ? Number(span[1]) : 1;
      to = span[2] ? Number(span[2]) : pageCount;
    } else if (/^\d+$/.test(part)) {
      from = to = Number(part);
    } else return { ok: false, error: 'syntax' };
    if (from < 1 || to < 1 || from > pageCount || to > pageCount)
      return { ok: false, error: 'outOfRange' };
    const step = from <= to ? 1 : -1;
    for (let p = from; p !== to + step; p += step) pages.push(p - 1);
  }
  return { ok: true, pages };
}

/** A region of a page in points, from its top-left corner (the viewer's page space). */
export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Raster {
  /** Pixels per point. */
  scale: number;
  /** Resolution used (lower than asked when the pixel cap applies). */
  dpi: number;
  width: number;
  height: number;
  capped: boolean;
}

/** Pixel size of a sheet printed at `dpi`, capped at MAX_PIXELS. */
export function rasterSize(region: Pick<Region, 'width' | 'height'>, dpi: number): Raster {
  const at = (d: number) => ({
    width: Math.max(1, Math.round((region.width * d) / 72)),
    height: Math.max(1, Math.round((region.height * d) / 72)),
  });
  let used = dpi;
  let size = at(used);
  const capped = size.width * size.height > MAX_PIXELS;
  if (capped) {
    used = Math.floor(dpi * Math.sqrt(MAX_PIXELS / (size.width * size.height)));
    size = at(used);
    while (size.width * size.height > MAX_PIXELS && used > 1) size = at(--used);
  }
  return { scale: used / 72, dpi: used, ...size, capped };
}

/** Band tops for a raster `height` px tall. */
export function bands(height: number, rows = BAND_ROWS): { top: number; rows: number }[] {
  const out: { top: number; rows: number }[] = [];
  for (let top = 0; top < height; top += rows)
    out.push({ top, rows: Math.min(rows, height - top) });
  return out;
}

export const isPercentValid = (p: number): boolean =>
  Number.isFinite(p) && p >= PERCENT_MIN && p <= PERCENT_MAX;

/** Why the options can't make sheets (null: they can). */
export type OptionsError = 'percent' | 'margin' | 'paper' | 'overlap';

export function optionsError(o: PrintOptions): OptionsError | null {
  if (o.handling === 'size' && o.size === 'custom' && !isPercentValid(o.percent)) return 'percent';
  if (o.handling === 'tile' && !isPercentValid(o.tilePercent)) return 'percent';
  if (o.handling === 'tile' && !isOverlapValid(o.overlap)) return 'overlap';
  if (
    o.paper === 'custom' &&
    !(isPaperSideValid(o.customWidth) && isPaperSideValid(o.customHeight))
  )
    return 'paper';
  // Match page size has no margins, except round Multiple's cells.
  if ((o.paper !== 'match' || o.handling === 'multiple') && !isMarginValid(o.margin))
    return 'margin';
  return null;
}

/** Whether the job numbers the comments and adds their list (only when markups print). */
export const summarizes = (o: Pick<PrintOptions, 'summary' | 'markups'>): boolean =>
  o.summary && o.markups !== 'off';

/** The page handling the options ask for. */
export function handlingOf(o: PrintOptions): Handling {
  switch (o.handling) {
    case 'tile':
      return {
        mode: 'tile',
        percent: o.tilePercent,
        overlap: o.overlap,
        cutMarks: o.cutMarks,
        labels: o.tileLabels,
      };
    case 'multiple':
      return { mode: 'multiple', perSheet: o.perSheet, order: o.order, border: o.border };
    case 'size':
      return { mode: 'size', size: o.size, percent: o.percent };
  }
}

/** The sheet layout the options ask for. */
export function layoutOptionsOf(o: PrintOptions): LayoutOptions {
  const paper =
    o.paper === 'match'
      ? ('match' as const)
      : o.paper === 'custom'
        ? {
            width: Math.min(o.customWidth, o.customHeight),
            height: Math.max(o.customWidth, o.customHeight),
          }
        : PAPERS[o.paper];
  const m = o.margin;
  return {
    paper,
    orientation: o.orientation,
    margins: { top: m, right: m, bottom: m, left: m },
    handling: handlingOf(o),
    autoRotate: o.autoRotate,
    autoCentre: o.autoCentre,
  };
}

/** A page to print: its index and the part of it (null: the whole page). */
export interface Target {
  pageIndex: number;
  region: Region | null;
}

/** A page's displayed size (crop box, /Rotate applied) and its quarter turns. */
export interface PageBox {
  width: number;
  height: number;
  rotation: number;
}

/**
 * The pages in print order (odd or even, reversed) and their sheets. A region
 * is kept only on an unrotated page (the viewer's page space is the stored
 * page's); a turned page prints whole.
 */
export function planSheets(
  targets: readonly Target[],
  boxes: readonly (PageBox | undefined)[],
  o: PrintOptions,
): { pages: SourcePage[]; sheets: Sheet[] } {
  const byIndex = new Map<number, Target>();
  for (const t of targets) byIndex.set(t.pageIndex, t);
  const order = selectPages(
    targets.map((t) => t.pageIndex),
    o.subset,
    o.reverse,
  );
  const pages: SourcePage[] = order.map((pageIndex) => {
    const box = boxes[pageIndex] ?? { width: 612, height: 792, rotation: 0 };
    const region = byIndex.get(pageIndex)?.region ?? null;
    return {
      pageIndex,
      width: box.width,
      height: box.height,
      region: region && box.rotation % 4 === 0 ? region : null,
    };
  });
  return { pages, sheets: layoutSheets(pages, layoutOptionsOf(o)) };
}

// ------------------------------------------------------------- kept options

/** The options kept on this device between prints (not the pages: those are per document). */
const KEPT = [
  'handling',
  'size',
  'percent',
  'tilePercent',
  'overlap',
  'cutMarks',
  'tileLabels',
  'perSheet',
  'order',
  'border',
  'paper',
  'customWidth',
  'customHeight',
  'margin',
  'unit',
  'orientation',
  'autoRotate',
  'autoCentre',
  'gray',
  'asImage',
  'quality',
  'markups',
  'summary',
] as const satisfies readonly (keyof PrintOptions)[];

export type KeptOptions = Pick<PrintOptions, (typeof KEPT)[number]>;

export function keptOf(o: PrintOptions): KeptOptions {
  return Object.fromEntries(KEPT.map((k) => [k, o[k]])) as KeptOptions;
}

const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T =>
  typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d;
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
const num = (v: unknown, ok: (n: number) => boolean, d: number): number =>
  typeof v === 'number' && ok(v) ? v : d;

/** Stored text → the options over `base` (anything unreadable keeps `base`'s value). */
export function parseKept(text: string | null, base: PrintOptions): PrintOptions {
  if (!text) return base;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return base;
  }
  if (typeof raw !== 'object' || raw === null) return base;
  const o = raw as Partial<Record<keyof KeptOptions, unknown>>;
  return {
    ...base,
    handling: oneOf(o.handling, ['size', 'tile', 'multiple'], base.handling),
    size: oneOf(o.size, ['fit', 'actual', 'shrink', 'custom'], base.size),
    percent: num(o.percent, isPercentValid, base.percent),
    tilePercent: num(o.tilePercent, isPercentValid, base.tilePercent),
    overlap: num(o.overlap, isOverlapValid, base.overlap),
    cutMarks: bool(o.cutMarks, base.cutMarks),
    tileLabels: bool(o.tileLabels, base.tileLabels),
    perSheet: num(
      o.perSheet,
      (n) => (PER_SHEET as readonly number[]).includes(n),
      base.perSheet,
    ) as PerSheet,
    order: oneOf(o.order, ['across', 'down'], base.order),
    border: bool(o.border, base.border),
    paper: o.paper === 'match' || o.paper === 'custom' || isPaperId(o.paper) ? o.paper : base.paper,
    customWidth: num(o.customWidth, isPaperSideValid, base.customWidth),
    customHeight: num(o.customHeight, isPaperSideValid, base.customHeight),
    margin: num(o.margin, isMarginValid, base.margin),
    unit: oneOf(o.unit, ['mm', 'in'], base.unit),
    orientation: oneOf(o.orientation, ['auto', 'portrait', 'landscape'], base.orientation),
    autoRotate: bool(o.autoRotate, base.autoRotate),
    autoCentre: bool(o.autoCentre, base.autoCentre),
    gray: bool(o.gray, base.gray),
    asImage: bool(o.asImage, base.asImage),
    quality: oneOf(o.quality, ['standard', 'high'], base.quality),
    markups: oneOf(o.markups, ['on', 'off', 'only'], base.markups),
    summary: bool(o.summary, base.summary),
  };
}
