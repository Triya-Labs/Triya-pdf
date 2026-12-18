// Spike S39 (M16-04, D-97): the two print routes in Chromium (the engine of
// Chrome and of Edge's built-in viewer before its switch to a new engine), under
// the app's own CSP (public/_headers, with ADR-013's `frame-src blob:`).
//   node --import ./spikes/shared/ts-ext.ts spikes/s39-print-sheets/browser.ts <sheet dir> [<out dir>]
// <sheet dir> is run-node.ts's --out folder. Checks:
//   1. viewer route: each sheet PDF as a blob: in a frame (the one frame-src
//      blob: use): does Chromium's viewer load and draw it?
//   2. the 1.2.0 print-ready copy of a file with an open password in the
//      same frame, and the viewer's copy (open password dropped, restrictions kept);
//   3. picture route: a print document whose sheets name their paper with
//      `@page <name> { size: … }`, saved with Chromium's own print to PDF
//      (page.pdf, preferCSSPageSize): does each sheet keep its size?
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { PdfReader } from '../../src/model/pdf/reader.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const dir = process.argv[2] ?? '';
const out = process.argv[3] ?? dir;
if (!dir) throw new Error('usage: browser.ts <sheet dir> [<out dir>]');
const CSP =
  /Content-Security-Policy:\s*(.+)/
    .exec(readFileSync(join(ROOT, 'public/_headers'), 'utf8'))?.[1]
    ?.trim() ?? '';
const ORIGIN = 'https://s39.test';

const browser = await chromium.launch({
  executablePath: process.env.PW_CHROMIUM_EXECUTABLE ?? '/opt/pw-browsers/chromium',
});
const ctx = await browser.newContext({
  viewport: { width: 1200, height: 900 },
  deviceScaleFactor: 1,
});
await ctx.route(`${ORIGIN}/**`, (route) =>
  route.fulfill({
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CSP },
    body: '<!doctype html><html><body style="margin:0;background:#eee"></body></html>',
  }),
);
const report: Record<string, unknown> = { csp: CSP, chromium: browser.version() };

// ------------------------------------------------------------ 1–2. viewer route
const page = await ctx.newPage();
const violations: string[] = [];
page.on('console', (m) => {
  if (/Content Security Policy|Refused/.test(m.text())) violations.push(m.text().slice(0, 160));
});
await page.goto(`${ORIGIN}/`);
report.pdfViewerEnabled = await page.evaluate(() => navigator.pdfViewerEnabled);
const frames: Record<string, unknown> = {};
for (const name of [
  'sheets-contract4up',
  'sheets-a0TileA4Gray',
  'encrypted-print-ready-1.2.0',
  'encrypted-print-frame-copy',
  'encrypted-restricted-viewer-copy',
]) {
  const b64 = readFileSync(join(dir, `${name}.pdf`)).toString('base64');
  const t0 = Date.now();
  const loaded = await page.evaluate(
    async ([data]) => {
      document.body.replaceChildren();
      const bytes = Uint8Array.from(atob(data ?? ''), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      const f = document.createElement('iframe');
      f.style.cssText = 'width:1180px;height:880px;border:0';
      const ok = new Promise<boolean>((resolve) => {
        f.addEventListener('load', () => {
          resolve(true);
        });
        setTimeout(() => {
          resolve(false);
        }, 15000);
      });
      f.src = url;
      document.body.append(f);
      return ok;
    },
    [b64],
  );
  await page.waitForTimeout(2500);
  await page.screenshot({ path: join(out, `chrome-frame-${name}.png`) });
  frames[name] = { loaded, ms: Date.now() - t0 };
}
report.viewerFrames = frames;
report.cspViolations = violations;

// ------------------------------------------------------------ 3. picture route paper sizes
// Two sheets: A4 portrait and A3 landscape, each named in its own @page rule
// (today's print frame names only "portrait" and "landscape").
const sheetsCss = `
@page a4p { size: 595.28pt 841.89pt; margin: 0; }
@page a3l { size: 1190.55pt 841.89pt; margin: 0; }
@page portrait { size: portrait; margin: 0; }
@page landscape { size: landscape; margin: 0; }
html, body { margin: 0; padding: 0; }
.s { break-after: page; display: flex; align-items: center; justify-content: center; font: 40px sans-serif; overflow: hidden; }
.s:last-child { break-after: auto; }
`;
async function printSizes(kind: 'named' | 'today'): Promise<string[]> {
  const p = await ctx.newPage();
  await p.goto(`${ORIGIN}/`);
  await p.evaluate(
    ([css, k]) => {
      const st = document.createElement('style');
      st.textContent = css ?? '';
      document.head.append(st);
      const add = (cls: string, w: string, h: string, text: string) => {
        const d = document.createElement('div');
        d.className = 's';
        d.style.page = cls;
        d.style.width = w;
        d.style.height = h;
        d.textContent = text;
        document.body.append(d);
      };
      if (k === 'named') {
        add('a4p', '595.28pt', '841.89pt', 'A4 portrait');
        add('a3l', '1190.55pt', '841.89pt', 'A3 landscape');
      } else {
        add('portrait', '100vw', '100vh', 'portrait');
        add('landscape', '100vw', '100vh', 'landscape');
      }
    },
    [sheetsCss, kind],
  );
  const pdf = await p.pdf({ preferCSSPageSize: true, printBackground: true });
  writeFileSync(join(out, `chrome-print-frame-${kind}.pdf`), pdf);
  await p.close();
  const r = await PdfReader.open(new Uint8Array(pdf));
  const pages = await r.pages();
  const sizes: string[] = [];
  for (const pg of pages) {
    const mb = await r.resolve(pg.dict.get('MediaBox'));
    const n = Array.isArray(mb) ? mb.map((v) => (typeof v === 'number' ? Math.round(v) : 0)) : [];
    sizes.push(`${String((n[2] ?? 0) - (n[0] ?? 0))}×${String((n[3] ?? 0) - (n[1] ?? 0))}`);
  }
  return sizes;
}
report.pictureRoutePaper = {
  namedPages: await printSizes('named'),
  todaysKeywords: await printSizes('today'),
};

await browser.close();
writeFileSync(join(ROOT, 'test-results/s39-browser.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
