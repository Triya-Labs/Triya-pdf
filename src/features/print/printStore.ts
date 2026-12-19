// The Print dialog's state and jobs (M2-15; one dialog with sheets since
// M16-08, D-97, ADR-039 Amendment 3). While the dialog is open the Work
// worker keeps a flattened print copy of the pages the range picks (prepared
// again only when Print what, the layers or a new page asks for it); the
// preview, Print and Save as PDF build sheets from it. Print goes through
// the browser's PDF viewer or as pictures (printRoute.ts); Save as PDF writes
// the same sheets as a new file (never the original, rule 7). The options
// used last are kept on this device (Privacy page, Clear all local data).
// Tiles carry a label in their margin (M16-11), localized here (rule 11).
import { createStore, useStore } from 'zustand';
import { documentStore } from '../../app/store/documentStore';
import { metaCan } from '../../app/store/capabilities';
import { format, t } from '../../i18n';
import {
  listSheetSize,
  listSheets,
  withNumbers,
  type ListRequest,
} from '../../model/print/commentList';
import type { Sheet, SourcePage } from '../../model/print/layout';
import {
  accessStrategy,
  downloadBytes,
  pickSaveTarget,
  writeToHandle,
} from '../../storage/fileAccess';
import { editsSettled } from '../save/pendingEdits';
import { renderEngine, workClient } from '../view/host';
import { commentSummary } from './commentSummary';
import {
  DPI,
  defaultOptions,
  keptOf,
  layoutOptionsOf,
  optionsError,
  parseKept,
  planSheets,
  summarizes,
  type PrintOptions,
} from './options';
import { buildPrintFrame, printFrame } from './printFrame';
import { PRINT_OPTIONS_STORAGE_KEY } from './printKeys';
import { PrintCancelled, boxesOf, drawSheets, printLayersOf, targetsOf } from './printJob';
import { browserOf, routeFor, type PicturesWhy, type Route } from './printRoute';
import { openViewerFrame, printViewerFrame } from './viewerRoute';

export type Phase = 'prepare' | 'build' | 'draw';

interface PrintState {
  docId: string | null;
  options: PrintOptions;
  /** Opened by Export Print-Ready PDF: Match page size, actual size, Save as PDF first. */
  intent: 'print' | 'save';
  /** The kept print copy, ready for these pages with this Print what and layers. */
  session: { printId: string; key: string; pages: number[] } | null;
  preparing: { done: number; total: number } | null;
  /** The print copy could not be made. */
  prepareFailed: boolean;
  running: { phase: Phase; done: number; total: number } | null;
  error: 'failed' | null;
  /** The sheet shown in the preview, 0-based. */
  sheet: number;
  /** Summarize comments: the comment list as the Work worker laid it out last (M16-12). */
  list: { key: string; listId: string; sheets: number } | null;
}

export const printStore = createStore<PrintState>()(() => ({
  docId: null,
  options: defaultOptions('en'),
  intent: 'print',
  session: null,
  preparing: null,
  prepareFailed: false,
  running: null,
  error: null,
  sheet: 0,
  list: null,
}));

export function usePrint<T>(selector: (s: PrintState) => T): T {
  return useStore(printStore, selector);
}

function locale(): string {
  return typeof navigator !== 'undefined' ? navigator.language : 'en';
}

/** The paper usual where the app runs (A4, or Letter). */
export function localPaper(): PrintOptions['paper'] {
  return defaultOptions(locale()).paper;
}

/** The options to open with: the ones used last, over the defaults for this locale. */
function keptOptions(): PrintOptions {
  const base = defaultOptions(locale());
  try {
    return parseKept(localStorage.getItem(PRINT_OPTIONS_STORAGE_KEY), base);
  } catch {
    return base;
  }
}

function keep(o: PrintOptions): void {
  try {
    localStorage.setItem(PRINT_OPTIONS_STORAGE_KEY, JSON.stringify(keptOf(o)));
  } catch {
    // Not kept (private window): the options hold until the app closes.
  }
}

/** Clear all local data: the options used last are forgotten. */
export function resetPrintOptions(): void {
  try {
    localStorage.removeItem(PRINT_OPTIONS_STORAGE_KEY);
  } catch {
    // nothing stored
  }
}

let hold: (() => void) | null = null;
let job: AbortController | null = null;
let prep: {
  key: string;
  pages: number[];
  ac: AbortController;
  promise: Promise<string>;
} | null = null;

/**
 * File › Print (and Ctrl+P, Quick Access), or Export Print-Ready PDF (`save`):
 * the same dialog set to Match page size and actual size, all pages with their
 * markups, which saves the same file as 1.2.0's print-ready copy.
 */
export function openPrint(docId: string, intent: 'print' | 'save' = 'print'): void {
  const kept = keptOptions();
  const options: PrintOptions =
    intent === 'save'
      ? {
          ...kept,
          handling: 'size',
          paper: 'match',
          size: 'actual',
          markups: 'on',
          gray: false,
          summary: false,
        }
      : kept;
  hold?.();
  // The print copy lives in the Work worker: no respawn while the dialog is open.
  hold = workClient().hold();
  printStore.setState({
    docId,
    options,
    intent,
    session: null,
    preparing: null,
    prepareFailed: false,
    running: null,
    error: null,
    sheet: 0,
    list: null,
  });
}

function releaseSession(printId: string | undefined): void {
  if (!printId) return;
  void workClient()
    .run('printRelease', { printId })
    .promise.catch(() => undefined);
}

export function closePrint(): void {
  job?.abort();
  job = null;
  prep?.ac.abort();
  prep = null;
  listing?.ac.abort();
  listing = null;
  releaseSession(printStore.getState().session?.printId);
  printStore.setState({
    docId: null,
    session: null,
    preparing: null,
    prepareFailed: false,
    running: null,
    error: null,
    sheet: 0,
    list: null,
  });
  const release = hold;
  hold = null;
  release?.();
}

export function setOptions(patch: Partial<PrintOptions>): void {
  printStore.setState((s) => ({ options: { ...s.options, ...patch }, error: null }));
}

export function setSheet(sheet: number): void {
  printStore.setState({ sheet: Math.max(0, sheet) });
}

export function cancelPrint(): void {
  job?.abort();
}

export type Plan =
  | {
      ok: true;
      pages: SourcePage[];
      sheets: Sheet[];
      /** Summarize comments: what the Work worker lays out as the list (null: off, or no comments). */
      list: { key: string; request: ListRequest } | null;
    }
  | { ok: false; error: string };

/**
 * The pages and sheets the options make for the document (or why they can't).
 * With Summarize comments each comment's number is on its sheet, and the
 * list's sheets follow once the Work worker has laid the list out
 * (`ensureListed`).
 */
export function planOf(docId: string, o: PrintOptions): Plan {
  const targets = targetsOf(docId, o);
  if (!targets.ok) return targets;
  const err = optionsError(o);
  if (err) return { ok: false, error: err };
  const boxes = boxesOf(docId);
  const { pages, sheets } = planSheets(targets.targets, boxes, o);
  if (pages.length === 0) return { ok: false, error: 'noPages' };
  if (!summarizes(o)) return { ok: true, pages, sheets, list: null };
  const summary = commentSummary(
    docId,
    pages.map((p) => p.pageIndex),
    !o.fileLayers,
  );
  if (!summary.entries.length) return { ok: true, pages, sheets, list: null };
  const numbered = withNumbers(sheets, summary.marks, boxes);
  const size = listSheetSize(layoutOptionsOf(o), sheets[sheets.length - 1]);
  const key = [summary.key, size.width, size.height, size.margin].join('|');
  const laid = printStore.getState().list;
  return {
    ok: true,
    pages,
    sheets:
      laid?.key === key ? [...numbered, ...listSheets(laid.listId, laid.sheets, size)] : numbered,
    list: {
      key,
      request: {
        ...size,
        title: t('print.summary.title'),
        continued: t('print.summary.continued'),
        columns: {
          number: t('print.summary.col.number'),
          page: t('print.summary.col.page'),
          author: t('print.summary.col.author'),
          comment: t('print.summary.col.comment'),
          status: t('print.summary.col.status'),
        },
        entries: summary.entries,
      },
    },
  };
}

let listing: { key: string; ac: AbortController; promise: Promise<void> } | null = null;

/**
 * Summarize comments: has the Work worker lay out the plan's comment list
 * (shaped in the shipped font, wrapped to the paper, cut into sheets) unless
 * it is the one laid out last. The plan made after it has the list's sheets.
 */
export function ensureListed(plan: Extract<Plan, { ok: true }>): Promise<void> {
  const want = plan.list;
  if (!want || printStore.getState().list?.key === want.key) return Promise.resolve();
  if (listing?.key === want.key) return listing.promise;
  listing?.ac.abort();
  const ac = new AbortController();
  const { docId } = printStore.getState();
  const promise = workClient()
    .run('printSummary', want.request, { signal: ac.signal })
    .promise.then(({ listId, sheets }) => {
      if (ac.signal.aborted || printStore.getState().docId !== docId) return;
      printStore.setState({ list: { key: want.key, listId, sheets } });
    })
    .finally(() => {
      if (listing?.ac === ac) listing = null;
    });
  listing = { key: want.key, ac, promise };
  return promise;
}

/** The plan to print or save: with the comment list's sheets when it is asked for. */
async function finalPlan(docId: string, o: PrintOptions): Promise<Plan> {
  const plan = planOf(docId, o);
  if (!plan.ok || !plan.list) return plan;
  await ensureListed(plan);
  return planOf(docId, o);
}

/** The pages a plan flattens, once each, in document order. */
export const pagesOf = (plan: { pages: readonly SourcePage[] }): number[] =>
  [...new Set(plan.pages.map((p) => p.pageIndex))].sort((a, b) => a - b);

const keyOf = (o: PrintOptions): string => `${o.markups}|${String(o.fileLayers)}`;
const covers = (have: readonly number[], want: readonly number[]): boolean => {
  const set = new Set(have);
  return want.every((p) => set.has(p));
};

/**
 * The print copy for `pages` with the current Print what and layers: the kept
 * one when it has them, else a new one (it takes the kept one's pages too, so
 * going back to a range costs nothing). Progress shows on the dialog.
 */
export function ensurePrepared(pages: readonly number[]): Promise<string> {
  const { docId, options, session } = printStore.getState();
  if (!docId) return Promise.reject(new PrintCancelled());
  const key = keyOf(options);
  if (session?.key === key && covers(session.pages, pages)) return Promise.resolve(session.printId);
  if (prep?.key === key && covers(prep.pages, pages)) return prep.promise;
  prep?.ac.abort();
  const all = [...new Set([...(session?.key === key ? session.pages : []), ...pages])].sort(
    (a, b) => a - b,
  );
  const ac = new AbortController();
  const promise = (async () => {
    await editsSettled();
    // Unsaved edits: the Render worker's narrow tail, appended to the print copy.
    const { tail } = await renderEngine().rpc.call('snapshotTail', { docId }).promise;
    ac.signal.throwIfAborted();
    const piece = tail.byteLength > 0 ? tail : undefined;
    // The drawing and markup layers as shown (M15-03, M15-05), unless the file's default was asked for.
    const layers = printLayersOf(docId, options);
    const { printId } = await workClient().run(
      'printPrepare',
      {
        docId,
        ...(piece ? { piece } : {}),
        ...(layers ? { layers } : {}),
        what: options.markups,
        pages: all,
      },
      {
        signal: ac.signal,
        onProgress: (p) => {
          if (ac.signal.aborted) return;
          printStore.setState((s) => ({
            preparing: p,
            running: s.running?.phase === 'prepare' ? { phase: 'prepare', ...p } : s.running,
          }));
        },
        ...(piece ? { transfer: [piece] } : {}),
      },
    ).promise;
    return printId;
  })();
  const entry = { key, pages: all, ac, promise };
  prep = entry;
  printStore.setState({ preparing: { done: 0, total: all.length }, prepareFailed: false });
  promise.then(
    (printId) => {
      if (prep !== entry || printStore.getState().docId !== docId) {
        releaseSession(printId);
        return;
      }
      prep = null;
      releaseSession(printStore.getState().session?.printId);
      printStore.setState({ session: { printId, key, pages: all }, preparing: null });
    },
    () => {
      if (prep !== entry) return;
      prep = null;
      printStore.setState({ preparing: null, prepareFailed: !ac.signal.aborted });
    },
  );
  return promise;
}

/** Whether the document allows printing at full quality (rule 9). */
function highAllowed(docId: string): boolean {
  const meta = documentStore.getState().docs[docId]?.meta;
  return !!meta && metaCan(meta, 'printHighQuality');
}

/** How these options print in this browser, and why pictures when they do. */
export function routeOf(docId: string, o: PrintOptions): { route: Route; why: PicturesWhy | null } {
  return routeFor({
    browser: browserOf(navigator.userAgent),
    pdfViewer: navigator.pdfViewerEnabled,
    asImage: o.asImage,
    highQualityAllowed: highAllowed(docId),
  });
}

const isCancel = (err: unknown, signal: AbortSignal): boolean =>
  err instanceof PrintCancelled ||
  (err instanceof DOMException && err.name === 'AbortError') ||
  signal.aborted;

/** Starts a job: the copy for the plan's pages first (its progress shows as the first phase). */
async function begin(
  plan: Extract<Plan, { ok: true }>,
  controller: AbortController,
): Promise<string> {
  printStore.setState((s) => ({
    running: { phase: 'prepare', ...(s.preparing ?? { done: 0, total: 0 }) },
    error: null,
  }));
  const abort = new Promise<never>((_, reject) => {
    controller.signal.addEventListener(
      'abort',
      () => {
        reject(new PrintCancelled());
      },
      { once: true },
    );
  });
  return Promise.race([ensurePrepared(pagesOf(plan)), abort]);
}

/** A tile's label in its bottom margin, "Page 5, row 2, column 3" (null: not a labelled tile). */
export function tileLabel(sheet: Sheet | undefined): string | null {
  const tile = sheet?.tile;
  if (!tile || !sheet.label) return null;
  return t('print.tile.labelText', {
    page: format.number(tile.pageIndex + 1, 0),
    row: format.number(tile.row, 0),
    col: format.number(tile.col, 0),
  });
}

/** Builds every sheet for `target` with progress. */
async function build(
  printId: string,
  sheets: Sheet[],
  gray: boolean,
  target: 'file' | 'viewer' | 'pictures',
  signal: AbortSignal,
) {
  printStore.setState({ running: { phase: 'build', done: 0, total: sheets.length } });
  const labels = sheets.map(tileLabel);
  return workClient().run(
    'printBuild',
    { printId, sheets, gray, target, ...(labels.some(Boolean) ? { labels } : {}) },
    {
      signal,
      onProgress: (p) => {
        if (!signal.aborted) printStore.setState({ running: { phase: 'build', ...p } });
      },
    },
  ).promise;
}

/** Print as image: the sheets as pictures in the print frame. */
async function printPictures(
  docId: string,
  printId: string,
  sheets: Sheet[],
  o: PrintOptions,
  signal: AbortSignal,
): Promise<void> {
  await build(printId, sheets, o.gray, 'pictures', signal);
  const dpi = o.quality === 'high' && highAllowed(docId) ? DPI.high : DPI.standard;
  const pictures = await drawSheets(printId, sheets, dpi, signal, (p) => {
    if (!signal.aborted) printStore.setState({ running: { phase: 'draw', ...p } });
  });
  const frame = await buildPrintFrame(pictures, signal);
  closePrint();
  printFrame(frame);
}

/** Print: the sheets through the browser's PDF viewer, or as pictures (printRoute.ts). */
export async function startPrint(): Promise<void> {
  const { docId, options, running, intent } = printStore.getState();
  if (!docId || running) return;
  const first = planOf(docId, options);
  if (!first.ok) return;
  const controller = new AbortController();
  job = controller;
  const { signal } = controller;
  try {
    const printId = await begin(first, controller);
    const plan = await finalPlan(docId, options);
    if (!plan.ok) throw new Error('no sheets');
    signal.throwIfAborted();
    if (intent === 'print') keep(options);
    const { route } = routeOf(docId, options);
    if (route === 'viewer') {
      const { bytes } = await build(printId, plan.sheets, options.gray, 'viewer', signal);
      if (!bytes) throw new Error('no sheets');
      let frame: HTMLIFrameElement | null = null;
      try {
        frame = await openViewerFrame(new Uint8Array(bytes), signal);
      } catch (err) {
        if (isCancel(err, signal)) throw err;
        // A viewer that never loads the file (disabled, blocked): print pictures instead.
      }
      if (frame) {
        closePrint();
        printViewerFrame(frame);
        return;
      }
    }
    await printPictures(docId, printId, plan.sheets, options, signal);
  } catch (err) {
    printStore.setState({ running: null, error: isCancel(err, signal) ? null : 'failed' });
  } finally {
    if (job === controller) job = null;
  }
}

/** "plan.pdf" → "plan (print-ready).pdf" (localized). */
export function printReadyName(name: string): string {
  const base = name.replace(/\.pdf$/i, '');
  return t('printReady.fileName', { base });
}

/**
 * Save as PDF: asks where first (the picker needs the click's gesture), then
 * builds the sheets with the document's own security and writes them as a
 * new file; the open document is not changed.
 */
export async function startSave(): Promise<void> {
  const { docId, options, running, intent } = printStore.getState();
  const name = docId ? documentStore.getState().docs[docId]?.meta.name : undefined;
  if (!docId || name === undefined || running) return;
  const first = planOf(docId, options);
  if (!first.ok) return;
  const fileName = printReadyName(name);
  const controller = new AbortController();
  job = controller;
  const { signal } = controller;
  try {
    let handle: FileSystemFileHandle | undefined;
    if (accessStrategy() === 'fsa') {
      handle = await pickSaveTarget(fileName);
      if (!handle) return;
    }
    const printId = await begin(first, controller);
    const plan = await finalPlan(docId, options);
    if (!plan.ok) throw new Error('no sheets');
    if (intent === 'print') keep(options);
    const { bytes } = await build(printId, plan.sheets, options.gray, 'file', signal);
    if (!bytes) throw new Error('no sheets');
    signal.throwIfAborted();
    const out = new Uint8Array(bytes);
    if (handle) await writeToHandle(handle, out, signal);
    else downloadBytes(out, fileName);
    closePrint();
  } catch (err) {
    printStore.setState({ running: null, error: isCancel(err, signal) ? null : 'failed' });
  } finally {
    if (job === controller) job = null;
  }
}
