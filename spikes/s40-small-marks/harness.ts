// Spike S40 (M16-07, D-99): the Node harness's plumbing. Real PDFium, the
// Work worker's own material code and the Compare worker's handlers in
// process (as tests/compare/detect-corpus.test.ts does), plus whole-sheet
// rasters for trying detectors outside the app's banded pipeline.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { PdfiumNative } from '@embedpdf/engines/pdfium';
import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import {
  CORPUS_PASSWORDS,
  corpusBytes,
  corpusPair,
} from '../../e2e/fixtures/comparison-corpus/index.ts';
import { CompareClient } from '../../src/engine/compareClient.ts';
import {
  CompareSession,
  oneFile,
  type SheetPair,
} from '../../src/features/compare/engine/session.ts';
import type { Grouping, SheetDiff, Sensitivity } from '../../src/model/compare/detect/entries.ts';
import { rasterSize, type Affine, type RasterBand } from '../../src/model/compare/material.ts';
import { compareSpawn, fakeWork } from '../../tests/compare/support/inProcess.ts';

const require = createRequire(import.meta.url);

export interface Pdfium {
  mod: WrappedPdfiumModule;
  native: PdfiumNative;
}

let lib: Promise<Pdfium> | null = null;
export function pdfium(): Promise<Pdfium> {
  lib ??= (async () => {
    const mod = await init({
      wasmBinary: readFileSync(require.resolve('@embedpdf/pdfium/pdfium.wasm')),
    });
    return { mod, native: new PdfiumNative(mod, { fontFallback: null }) };
  })();
  return lib;
}

const opened = new Set<string>();
export async function openPair(pair: string): Promise<void> {
  const { native } = await pdfium();
  if (opened.has(pair)) return;
  opened.add(pair);
  const p = corpusPair('overlay', pair);
  for (const side of ['old', 'new'] as const) {
    const password = CORPUS_PASSWORDS[side === 'old' ? p.oldFile : p.newFile]?.user;
    await native
      .openDocumentBuffer(
        { id: `d${pair}${side}`, content: corpusBytes(p, side).slice().buffer },
        { normalizeRotation: true, ...(password ? { password } : {}) },
      )
      .toPromise();
  }
}

export interface PairResult {
  diffs: SheetDiff[];
  /** Each sheet's placement of A in B's frame. */
  places: Affine[];
  /** Each sheet's B frame (pt). */
  frames: { width: number; height: number }[];
  scans: boolean[];
  ms: number;
  /** Raster time (ms) and calls of the first look, the second look, and the second look's pixels. */
  cost: { coarseMs: number; coarse: number; fineMs: number; fine: number; finePx: number };
}

/** Today's pipeline on a corpus pair: every sheet's differences at a sensitivity. */
export async function pipeline(
  pair: string,
  o: {
    pairs?: SheetPair[];
    sensitivity?: Sensitivity;
    minSize?: number;
    dpi?: number;
    group?: Grouping;
  } = {},
): Promise<PairResult> {
  const { mod, native } = await pdfium();
  await openPair(pair);
  const p = corpusPair('overlay', pair);
  const pages = (n: number): number[] => [...Array(n).keys()];
  const ports: MessagePort[] = [];
  const work = fakeWork(mod, native, []);
  const cost = { coarseMs: 0, coarse: 0, fineMs: 0, fine: 0, finePx: 0 };
  const run = work.run.bind(work);
  work.run = ((name: string, args: Record<string, unknown>, opts?: unknown) => {
    const job = (run as (n: string, a: unknown, o?: unknown) => { promise: Promise<unknown> })(
      name,
      args,
      opts,
    );
    if (name !== 'compareRaster') return job;
    const t = performance.now();
    const fine = args.cols !== undefined;
    return {
      ...job,
      promise: job.promise.then((r) => {
        const ms = performance.now() - t;
        if (fine) {
          cost.fineMs += ms;
          cost.fine++;
          cost.finePx += (args.cols as number) * (args.rows as number);
        } else {
          cost.coarseMs += ms;
          cost.coarse++;
        }
        return r;
      }),
    };
  }) as typeof work.run;
  const s = new CompareSession(
    oneFile(`d${pair}old`, pages(p.oldPages)),
    oneFile(`d${pair}new`, pages(p.newPages)),
    {
      work,
      compare: new CompareClient({ spawn: compareSpawn({ spawned: 0, terminated: 0 }, ports) }),
      ...(o.pairs ? { pairs: o.pairs } : {}),
      ...(o.dpi ? { dpi: o.dpi } : {}),
    },
  );
  const t0 = performance.now();
  try {
    await s.start();
    await s.whenDone();
    const ms = performance.now() - t0;
    const sheets = (o.pairs ?? pages(Math.min(p.oldPages, p.newPages))).map((_, sheet) => sheet);
    const res = await s.differences(
      sheets.map((sheet) => ({ sheet, zones: [] })),
      {
        sensitivity: o.sensitivity ?? 'normal',
        minSize: o.minSize ?? 0,
        ...(o.group ? { group: o.group } : {}),
      },
    );
    const internals = s as unknown as {
      aligned: Map<number, { place: Affine }>;
      manual: Map<number, unknown>;
      frames: { b: Map<number, { width: number; height: number }> };
      pairs: SheetPair[];
      isScanSheet(sheet: number): boolean;
    };
    const places = sheets.map(
      (sheet) => internals.aligned.get(sheet)?.place ?? ([1, 0, 0, 1, 0, 0] as Affine),
    );
    const frames = sheets.map((sheet) => {
      const pb = (o.pairs ?? sheets.map((i) => ({ a: i, b: i })))[sheet]?.b ?? sheet;
      return internals.frames.b.get(pb) ?? { width: 0, height: 0 };
    });
    const scans = sheets.map((sheet) => internals.isScanSheet(sheet));
    return {
      diffs: res.sort((x, y) => x.sheet - y.sheet).map((r) => r.diff),
      places,
      frames,
      scans,
      ms,
      cost,
    };
  } finally {
    await s.close();
    for (const port of ports) port.close();
  }
}

/** A whole sheet's ink raster at `dpi` in B's frame (A through `place`). */
export async function sheetRaster(
  pair: string,
  side: 'old' | 'new',
  page: number,
  frame: { width: number; height: number },
  dpi: number,
  place?: Affine,
): Promise<RasterBand> {
  const { mod, native } = await pdfium();
  await openPair(pair);
  const size = rasterSize(frame.width, frame.height, dpi);
  const work = fakeWork(mod, native, []);
  const data = new Uint8Array(size.width * size.height);
  const rows = Math.max(1, Math.floor((16_000 * 1_024) / size.width));
  for (let top = 0; top < size.height; top += rows) {
    const n = Math.min(rows, size.height - top);
    const band = await work.run('compareRaster', {
      docId: `d${pair}${side}`,
      pageIndex: page,
      dpi,
      width: size.width,
      height: size.height,
      top,
      rows: n,
      ...(place ? { place } : {}),
    }).promise;
    data.set(band.data, top * size.width);
  }
  return { width: size.width, height: size.height, top: 0, rows: size.height, data };
}

/** The manifest pairings the corpus suite uses (B inserts or drops sheets). */
export const MANIFEST_PAIRS: Record<string, SheetPair[]> = {
  '05': [
    { a: 0, b: 0 },
    { a: 1, b: 2 },
    { a: 2, b: 3 },
  ],
  '17': [
    { a: 0, b: 0 },
    { a: 1, b: 1 },
    { a: 3, b: 2 },
    { a: 4, b: 4 },
    { a: 5, b: 3 },
  ],
};

export const OVERLAY_PAIRS = Array.from({ length: 21 }, (_, i) => String(i + 1).padStart(2, '0'));
