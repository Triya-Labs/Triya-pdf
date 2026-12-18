// Spike S38 (M16-03): the owner pack in Chromium's own PDF viewer (the Chrome
// and Edge viewer), for the owner's check: what each page should look like.
//   node --import ./spikes/shared/ts-ext.ts spikes/s38-stamps/viewer-shots.ts <out dir>
// Chromium only re-renders on a new tab, so each picture opens its own tab.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { FILES } from './pack.ts';

const DIR = fileURLToPath(new URL('../../Synthetic PDF Corpus/stamps/interop/', import.meta.url));
const out = process.argv[2];
if (!out) throw new Error('usage: viewer-shots.ts <out dir>');
mkdirSync(out, { recursive: true });

const fit = 'view=Fit';
const shots: { name: string; file: string; page: number; view: string }[] = [
  { name: 'S38-chrome-1-stamps-p1', file: FILES.stamps, page: 1, view: fit },
  { name: 'S38-chrome-1-stamps-p2', file: FILES.stamps, page: 2, view: fit },
  { name: 'S38-chrome-2-pictures-p1', file: FILES.pictures, page: 1, view: fit },
  { name: 'S38-chrome-3-sheets-p1', file: FILES.sheets, page: 1, view: fit },
  { name: 'S38-chrome-3-sheets-p5-moved', file: FILES.sheets, page: 5, view: fit },
  { name: 'S38-chrome-3-sheets-p7-rev-D', file: FILES.sheets, page: 7, view: fit },
  { name: 'S38-chrome-3-sheets-p33-turned-rev-D', file: FILES.sheets, page: 33, view: fit },
  { name: 'S38-chrome-3-sheets-p43-cropped', file: FILES.sheets, page: 43, view: fit },
  { name: 'S38-chrome-4-order-p1', file: FILES.order, page: 1, view: fit },
  { name: 'S38-chrome-4-order-p2', file: FILES.order, page: 2, view: fit },
];

const browser = await chromium.launch({
  executablePath: process.env.PW_CHROMIUM_EXECUTABLE ?? '/opt/pw-browsers/chromium',
});
const ctx = await browser.newContext({
  viewport: { width: 1400, height: 950 },
  deviceScaleFactor: 2,
});
for (const s of shots) {
  const tab = await ctx.newPage();
  await tab.goto(
    `${pathToFileURL(join(DIR, s.file)).href}#page=${String(s.page)}&toolbar=0&${s.view}`,
  );
  await tab.waitForTimeout(2500);
  await tab.screenshot({ path: join(out, `${s.name}.png`) });
  await tab.close();
  console.log(s.name);
}
await browser.close();
