// Spike S37 (M16-02): the owner pack in Chromium's own PDF viewer (the Chrome
// and Edge viewer, PDFium with its form scripts on), for the owner's check,
// and one typed date: does the viewer run the date marker scripts?
//   node --import ./spikes/shared/ts-ext.ts spikes/s37-form-fields/viewer-shots.ts <out dir>
// Chromium only re-renders on a new tab, so each picture opens its own tab.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const DIR = fileURLToPath(new URL('../../Synthetic PDF Corpus/forms/interop/', import.meta.url));
const out = process.argv[2];
if (!out) throw new Error('usage: viewer-shots.ts <out dir>');
mkdirSync(out, { recursive: true });

const shots: { name: string; file: string; page: number; view: string }[] = [
  { name: 'chrome-1-buttons-p1', file: 'S37_1_buttons.pdf', page: 1, view: 'view=Fit' },
  { name: 'chrome-1-buttons-p2', file: 'S37_1_buttons.pdf', page: 2, view: 'view=Fit' },
  { name: 'chrome-2-image-fields', file: 'S37_2_image_fields.pdf', page: 1, view: 'view=Fit' },
  { name: 'chrome-3-date-fields', file: 'S37_3_date_fields.pdf', page: 1, view: 'view=Fit' },
  {
    name: 'chrome-4-signature-fields',
    file: 'S37_4_signature_fields.pdf',
    page: 1,
    view: 'view=Fit',
  },
  {
    name: 'chrome-5-signed-elsewhere',
    file: 'S37_5_signed_elsewhere.pdf',
    page: 1,
    view: 'view=Fit',
  },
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

// Typing dates: Tab to Date1, type an ISO date, Tab on; Tab to Date2 and type
// text that is not a date. A viewer that runs the marker scripts keeps the
// first and refuses the second with a message.
const tab = await ctx.newPage();
const dialogs: string[] = [];
tab.on('dialog', (d) => {
  dialogs.push(d.message());
  void d.dismiss();
});
await tab.goto(
  `${pathToFileURL(join(DIR, 'S37_3_date_fields.pdf')).href}#page=1&toolbar=0&zoom=100,0,0`,
);
await tab.waitForTimeout(2500);
await tab.mouse.click(1200, 900);
await tab.keyboard.press('Tab');
await tab.keyboard.type('2026-12-25');
await tab.keyboard.press('Tab');
await tab.keyboard.type('hello');
await tab.keyboard.press('Tab');
await tab.waitForTimeout(1500);
await tab.screenshot({ path: join(out, 'chrome-3-dates-typed.png') });
writeFileSync(join(out, 'chrome-3-dates-typed.json'), JSON.stringify({ dialogs }, null, 1));
console.log('dialogs:', dialogs);
await browser.close();
