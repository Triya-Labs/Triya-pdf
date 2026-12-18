// Spike S39 (M16-04, D-97, ADR-039 Amendment 3): builds sheet PDFs from the
// self-made test files and the corpus, and measures and checks them in every
// engine the container runs.
//   node --import ./spikes/shared/ts-ext.ts spikes/s39-print-sheets/run-node.ts [--out <dir>]
// Writes test-results/s39-node.json (the numbers in RESULTS.md) and, with
// --out, the sample sheet PDFs and pictures (not committed). pdf.js runs when
// PDFJS_DIR points at a folder with node_modules/pdfjs-dist (as in spike S35).
/* eslint-disable @typescript-eslint/non-nullable-type-assertion-style -- spike code: sheets and pages known to exist */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateStream } from '../../src/model/pdf/reader.ts';
import { layerPatch } from '../../src/workers/shared/layerCopy.ts';
import { concatBytes } from '../../src/workers/render/save/bytes.ts';
import { renderBand } from '../../src/workers/work/print.ts';
import { encodePng } from '../../src/workers/work/png.ts';
import { Pdfjs, hasPoppler, popplerRaster, popplerVersion } from '../s35-layers/viewers.ts';
import { a0Plan, contract } from './fixtures.ts';
import { PAPERS, layoutSheets, mm, type LayoutOptions, type Sheet } from './layout.ts';
import { previewByBuild, previewByMatrix, toGray, type Raster } from './preview.ts';
import { engine, opened, pageSizes, printJob, printed, type Job } from './session.ts';
import { FPDF_REMOVE_SECURITY, compact, flattenForSheets, viewerCopy } from './sheets.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const CORPUS = join(ROOT, 'Synthetic PDF Corpus');
const JSON_OUT = join(ROOT, 'test-results/s39-node.json');
const arg = (k: string): string | undefined => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const OUT = arg('--out');
if (OUT) mkdirSync(OUT, { recursive: true });
mkdirSync(join(ROOT, 'test-results'), { recursive: true });

const e = await engine();
const log = (...a: unknown[]) => {
  console.log(...a);
};
const report: Record<string, unknown> = {};
const r1 = (n: number) => Math.round(n * 10) / 10;
const kB = (n: number) => r1(n / 1e3);

// ------------------------------------------------------------ pixels

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
function count(r: Raster, test: (p: number[]) => boolean, b?: Box): number {
  let n = 0;
  const x0 = b?.x ?? 0;
  const y0 = b?.y ?? 0;
  const x1 = Math.min(r.width, b ? b.x + b.w : r.width);
  const y1 = Math.min(r.height, b ? b.y + b.h : r.height);
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = (y * r.width + x) * 4;
      if (test([r.rgba[i] ?? 0, r.rgba[i + 1] ?? 0, r.rgba[i + 2] ?? 0])) n++;
    }
  return n;
}
const sat = (p: number[]) => Math.max(...p) - Math.min(...p);
const coloured = (p: number[]) => sat(p) > 60;
const dark = (p: number[]) => Math.max(...p) < 110;
const yellow = (p: number[]) => (p[0] ?? 0) > 200 && (p[1] ?? 0) > 180 && (p[2] ?? 255) < 140;
function maxSat(r: Raster): number {
  let m = 0;
  for (let i = 0; i < r.rgba.length; i += 4)
    m = Math.max(m, sat([r.rgba[i] ?? 0, r.rgba[i + 1] ?? 0, r.rgba[i + 2] ?? 0]));
  return m;
}
function diff(
  a: Raster,
  b: Raster,
  tol = 24,
): { sameSize: boolean; differing: number; share: number; maxDelta: number } {
  if (a.width !== b.width || a.height !== b.height)
    return { sameSize: false, differing: -1, share: 1, maxDelta: 255 };
  let n = 0;
  let max = 0;
  for (let i = 0; i < a.rgba.length; i += 4) {
    const d = Math.max(
      Math.abs((a.rgba[i] ?? 0) - (b.rgba[i] ?? 0)),
      Math.abs((a.rgba[i + 1] ?? 0) - (b.rgba[i + 1] ?? 0)),
      Math.abs((a.rgba[i + 2] ?? 0) - (b.rgba[i + 2] ?? 0)),
    );
    max = Math.max(max, d);
    if (d > tol) n++;
  }
  return { sameSize: true, differing: n, share: n / (a.width * a.height), maxDelta: max };
}
async function picture(name: string, r: Raster): Promise<void> {
  if (OUT) writeFileSync(join(OUT, `${name}.png`), await encodePng(r.rgba, r.width, r.height));
}
function sample(name: string, bytes: Uint8Array): void {
  if (OUT) writeFileSync(join(OUT, `${name}.pdf`), bytes);
}
function qpdf(bytes: Uint8Array, name: string, ...args: string[]): string {
  const path = join(ROOT, 'test-results', `s39-${name}.pdf`);
  writeFileSync(path, bytes);
  try {
    return execFileSync('qpdf', [...args, path], { stdio: 'pipe', encoding: 'utf8' });
  } catch (err) {
    if ((err as { code?: string }).code === 'ENOENT') return 'qpdf not installed';
    const out = err as { stdout?: string; stderr?: string };
    return `ERROR ${out.stdout ?? ''}${out.stderr ?? ''}`.slice(0, 400);
  }
}
const qpdfCheck = (b: Uint8Array, name: string, pw?: string): string => {
  const out = qpdf(b, name, '--check', ...(pw ? [`--password=${pw}`] : []));
  return out.includes('No syntax or stream encoding errors') ? 'ok' : out.slice(0, 300);
};

// ------------------------------------------------------------ inputs

const M10 = { top: mm(10), right: mm(10), bottom: mm(10), left: mm(10) };
const base = (o: Partial<LayoutOptions>): LayoutOptions => ({
  paper: PAPERS.A4,
  orientation: 'auto',
  margins: M10,
  handling: { mode: 'size', size: 'fit' },
  autoRotate: true,
  autoCentre: true,
  ...o,
});
const tileA4 = base({
  handling: { mode: 'tile', percent: 100, overlap: mm(10), cutMarks: true, labels: true },
});
const label = (t: { pageIndex: number; row: number; col: number }) =>
  `Page ${String(t.pageIndex + 1)}, row ${String(t.row)}, column ${String(t.col)}`;

const contractPdf = contract(500);
const a0Pdf = a0Plan();
const denseA1 = readFileSync(
  join(
    CORPUS,
    'engineering_pdf_overlay_test_corpus/pair_14_dense_a1_plot_plan/14_dense_a1_plot_plan_RevA_OLD.pdf',
  ),
);
const turned = readFileSync(join(CORPUS, 'pages/04_turned_and_cropped_targets.pdf'));
const encrypted = readFileSync(join(CORPUS, 'layers/05_encrypted_layers.pdf'));
const mixed = readFileSync(join(CORPUS, 'pages/09_mixed_sheet_sizes.pdf'));
sample('src-contract-500', contractPdf);
sample('src-a0-plan', a0Pdf);
report.inputs = {
  contract: { pages: 500, kB: kB(contractPdf.length) },
  a0Plan: { kB: kB(a0Pdf.length) },
  denseA1: { kB: kB(denseA1.length) },
};
const contractPages = await pageSizes(e, contractPdf);
const a0Pages = await pageSizes(e, a0Pdf);
const a1Pages = await pageSizes(e, denseA1);

// ------------------------------------------------------------ 1. speed and size

function jobFacts(j: Job, src: Uint8Array) {
  return {
    sheets: j.sheets.length,
    kB: kB(j.bytes.length),
    sourceKB: kB(src.length),
    forms: j.stats.forms,
    reusedStreams: j.stats.reusedStreams,
    ms: {
      layout: r1(j.ms.layout),
      flatten: r1(j.ms.flatten),
      read: r1(j.stats.ms.read),
      forms: r1(j.stats.ms.forms),
      sheets: r1(j.stats.ms.sheets),
      compact: r1(j.stats.ms.compact),
      prune: r1(j.stats.ms.prune),
      total: r1(j.ms.layout + j.ms.flatten + j.stats.ms.total),
    },
    wasmHeapMB: r1(j.heapMB),
  };
}
const speed: Record<string, unknown> = {};
// A warm-up run first (WASM and JIT), then the measured runs.
await printJob(e, contractPdf, contractPages.slice(0, 20), base({}), 'on', { gray: false });
const jobs = {
  contract4up: await printJob(
    e,
    contractPdf,
    contractPages,
    base({ handling: { mode: 'multiple', perSheet: 4, order: 'across', border: false } }),
    'on',
    { gray: false },
  ),
  contract4upGray: await printJob(
    e,
    contractPdf,
    contractPages,
    base({ handling: { mode: 'multiple', perSheet: 4, order: 'across', border: false } }),
    'on',
    { gray: true },
  ),
  contractFitLetter: await printJob(
    e,
    contractPdf,
    contractPages,
    base({ paper: PAPERS.Letter }),
    'on',
    { gray: false },
  ),
  a0TileA4: await printJob(e, a0Pdf, a0Pages, tileA4, 'on', { gray: false, label }),
  a0TileA4Gray: await printJob(e, a0Pdf, a0Pages, tileA4, 'on', { gray: true, label }),
  a0FitA3: await printJob(e, a0Pdf, a0Pages, base({ paper: PAPERS.A3 }), 'on', { gray: false }),
  a0FitA3Gray: await printJob(e, a0Pdf, a0Pages, base({ paper: PAPERS.A3 }), 'on', { gray: true }),
  a0Match: await printJob(
    e,
    a0Pdf,
    a0Pages,
    base({ paper: 'match', handling: { mode: 'size', size: 'actual' } }),
    'on',
    { gray: false },
  ),
  a0MatchGray: await printJob(
    e,
    a0Pdf,
    a0Pages,
    base({ paper: 'match', handling: { mode: 'size', size: 'actual' } }),
    'on',
    { gray: true },
  ),
  denseA1TileA3: await printJob(
    e,
    denseA1,
    a1Pages,
    base({
      paper: PAPERS.A3,
      handling: { mode: 'tile', percent: 100, overlap: mm(10), cutMarks: true, labels: true },
    }),
    'on',
    { gray: false, label },
  ),
};
for (const [k, j] of Object.entries(jobs)) {
  const src = k.startsWith('contract') ? contractPdf : k.startsWith('a0') ? a0Pdf : denseA1;
  speed[k] = jobFacts(j, src);
  sample(`sheets-${k}`, j.bytes);
  log(k, JSON.stringify(speed[k]));
}
report.speed = speed;
report.rssMB = r1(process.memoryUsage().rss / 2 ** 20);

// ------------------------------------------------------------ 2. Print as image (pictures)

async function pictures(bytes: Uint8Array, sheets: number[], dpi: number, gray: boolean) {
  return opened(e, bytes, async (doc) => {
    const t0 = performance.now();
    let png = 0;
    let rows = 0;
    for (const i of sheets) {
      const page = e.mod.FPDF_LoadPage(doc, i);
      const h = e.mod.FPDF_GetPageHeightF(page);
      e.mod.FPDF_ClosePage(page);
      const scale = dpi / 72;
      const H = Math.round(h * scale);
      for (let top = 0; top < H; top += 1024) {
        const b = renderBand(e.mod, doc, {
          pageIndex: i,
          scale,
          region: null,
          top,
          rows: Math.min(1024, H - top),
          markups: 'on',
        });
        const px = new Uint8Array(b.data.buffer);
        if (gray) toGray({ width: b.width, height: b.height, rgba: px });
        png += (await encodePng(px, b.width, b.height)).length;
        rows += b.height;
      }
    }
    const ms = performance.now() - t0;
    return {
      sheets: sheets.length,
      dpi,
      msPerSheet: r1(ms / sheets.length),
      pngKBPerSheet: kB(png / sheets.length),
      rows,
    };
  });
}
report.picturesRoute = {
  contract4up300: await pictures(jobs.contract4up.bytes, [0, 1, 2, 3, 4], 300, false),
  contract4up300Gray: await pictures(jobs.contract4up.bytes, [0, 1, 2, 3, 4], 300, true),
  a0TileA4_300: await pictures(jobs.a0TileA4.bytes, [0, 6, 12], 300, false),
  a0Match150: await pictures(jobs.a0Match.bytes, [0], 150, false),
};
log('pictures', JSON.stringify(report.picturesRoute));

// ------------------------------------------------------------ 3. preview

const K = 0.9; // an A4 sheet at about 536 × 758 px, the dialog's preview size
async function previewFacts(name: string, job: Job, i: number, gray: boolean, lbl?: typeof label) {
  const sheet = job.sheets[i] as Sheet;
  const o = { gray, markupsOnly: false, ...(lbl ? { label: lbl } : {}) };
  return opened(e, job.flat, async (doc) => {
    // Matrix route (median of three).
    const times: number[] = [];
    let m: Raster | null = null;
    for (let n = 0; n < 3; n++) {
      const t = performance.now();
      m = previewByMatrix(e.mod, doc, sheet, K, gray);
      times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    const b = await previewByBuild(e.mod, job.flat, sheet, K, o);
    const final = await printed(e, job.bytes, i, K);
    await picture(`preview-${name}-matrix`, m as Raster);
    await picture(`preview-${name}-final`, final);
    return {
      sheet: i,
      px: `${String(final.width)}×${String(final.height)}`,
      matrixMs: r1(times[1] ?? 0),
      buildMs: { build: r1(b.ms.build), open: r1(b.ms.open), render: r1(b.ms.render) },
      matrixVsFinal: diff(m as Raster, final),
      buildVsFinal: diff(b.raster, final),
    };
  });
}
report.preview = {
  contract4up: await previewFacts('contract-4up', jobs.contract4up, 1, false),
  a0TileA4: await previewFacts('a0-tile', jobs.a0TileA4, 7, false, label),
  a0FitA3Gray: await previewFacts('a0-a3-gray', jobs.a0FitA3Gray, 0, true),
  denseA1TileA3: await previewFacts('a1-tile', jobs.denseA1TileA3, 2, false, label),
};
log('preview', JSON.stringify(report.preview));

// ------------------------------------------------------------ 4. checks

const checks: Record<string, unknown> = {};

// 4a. Form fields and markups by Print what (contract pages 1 and 4, one per sheet, Match + actual).
{
  const match = base({ paper: 'match', handling: { mode: 'size', size: 'actual' } });
  const two = [contractPages[0], contractPages[3]].filter((p) => p !== undefined);
  const field: Box = { x: 342, y: 842 - 79, w: 196, h: 18 };
  const hl: Box = { x: 50, y: 842 - 695, w: 296, h: 11 };
  const body: Box = { x: 50, y: 842 - 640, w: 450, h: 400 };
  const out: Record<string, unknown> = {};
  for (const what of ['on', 'off', 'only'] as const) {
    const j = await printJob(e, contractPdf, two, match, what, { gray: false });
    const p1 = await printed(e, j.bytes, 0, 1);
    const p4 = await printed(e, j.bytes, 1, 1);
    await picture(`print-what-${what}-p4`, p4);
    out[what] = {
      fieldInk: count(p1, dark, field),
      highlight: count(p4, yellow, hl),
      bodyText: count(p4, dark, body),
      qpdf: qpdfCheck(j.bytes, `what-${what}`),
    };
  }
  // Today's picture route (renderBand) on the same page: markups on drops the field (S37 finding).
  out.todayRenderBand = await opened(e, contractPdf, (doc) => {
    const res: Record<string, number> = {};
    for (const markups of ['on', 'off'] as const) {
      const b = renderBand(e.mod, doc, {
        pageIndex: 0,
        scale: 1,
        region: null,
        top: 0,
        rows: 842,
        markups,
      });
      res[markups] = count(
        { width: b.width, height: b.height, rgba: new Uint8Array(b.data.buffer) },
        dark,
        field,
      );
    }
    return res;
  });
  checks.printWhat = out;
}

// 4b. Layers as shown: Furniture (object 7) hidden by the print patch, as `printOpen` appends it.
async function withLayers(bytes: Uint8Array, states: Record<number, boolean>): Promise<Uint8Array> {
  const patch = await layerPatch(bytes, states, inflateStream, { mode: 'print' });
  return concatBytes([bytes, patch]);
}
{
  // A part of the plan with only Furniture's coloured linework (no markup, photo or hatch).
  const k = 0.25;
  const region = (): Box => ({
    x: Math.round(2000 * k),
    y: Math.round((2383.94 - 1100) * k),
    w: Math.round(400 * k),
    h: Math.round(500 * k),
  });
  const res: Record<string, unknown> = {};
  for (const [name, states] of [
    ['shown', {}],
    ['furnitureHidden', { 7: false }],
  ] as const) {
    const src = Object.keys(states).length ? await withLayers(a0Pdf, states) : a0Pdf;
    const j = await printJob(
      e,
      src,
      a0Pages,
      base({ paper: 'match', handling: { mode: 'size', size: 'actual' } }),
      'on',
      { gray: false },
    );
    const pd = await printed(e, j.bytes, 0, k);
    const pop = hasPoppler() ? popplerRaster(j.bytes, 0, k, true) : null;
    res[name] = {
      pdfiumPrint: count(pd, coloured, region()),
      poppler: pop ? count(pop, coloured, region()) : 'not installed',
    };
    sample(`layers-${name}`, j.bytes);
    await picture(`layers-${name}`, pd);
  }
  checks.layers = res;
}

// 4c. Grayscale: route 1 (Luminosity group) stays gray everywhere, and matches route 2 (pictures).
{
  const k = 0.35;
  const g = jobs.a0MatchGray.bytes;
  const colour = await printed(e, jobs.a0Match.bytes, 0, k);
  const route1 = await printed(e, g, 0, k);
  const route2 = toGray({ ...colour, rgba: colour.rgba.slice() });
  await picture('gray-route1-pdfium', route1);
  await picture('gray-route2-pictures', route2);
  const pop = hasPoppler() ? popplerRaster(g, 0, k, true) : null;
  if (pop) await picture('gray-route1-poppler', pop);
  const tile = await printed(e, jobs.a0TileA4Gray.bytes, 7, 1);
  const contractGray = await printed(e, jobs.contract4upGray.bytes, 0, 1);
  checks.grayscale = {
    route1MaxSaturation: {
      pdfium: maxSat(route1),
      poppler: pop ? maxSat(pop) : 'not installed',
      tile: maxSat(tile),
      contract: maxSat(contractGray),
    },
    colourMaxSaturation: maxSat(colour),
    route1VsRoute2: diff(route1, route2, 16),
  };
}

// 4d. Turned and cropped pages: Match + actual draws exactly what the page shows.
{
  const pages = await pageSizes(e, turned);
  const j = await printJob(
    e,
    turned,
    pages,
    base({ paper: 'match', handling: { mode: 'size', size: 'actual' } }),
    'on',
    { gray: false },
  );
  const res: unknown[] = [];
  for (let i = 0; i < pages.length; i++) {
    const own = await printed(e, turned, i, 0.5);
    const sh = await printed(e, j.bytes, i, 0.5);
    res.push({
      page: i + 1,
      size: `${String(Math.round(pages[i]?.width ?? 0))}×${String(Math.round(pages[i]?.height ?? 0))}`,
      diff: diff(own, sh, 32),
    });
  }
  // Turned pages on fixed portrait A4, auto-rotate on: nothing cut off.
  const fixed = await printJob(e, turned, pages, base({ orientation: 'portrait' }), 'on', {
    gray: false,
  });
  await picture('turned-on-portrait-a4', await printed(e, fixed.bytes, 0, 0.8));
  checks.turnedAndCropped = { matchActual: res, qpdf: qpdfCheck(j.bytes, 'turned') };
}

// 4e. Mixed sheet sizes (Match page size and Fit on A3).
{
  const pages = await pageSizes(e, mixed);
  const match = await printJob(
    e,
    mixed,
    pages,
    base({ paper: 'match', handling: { mode: 'size', size: 'actual' } }),
    'on',
    { gray: false },
  );
  const fit = await printJob(e, mixed, pages, base({ paper: PAPERS.A3 }), 'on', { gray: false });
  checks.mixedSizes = {
    pages: pages.map((p) => `${String(Math.round(p.width))}×${String(Math.round(p.height))}`),
    matchSheets: match.sheets.map(
      (s) => `${String(Math.round(s.width))}×${String(Math.round(s.height))}`,
    ),
    fitA3Sheets: fit.sheets.map(
      (s) => `${String(Math.round(s.width))}×${String(Math.round(s.height))}`,
    ),
    qpdf: qpdfCheck(fit.bytes, 'mixed'),
  };
}

// 4e2. A selected area (the title block) printed on A4: the region clip on the vector route.
{
  const area = [
    {
      ...(a0Pages[0] as { pageIndex: number; width: number; height: number }),
      region: { x: 3370.39 - 720, y: 2383.94 - 300, width: 700, height: 260 },
    },
  ];
  const j = await printJob(e, a0Pdf, area, base({}), 'on', { gray: false });
  await picture('area-title-block-a4', await printed(e, j.bytes, 0, 1));
  checks.selectedArea = {
    sheets: j.sheets.length,
    kB: kB(j.bytes.length),
    qpdf: qpdfCheck(j.bytes, 'area'),
  };
}

// 4f. Encrypted (AES-128, open password): the sheet PDF keeps the security; the print frame's
// copy drops only the open password (same permission flags, random owner password).
{
  const pw = 'layers-open';
  const pages = await pageSizes(e, encrypted, pw);
  const j = await printJob(e, encrypted, pages, base({ paper: PAPERS.A3 }), 'on', {
    gray: false,
    password: pw,
  });
  const enc = (b: Uint8Array, name: string, p?: string) =>
    qpdf(b, name, '--show-encryption', ...(p ? [`--password=${p}`] : []))
      .split('\n')
      .filter((l) =>
        /^(R|P|User password|extract|print|modify|File is not encrypted|ERROR)/i.test(l.trim()),
      )
      .join('; ');
  const frameCopy = viewerCopy(e.mod, j.bytes, pw);
  const plainCopy = compact(e.mod, j.bytes, pw, FPDF_REMOVE_SECURITY);
  const opensWithout = await opened(e, j.bytes, () => true).catch(() => false);
  checks.encrypted = {
    source: enc(encrypted, 'enc-src', pw),
    sheets: enc(j.bytes, 'enc-sheets', pw),
    sheetsOpenWithoutPassword: opensWithout,
    sheetsQpdf: qpdfCheck(j.bytes, 'enc-sheets', pw),
    printFrameCopy: enc(frameCopy, 'enc-frame'),
    printFrameCopyQpdf: qpdfCheck(frameCopy, 'enc-frame'),
    removeSecurityCopy: enc(plainCopy, 'enc-plain'),
  };
  sample('encrypted-sheets-pw-layers-open', j.bytes);
  sample('encrypted-print-frame-copy', frameCopy);
  // 1.2.0's viewer route prints the print-ready copy, which keeps the open password (browser.ts checks the frame).
  const printReady = await opened(
    e,
    encrypted,
    (doc) => flattenForSheets(e.mod, doc, [0], 'on').bytes,
    pw,
  );
  sample('encrypted-print-ready-1.2.0', printReady);
  checks.encrypted = {
    ...(checks.encrypted as object),
    printReady120: enc(printReady, 'enc-ready', pw),
  };
}

// 4f2. The same file with restrictions (no copying, no changes, printing allowed), made with
// qpdf: the sheets and the viewer's copy must keep every restriction (rule 9).
{
  const pw = 'layers-open';
  const src = join(ROOT, 'test-results', 's39-restricted-src.pdf');
  const dst = join(ROOT, 'test-results', 's39-restricted.pdf');
  writeFileSync(src, encrypted);
  execFileSync('qpdf', [
    `--password=${pw}`,
    '--encrypt',
    pw,
    's39-owner',
    '128',
    '--use-aes=y',
    '--print=full',
    '--extract=n',
    '--modify=none',
    '--',
    src,
    dst,
  ]);
  const restricted = new Uint8Array(readFileSync(dst));
  const pages = await pageSizes(e, restricted, pw);
  const j = await printJob(e, restricted, pages, base({ paper: PAPERS.A3 }), 'on', {
    gray: false,
    password: pw,
  });
  const show = (b: Uint8Array, name: string, p?: string) =>
    qpdf(b, name, '--show-encryption', ...(p ? [`--password=${p}`] : []))
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => /^(P|User password|extract for any|print high|modify other)/.test(l))
      .join('; ');
  const copy = viewerCopy(e.mod, j.bytes, pw);
  checks.restricted = {
    source: show(restricted, 'res-src', pw),
    sheets: show(j.bytes, 'res-sheets', pw),
    viewerCopy: show(copy, 'res-copy'),
    viewerCopyQpdf: qpdfCheck(copy, 'res-copy'),
  };
  sample('encrypted-restricted-viewer-copy', copy);
}

// 4g. qpdf on every sheet PDF of section 1.
checks.qpdf = Object.fromEntries(Object.entries(jobs).map(([k, j]) => [k, qpdfCheck(j.bytes, k)]));

// 4h. pdf.js (Firefox's viewer), print intent: grayscale and layers.
{
  const pdfjs = await Pdfjs.start(4339);
  if (!pdfjs) checks.pdfjs = 'PDFJS_DIR not set';
  else {
    try {
      const k = 0.35;
      const g = await pdfjs.raster(jobs.a0MatchGray.bytes, 0, k, { intent: 'print', annots: true });
      await picture('gray-route1-pdfjs', g);
      const hidden = await withLayers(a0Pdf, { 7: false });
      const hj = await printJob(
        e,
        hidden,
        a0Pages,
        base({ paper: 'match', handling: { mode: 'size', size: 'actual' } }),
        'on',
        { gray: false },
      );
      const kk = 0.25;
      const box: Box = {
        x: Math.round(2000 * kk),
        y: Math.round((2383.94 - 1100) * kk),
        w: Math.round(400 * kk),
        h: Math.round(500 * kk),
      };
      const shown = await pdfjs.raster(jobs.a0Match.bytes, 0, kk, {
        intent: 'print',
        annots: true,
      });
      const off = await pdfjs.raster(hj.bytes, 0, kk, { intent: 'print', annots: true });
      const tile = await pdfjs.raster(jobs.a0TileA4Gray.bytes, 7, 1, {
        intent: 'print',
        annots: true,
      });
      checks.pdfjs = {
        version: pdfjs.version,
        grayMaxSaturation: maxSat(g),
        grayTileMaxSaturation: maxSat(tile),
        grayVsPdfium: diff(g, await printed(e, jobs.a0MatchGray.bytes, 0, k), 48),
        layers: { shown: count(shown, coloured, box), furnitureHidden: count(off, coloured, box) },
      };
    } finally {
      await pdfjs.stop();
    }
  }
}
checks.poppler = hasPoppler() ? popplerVersion() : 'not installed';
report.checks = checks;
log('checks', JSON.stringify(checks, null, 1));

// Pictures of a few sheets for the PR.
if (OUT) {
  await picture('sheet-contract-4up-1', await printed(e, jobs.contract4up.bytes, 1, 1.4));
  await picture('sheet-a0-tile-8', await printed(e, jobs.a0TileA4.bytes, 7, 1.4));
  await picture('sheet-a0-a3-gray', await printed(e, jobs.a0FitA3Gray.bytes, 0, 1));
  await picture('sheet-a1-tile-a3-3', await printed(e, jobs.denseA1TileA3.bytes, 2, 1));
  const overview = layoutSheets(a0Pages, tileA4).length;
  log('tile sheets', overview);
}
writeFileSync(JSON_OUT, `${JSON.stringify(report, null, 2)}\n`);
log(`wrote ${JSON_OUT}`);
