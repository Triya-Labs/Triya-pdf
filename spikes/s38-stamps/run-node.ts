// Spike S38 (M16-03, D-98, ADR-039 Amendment 2): builds the owner pack and
// checks the stamps in every engine the container can run.
//   node --import ./spikes/shared/ts-ext.ts spikes/s38-stamps/run-node.ts [--pictures <dir>]
// Writes:
//   Synthetic PDF Corpus/stamps/interop/S38_*.pdf   (committed: the owner's test files)
//   test-results/s38-node.json                       (the numbers in RESULTS.md)
//   <dir>/pdfium-*.png, poppler-*.png, pdfjs-*.png with --pictures (not committed)
// pdf.js runs when PDFJS_DIR names a folder with pdfjs-dist installed (never a dependency).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodePng } from '../../src/workers/work/png.ts';
import { engine, open } from '../s34-measure-markups/engine.ts';
import { pdfiumPage } from '../s37-form-fields/raster.ts';
import { hasPoppler, Pdfjs, popplerRaster } from '../s35-layers/viewers.ts';
import {
  annotCost,
  orderFacts,
  pictureFacts,
  qpdfCheck,
  routeSizes,
  saveFacts,
  sheetFacts,
  stampFacts,
} from './check.ts';
import { packOrder, packPictures, packSheets, packStamps, type Pack } from './pack.ts';
import { areaPicture } from './pictures.ts';
import { readBack } from './readback.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const PACK_DIR = join(ROOT, 'Synthetic PDF Corpus/stamps/interop');
const JSON_OUT = join(ROOT, 'test-results/s38-node.json');
const arg = (k: string): string | undefined => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const PICS = arg('--pictures');

const e = await engine();
const log = (...a: unknown[]) => {
  console.log(...a);
};
const report: Record<string, unknown> = {};
const kB = (n: number) => `${(n / 1e3).toFixed(1)} kB`;

// ---------------------------------------------------------------- packs
mkdirSync(PACK_DIR, { recursive: true });
const stamps = await packStamps(e);
const pictures = await packPictures(e);
const sheets = await packSheets(e);
const order = await packOrder(e);
const packs: Pack[] = [stamps, pictures, sheets, order];
for (const p of packs) {
  writeFileSync(join(PACK_DIR, p.file), p.bytes);
  log(`${p.file}: ${kB(p.bytes.length)}`);
  for (const s of p.saves)
    log(`  save: ${s.name}: tail ${kB(s.tail)}, ${String(s.written.length)} objects`);
}
report.packs = packs.map((p) => ({
  file: p.file,
  size: p.bytes.length,
  saves: p.saves.map((s) => ({ name: s.name, tail: s.tail, objects: s.written.length })),
  notes: p.notes,
}));

// ---------------------------------------------------------------- checks
const checks: Record<string, unknown> = {};
// 1. Read back every stamp: kind, rect, words, icon name, our drawing, Triya data.
checks.readBack = Object.fromEntries(
  await Promise.all(packs.map(async (p) => [p.file, await readBack(p.bytes)] as const)),
);
// 2. Vector stamps: fonts shared per face, values change rewrote only their own objects.
checks.stamps = await stampFacts(e, stamps);
// 3. Picture stamps: soft mask kept, sizes of a 300 dpi picture and a vector copy.
checks.pictures = await pictureFacts(pictures);
// 4. Sixty sheets: one shared drawing, upright on turned and cropped sheets, the moved one.
checks.sheets = await sheetFacts(e, sheets);
checks.routes = await routeSizes(e);
// 5. Markup order: saved /Annots order, reopened order, the plugin's order, pop-ups.
checks.order = await orderFacts(e, order);
// 6. Ctrl+S: narrow incremental tails, no page content rewritten.
checks.saves = Object.fromEntries(
  await Promise.all(packs.map(async (p) => [p.file, await saveFacts(p)] as const)),
);
// 7. On screen: the plugin's picture per stamp against one page draw.
checks.onScreen = await annotCost(e, sheets.bytes, stamps.bytes);
// 8. qpdf.
checks.qpdf = Object.fromEntries(packs.map((p) => [p.file, qpdfCheck(p.bytes, p.file)]));
report.checks = checks;
log(
  'checks:',
  JSON.stringify(checks, (k, v: unknown) => (k === 'bytes' ? undefined : v), 1).slice(0, 9000),
);
mkdirSync(join(JSON_OUT, '..'), { recursive: true });
writeFileSync(
  JSON_OUT,
  JSON.stringify(report, (k, v: unknown) => (k === 'bytes' ? undefined : v), 1),
);

// ---------------------------------------------------------------- pictures
if (PICS) {
  mkdirSync(PICS, { recursive: true });
  const put = async (name: string, img: { width: number; height: number; rgba: Uint8Array }) => {
    writeFileSync(join(PICS, `${name}.png`), await encodePng(img.rgba, img.width, img.height));
  };
  const pdfjs = await Pdfjs.start();
  const pages: [Pack, number[]][] = [
    [stamps, [0, 1]],
    [pictures, [0, 1]],
    [sheets, [0, 4, 6, 22, 32, 42]],
    [order, [0, 1]],
  ];
  for (const [p, list] of pages) {
    const name = p.file.replace('.pdf', '');
    for (const i of list) {
      const tag = `${name}-p${String(i + 1)}`;
      await put(`pdfium-${tag}`, await pdfiumPage(e, p.bytes, i, 1.5));
      if (hasPoppler()) await put(`poppler-${tag}`, popplerRaster(p.bytes, i, 1.5, true));
      if (pdfjs)
        await put(
          `pdfjs-${tag}`,
          await pdfjs.raster(p.bytes, i, 1.5, { intent: 'display', annots: true }),
        );
    }
  }
  await pdfjs?.stop();
  // 800 %: the same corner of the page area, as the 300 dpi picture and as the vector copy.
  const doc = await open(e, pictures.bytes);
  for (const [name, area] of [
    ['area-picture', [70, 170, 130, 215]],
    ['area-vector', [340, 170, 400, 215]],
  ] as const) {
    const z = await areaPicture(e, doc.id, 0, [...area], 576, true);
    writeFileSync(join(PICS, `pdfium-S38_2-${name}-800.png`), z.png);
  }
  await e.native.closeDocument(doc).toPromise();
}
