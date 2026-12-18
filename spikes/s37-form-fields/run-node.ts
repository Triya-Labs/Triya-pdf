// Spike S37 (M16-02, D-96, ADR-039 Amendment 1): builds the owner pack and
// checks the four new field kinds in every engine the container can run.
//   node --import ./spikes/shared/ts-ext.ts spikes/s37-form-fields/run-node.ts [--pictures <dir>]
// Writes:
//   Synthetic PDF Corpus/forms/interop/S37_*.pdf   (committed: the owner's test files)
//   test-results/s37-node.json                      (the numbers in RESULTS.md)
//   <dir>/pdfium-*.png, poppler-*.png with --pictures (not committed)
// The certificate check needs pyHanko (MIT) in a local virtual environment, run
// only here (PYHANKO=<path to the pyhanko command>), and openssl; without them
// S37_5 is not rebuilt and the report says so.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodePng } from '../../src/workers/work/png.ts';
import { engine } from '../s34-measure-markups/engine.ts';
import { hasPoppler, popplerRaster } from '../s35-layers/viewers.ts';
import {
  combineFacts,
  drawn,
  engineFacts,
  pdfiumClick,
  printBands,
  printReady,
  redactFacts,
  saveFacts,
  signElsewhere,
} from './check.ts';
import { FILES, packButtons, packDates, packImages, packSignatures, type Pack } from './pack.ts';
import { pdfiumPage } from './raster.ts';
import { readFields } from './readback.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const PACK_DIR = join(ROOT, 'Synthetic PDF Corpus/forms/interop');
const JSON_OUT = join(ROOT, 'test-results/s37-node.json');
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

// ---------------------------------------------------------------- packs
mkdirSync(PACK_DIR, { recursive: true });
const packs: Pack[] = [];
for (const build of [packButtons, packImages, packDates, packSignatures]) {
  const p = await build(e);
  packs.push(p);
  writeFileSync(join(PACK_DIR, p.file), p.bytes);
  log(`${p.file}: ${(p.bytes.length / 1e3).toFixed(1)} kB`);
  for (const s of p.steps)
    log(
      `  change: ${s.name}: ${String(s.objects)} objects, build ${s.ms.build.toFixed(0)} ms, apply ${s.ms.apply.toFixed(0)} ms`,
    );
  for (const s of p.saves)
    log(
      `  save:   ${s.name}: tail ${(s.tail / 1e3).toFixed(1)} kB, ${String(s.written.length)} objects`,
    );
}
const [pButtons, pImages, pDates, pSigs] = packs as [Pack, Pack, Pack, Pack];
report.packs = packs.map((p) => ({ file: p.file, bytes: p.bytes.length, steps: p.steps }));

// ---------------------------------------------------------------- checks
const checks: Record<string, unknown> = {};
const qpdf = (bytes: Uint8Array, name: string): string => {
  const path = join(ROOT, 'test-results', `s37-${name}`);
  mkdirSync(join(ROOT, 'test-results'), { recursive: true });
  writeFileSync(path, bytes);
  try {
    execFileSync('qpdf', ['--check', path], { stdio: 'pipe' });
    return 'ok';
  } catch (err) {
    if ((err as { code?: string }).code === 'ENOENT') return 'qpdf not installed';
    return `ERRORS: ${String((err as { stdout?: Buffer }).stdout ?? err).slice(0, 300)}`;
  }
};

// 1. The object layer's reading (as M16-09/M16-10 will recognise the kinds).
checks.readBack = Object.fromEntries(
  await Promise.all(packs.map(async (p) => [p.file, await readFields(p.bytes)] as const)),
);
// 2. What EmbedPDF's engine tells the form plugin, PDFium's script reader and hit test.
checks.engine = Object.fromEntries(
  await Promise.all(packs.map(async (p) => [p.file, await engineFacts(e, p.bytes)] as const)),
);
// 3. Ctrl+S: narrow incremental tails; no page content stream ever rewritten.
checks.saves = Object.fromEntries(
  await Promise.all(packs.map(async (p) => [p.file, await saveFacts(p)] as const)),
);
// 4. Drawn: PDFium with its fields (FFLDraw), Poppler, and the print-ready flatten.
checks.drawn = Object.fromEntries(
  await Promise.all(packs.map(async (p) => [p.file, await drawn(e, p.bytes)] as const)),
);
// 5. The print-ready flatten keeps no field and no script.
const flat = await Promise.all(
  packs.map(async (p) => [p.file, await readFields(await printReady(e, p.bytes))] as const),
);
checks.flattened = Object.fromEntries(
  flat.map(([f, r]) => [f, { fields: r.fields.length, scripts: r.scripts.length }]),
);
// 6. Today's print (picture route): form fields with markups on and off.
checks.printBands = await printBands(e, pButtons.bytes);
// 7. A click forwarded to PDFium's own form handler (the app never forwards one).
checks.pdfiumClick = {
  ResetForm: await pdfiumClick(e, pButtons.bytes, 'ResetForm'),
  ReadOnly: await pdfiumClick(e, pButtons.bytes, 'ReadOnly'),
  PrintForm: await pdfiumClick(e, pButtons.bytes, 'PrintForm'),
  OpenLink: await pdfiumClick(e, pButtons.bytes, 'OpenLink'),
};
// 8. Redaction: what the scripts and kinds become.
checks.redaction = {
  dates: await redactFacts(e, pDates.bytes),
  images: await redactFacts(e, pImages.bytes),
};
// 9. qpdf.
checks.qpdf = Object.fromEntries(packs.map((p) => [p.file, qpdf(p.bytes, p.file)]));
// 10. Combine Files keeps every field's kind, script, action, picture and Triya data.
{
  const c = await combineFacts(packs);
  checks.combine = { ...c, qpdf: qpdf(c.bytes, 'combined.pdf') };
}

// ---------------------------------------------------------------- signing elsewhere
const signed = await signElsewhere(pSigs.bytes, ['Signature2', 'Signature3']);
if (signed) {
  writeFileSync(join(PACK_DIR, FILES.signed), signed.bytes);
  const rb = await readFields(signed.bytes);
  checks.signedElsewhere = {
    tool: signed.tool,
    pyhanko: signed.pyhanko,
    triya: signed.triya,
    fields: rb.fields.map((f) => ({
      name: f.name,
      signed: f.signed,
      visual: f.visual,
      apHasImage: f.apHasImage,
    })),
    drawn: await drawn(e, signed.bytes),
    qpdf: qpdf(signed.bytes, FILES.signed),
  };
} else checks.signedElsewhere = 'pyHanko not available: S37_5 not rebuilt';
report.checks = checks;
log(
  'checks:',
  JSON.stringify(checks, (k, v: unknown) => (k === 'bytes' ? undefined : v), 1).slice(0, 6000),
);

mkdirSync(join(JSON_OUT, '..'), { recursive: true });
writeFileSync(
  JSON_OUT,
  JSON.stringify(report, (k, v: unknown) => (k === 'bytes' ? undefined : v), 1),
);

if (PICS) {
  mkdirSync(PICS, { recursive: true });
  const put = async (name: string, img: { width: number; height: number; rgba: Uint8Array }) => {
    writeFileSync(join(PICS, `${name}.png`), await encodePng(img.rgba, img.width, img.height));
  };
  const all: [string, Uint8Array, number][] = packs.map((p) => [
    p.file.replace('.pdf', ''),
    p.bytes,
    p === pButtons ? 2 : 1,
  ]);
  if (signed) all.push([FILES.signed.replace('.pdf', ''), signed.bytes, 1]);
  for (const [name, bytes, n] of all)
    for (let i = 0; i < n; i++) {
      await put(`pdfium-${name}-p${String(i + 1)}`, await pdfiumPage(e, bytes, i, 1.5));
      if (hasPoppler())
        await put(`poppler-${name}-p${String(i + 1)}`, popplerRaster(bytes, i, 1.5, true));
    }
  await put(
    'pdfium-S37_1_buttons-p1-print-ready',
    await pdfiumPage(e, await printReady(e, pButtons.bytes), 0, 1.5),
  );
}
