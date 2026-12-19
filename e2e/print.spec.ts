import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { hasQpdf, OWNER_PW, qpdfEncrypt, USER_PW } from './fixtures/encrypted.ts';
import { PRINT_REVIEW_LONG, printReviewPdf } from './fixtures/comments.ts';
import { fullFormPdf, printPdf } from './fixtures/generate.ts';
import { makeSigner, signedPdf } from './fixtures/signed.ts';
import { cap, drop } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';
import { printCalls, stubFramePrint } from './support/printStub.ts';

// M16-08 (D-97, ADR-039 Amendment 3): one Print dialog with a live sheet
// preview and two buttons. The Work worker flattens a print copy by Print what
// and builds sheet PDFs from it; Print sends them through the browser's PDF
// viewer (Chrome, Edge) or as pictures in a hidden frame sized in points
// (Firefox, Safari, Print as image); Save as PDF writes them as a new file.
// Headless Chromium has no print dialog: the frames' print() is counted and
// the print document or saved file is inspected instead.

const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');
const latin1 = (u: Uint8Array) => Buffer.from(u).toString('latin1');
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Print' });
const tabs = (page: Page) => page.getByRole('tablist', { name: 'Open documents' }).getByRole('tab');
const printButton = (d: Locator) => d.getByRole('button', { name: 'Print', exact: true });

/** qpdf --check status, and the file with streams uncompressed (null without qpdf). */
function qpdf(bytes: Uint8Array, password = ''): { check: number | null; qdf: string } | null {
  if (!hasQpdf()) return null;
  const dir = mkdtempSync(join(tmpdir(), 'triya-print-'));
  const f = join(dir, 'out.pdf');
  writeFileSync(f, bytes);
  const pw = `--password=${password}`;
  const check = spawnSync('qpdf', [pw, '--check', f]).status;
  const qdf = spawnSync('qpdf', [
    pw,
    '--decrypt',
    '--qdf',
    '--object-streams=disable',
    f,
    '-',
  ]).stdout;
  return { check, qdf: latin1(qdf) };
}

/** Each page's MediaBox in a qdf dump, in page order. */
const mediaBoxes = (qdf: string): number[][] =>
  [...qdf.matchAll(/\/MediaBox \[\s*([\d.\s-]+)\]/g)].map((m) =>
    (m[1] ?? '').trim().split(/\s+/).map(Number),
  );

interface PrintedSheet {
  page: string;
  width: string;
  bands: { w: number; h: number }[];
}

/** The picture print document: its CSS and each sheet's named page, width and band sizes. */
const printDocument = (page: Page): Promise<{ css: string; sheets: PrintedSheet[] }> =>
  page.evaluate(() => {
    const doc = document.querySelector<HTMLIFrameElement>('iframe.print-frame')?.contentDocument;
    if (!doc) return { css: '', sheets: [] };
    const win = doc.defaultView;
    return {
      css: [...doc.querySelectorAll('style')].map((s) => s.textContent).join('\n'),
      sheets: [...doc.querySelectorAll<HTMLElement>('.sheet')].map((s) => {
        const style = win?.getComputedStyle(s);
        return {
          page: style?.getPropertyValue('page') ?? '',
          width: style?.width ?? '',
          bands: [...s.querySelectorAll('img')].map((i) => ({
            w: i.naturalWidth,
            h: i.naturalHeight,
          })),
        };
      }),
    };
  });

/** RGBA of a pixel of sheet `s` (x, y in the sheet's picture, across its bands). */
const pixel = (page: Page, s: number, x: number, y: number): Promise<number[]> =>
  page.evaluate(
    ([s, x, y]) => {
      const doc = document.querySelector<HTMLIFrameElement>('iframe.print-frame')?.contentDocument;
      let top = 0;
      for (const img of doc?.querySelectorAll('.sheet')[s]?.querySelectorAll('img') ?? []) {
        if (y >= top + img.naturalHeight) {
          top += img.naturalHeight;
          continue;
        }
        const c = document.createElement('canvas');
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const ctx = c.getContext('2d');
        if (!ctx) return [];
        ctx.drawImage(img, 0, 0);
        return [...ctx.getImageData(x, y - top, 1, 1).data];
      }
      return [];
    },
    [s, x, y] as const,
  );

async function openFixture(page: Page, bytes = printPdf(), name = 'print.pdf'): Promise<void> {
  await drop(page, [{ name, b64: b64(bytes) }]);
  await page.locator('[data-page="0"] img.page-preview').waitFor();
}

/** Downloads instead of the save picker, so the saved bytes can be read. */
async function noFilePickers(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showOpenFilePicker', { value: undefined });
    Object.defineProperty(window, 'showSaveFilePicker', { value: undefined });
  });
}

async function saveAsPdf(page: Page, d: Locator): Promise<{ name: string; bytes: Uint8Array }> {
  const download = page.waitForEvent('download');
  await d.getByRole('button', { name: 'Save as PDF…' }).click();
  const file = await download;
  await expect(d).toHaveCount(0);
  return {
    name: file.suggestedFilename(),
    bytes: new Uint8Array(readFileSync(await file.path())),
  };
}

test('Ctrl+P: the sheet preview, then pictures sized in points, one paper per sheet @smoke', async ({
  page,
}) => {
  await stubFramePrint(page); // no PDF viewer: the picture route
  await page.goto('/');
  await openFixture(page);
  await page.keyboard.press('Control+P');
  const d = dialog(page);
  await expect(d).toBeVisible();
  await d.getByRole('combobox', { name: 'Paper size' }).selectOption('A4');
  await expect(d.getByTestId('print-count')).toHaveText('3 pages will print on 3 sheets.');
  await expect(d.getByTestId('print-system-note')).toHaveText(
    'The next dialog sets the printer, copies and two-sided printing. Choose A4 paper there.',
  );
  await expect(d).toContainText('This browser prints the sheets as pictures.');
  const preview = d.getByRole('img', { name: 'Sheet 1 of 3 as it will print' });
  await expect(preview).toHaveAttribute('data-sheet', '0');
  await expect(d.getByTestId('print-preview-caption')).toHaveText('Sheet 1 of 3 · A4 · 100%');
  const { violations } = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  await d.getByRole('button', { name: 'Next sheet' }).click();
  await expect(d.getByRole('img', { name: 'Sheet 2 of 3 as it will print' })).toHaveAttribute(
    'data-sheet',
    '1',
  );
  await expect(d.getByRole('textbox', { name: 'Sheet number' })).toHaveValue('2');

  await printButton(d).click();
  await expect.poll(() => printCalls(page)).toBe(1);
  await expect(d).toHaveCount(0);
  const { css, sheets } = await printDocument(page);
  // Portrait, landscape (turned to fit) and the /Rotate 90 page: one named
  // @page per paper in points, never viewport units (1.2.0 put two mixed
  // sheets on three papers).
  expect(css).toContain('@page s0 { size: 595.28pt 841.89pt; margin: 0; }');
  expect(css).toContain('@page s1 { size: 841.89pt 595.28pt; margin: 0; }');
  expect(css).not.toMatch(/\d(vw|vh)\b/);
  expect(sheets.map((s) => s.page)).toEqual(['s0', 's1', 's1']);
  // A4 at 150 DPI: 1240 × 1754 px in two bands (1,024 + 730 rows).
  expect(sheets[0]?.bands).toEqual([
    { w: 1240, h: 1024 },
    { w: 1240, h: 730 },
  ]);
  expect(sheets[2]?.bands[0]?.w).toBe(1754);
  // The printable square is red; the screen-only one isn't printed (x 450, y 740 pt).
  const px = (x: number, y: number) =>
    pixel(page, 0, Math.round((x * 150) / 72), Math.round((y * 150) / 72));
  expect(await px(100, 90)).toEqual([255, 0, 0, 255]);
  expect((await px(450, 740)).slice(0, 3)).toEqual([255, 255, 255]);

  // The paper is kept for next time; the pages are not.
  await page.getByTestId('document-view').focus();
  await page.keyboard.press('Control+P');
  await expect(d.getByRole('combobox', { name: 'Paper size' })).toHaveValue('A4');
  await expect(d.getByRole('radio', { name: 'All pages' })).toBeChecked();
});

test('pages, size, paper and Print what: checked as typed; Save as PDF writes those sheets', async ({
  page,
}) => {
  test.skip(!hasQpdf(), 'qpdf reads the saved file');
  await noFilePickers(page);
  await page.goto('/');
  await openFixture(page);
  await page.getByTestId('file-tab').click();
  const backstage = page.getByTestId('backstage');
  await backstage.getByRole('button', { name: 'Print' }).first().click();
  await backstage.getByRole('region').getByRole('button', { name: 'Print' }).click();
  const d = dialog(page);

  // Pages: a typed range, then odd pages in reverse order.
  await d.getByRole('radio', { name: 'Pages:' }).check();
  const range = d.getByRole('textbox', { name: 'Page range' });
  await range.fill('x');
  await expect(range).toHaveAccessibleDescription('Use page numbers and ranges, e.g. 1-3, 8.');
  await expect(printButton(d)).toBeDisabled();
  await range.fill('4');
  await expect(range).toHaveAccessibleDescription('Some pages are not in this document.');
  await range.fill('1-3');
  await d.getByRole('combobox', { name: 'Odd or even' }).selectOption('odd');
  await d.getByRole('checkbox', { name: 'Reverse order' }).check();
  await expect(d.getByTestId('print-count')).toHaveText('2 pages will print on 2 sheets.');

  // Size: a custom percent is checked, then actual size.
  const scaling = d.getByRole('combobox', { name: 'Page scaling' });
  await scaling.selectOption('custom');
  const pct = d.getByRole('spinbutton', { name: 'Scale (%)' });
  await pct.fill('5');
  await expect(pct).toHaveAccessibleDescription('Enter a scale from 10 to 400 %.');
  await expect(printButton(d)).toBeDisabled();
  await scaling.selectOption('actual');

  // Paper: A3 landscape with 10 mm margins.
  await d.getByRole('combobox', { name: 'Units' }).selectOption('mm');
  await d.getByRole('combobox', { name: 'Paper size' }).selectOption('A3');
  await d.getByRole('combobox', { name: 'Orientation' }).selectOption('landscape');
  await d.getByRole('textbox', { name: 'Margins (mm)' }).fill('10');
  await expect(d.getByTestId('print-preview-caption')).toHaveText('Sheet 1 of 2 · A3 · 100%');

  // Output and Print what: grayscale, markups only.
  await d.getByRole('checkbox', { name: 'Grayscale' }).check();
  await d.getByRole('combobox', { name: 'Content' }).selectOption('only');
  await expect(d.getByRole('img', { name: 'Sheet 1 of 2 as it will print' })).toHaveAttribute(
    'data-sheet',
    '0',
  );

  const saved = await saveAsPdf(page, d);
  expect(saved.name).toBe('print (print-ready).pdf');
  const text = latin1(saved.bytes);
  expect(text).not.toContain('/Annots');
  expect(text).not.toContain('/AcroForm');
  const q = qpdf(saved.bytes);
  expect(q?.check).toBe(0);
  const qdf = q?.qdf ?? '';
  expect(qdf).toMatch(/\/Count 2\b/);
  // Two landscape A3 sheets.
  expect(mediaBoxes(qdf).map((b) => b.map(Math.round))).toEqual([
    [0, 0, 1191, 842],
    [0, 0, 1191, 842],
  ]);
  expect(qdf).toContain('/Luminosity'); // grayscale, still vector
  expect(qdf).not.toMatch(/\/Subtype\s*\/Image/);
  // Markups only: page 1's red square, without page 1's bar or page 3's square.
  expect(qdf).toContain('1 0 0 rg 0 0 100 100 re f');
  expect(qdf).not.toContain('50 602 250 40 re f');
  expect(qdf).not.toContain('50 50 100 100 re f');
});

test('Export Print-Ready PDF: Match page size at actual size; a filled form saves with its fields; the tab is untouched', async ({
  page,
}) => {
  await noFilePickers(page);
  await page.goto('/');
  await openFixture(page, fullFormPdf(), 'form.pdf');
  const name = page.getByRole('textbox', { name: 'name field' });
  await name.fill('Changed');
  await name.press('Enter');
  const id = ((await cap(page, 'open', 'state')) as { activeId: string }).activeId;
  expect(await cap(page, 'save', 'addSquares', id, 1)).toBeNull();
  await expect(tabs(page).first()).toHaveAccessibleName(/unsaved/);

  await page.getByTestId('file-tab').click();
  const backstage = page.getByTestId('backstage');
  await backstage.getByRole('button', { name: 'Export Print-Ready PDF' }).first().click();
  await backstage
    .getByRole('region')
    .getByRole('button', { name: 'Export Print-Ready PDF' })
    .click();
  const d = dialog(page);
  await expect(d).toBeVisible();
  await expect(d.getByRole('combobox', { name: 'Paper size' })).toHaveValue('match');
  await expect(d.getByRole('combobox', { name: 'Page scaling' })).toHaveValue('actual');
  await expect(d.getByRole('combobox', { name: 'Content' })).toHaveValue('on');
  await expect(d.getByRole('button', { name: 'Save as PDF…' })).toBeFocused();
  await expect(d.getByTestId('print-signed')).toHaveCount(0);

  const saved = await saveAsPdf(page, d);
  expect(saved.name).toBe('form (print-ready).pdf');
  const text = latin1(saved.bytes);
  expect(text).not.toContain('/AcroForm');
  expect(text).not.toContain('/Annots');
  expect(text).not.toMatch(/\/Subtype\s*\/Image/); // vector
  const q = qpdf(saved.bytes);
  if (q) {
    expect(q.check).toBe(0);
    expect(q.qdf).toContain('(Changed)'); // the unsaved value, with the fields (1.2.0 dropped them)
    expect(q.qdf).not.toContain('(Initial)');
  }
  // The open document is as it was, its unsaved changes still there.
  await expect(tabs(page).first()).toHaveAccessibleName(/unsaved/);
  await expect(name).toHaveValue('Changed');

  // A signed document warns.
  await drop(page, [
    { name: 'signed.pdf', b64: b64(await signedPdf(await makeSigner('Print Test'))) },
  ]);
  await expect(page.getByRole('tab', { name: 'signed.pdf', exact: true })).toBeVisible();
  await page.keyboard.press('Control+P');
  await expect(d.getByTestId('print-signed')).toHaveText(
    'This document is digitally signed. Printed sheets and a saved PDF carry no valid signature.',
  );
});

test('cancel stops the job: no print, no error, the dialog stays', async ({ page, pdfs }) => {
  await stubFramePrint(page);
  await page.goto('/');
  await openFixture(page, pdfs.contract(200), 'contract.pdf');
  await page.keyboard.press('Control+P');
  const d = dialog(page);
  await d.getByRole('checkbox', { name: 'Print as image' }).check();
  await d.getByRole('combobox', { name: 'Quality' }).selectOption('high');
  await printButton(d).click();
  await expect(d.getByRole('progressbar', { name: 'Preparing to print' })).toBeVisible();
  await d.getByRole('button', { name: 'Cancel' }).click();
  await expect(d.getByRole('progressbar', { name: 'Preparing to print' })).toHaveCount(0);
  await expect(printButton(d)).toBeEnabled();
  await expect(d.getByRole('alert')).toHaveCount(0);
  expect(await printCalls(page)).toBe(0);
  await expect(page.locator('iframe.print-frame')).toHaveCount(0);
});

test('rule 9: print denied disables Print and Export Print-Ready; low quality only prints standard pictures', async ({
  page,
}) => {
  test.skip(!hasQpdf(), 'qpdf is needed to make the encrypted fixtures');
  await page.goto('/');
  await openFixture(page, qpdfEncrypt(printPdf(), '', OWNER_PW, ['256', '--print=none']), 'no.pdf');
  await page.keyboard.press('Control+P');
  await expect(dialog(page)).toHaveCount(0);
  await expect(
    page.getByRole('toolbar', { name: 'Quick access' }).getByRole('button', { name: 'Print' }),
  ).toHaveAttribute('aria-disabled', 'true');
  await page.getByTestId('file-tab').click();
  const backstage = page.getByTestId('backstage');
  await backstage.getByRole('button', { name: 'Export Print-Ready PDF' }).first().click();
  await expect(
    backstage.getByRole('region').getByRole('button', { name: 'Export Print-Ready PDF' }),
  ).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');

  const low = qpdfEncrypt(printPdf(), '', OWNER_PW, ['256', '--print=low']);
  await drop(page, [{ name: 'low.pdf', b64: b64(low) }]);
  await expect(page.getByRole('tab', { name: 'low.pdf' })).toBeVisible();
  await page.keyboard.press('Control+P');
  const d = dialog(page);
  await expect(d.getByRole('checkbox', { name: 'Print as image' })).toBeChecked();
  await expect(d.getByRole('checkbox', { name: 'Print as image' })).toBeDisabled();
  await expect(d.getByRole('combobox', { name: 'Quality' })).toHaveValue('standard');
  await expect(d.getByRole('combobox', { name: 'Quality' })).toBeDisabled();
  await expect(d).toContainText(
    "The document's security settings allow standard quality only, so the sheets print as pictures.",
  );
});

test("print through the browser's PDF viewer: an open-password file prints with no hidden prompt", async ({
  page,
  guard,
}) => {
  test.skip(!hasQpdf(), 'qpdf makes and reads the encrypted file');
  // Record the PDFs made for frames, and count print() in the viewer frame
  // (init scripts also run in child frames).
  await page.addInitScript(() => {
    const w = window as unknown as { pdfBlobs?: Blob[]; viewerPrints?: number };
    if (window.top === window) {
      w.pdfBlobs = [];
      w.viewerPrints = 0;
      const create = URL.createObjectURL.bind(URL);
      URL.createObjectURL = (o: Blob | MediaSource) => {
        if (o instanceof Blob && o.type === 'application/pdf') w.pdfBlobs?.push(o);
        return create(o);
      };
    } else if (location.protocol === 'blob:') {
      window.print = () => {
        const top = window.top as unknown as { viewerPrints: number };
        top.viewerPrints++;
      };
    }
  });
  await page.goto('/');
  // CI's headless Chromium has no built-in PDF viewer: it prints pictures (first test).
  test.skip(
    !(await page.evaluate(() => navigator.pdfViewerEnabled)),
    'this browser has no built-in PDF viewer',
  );
  const locked = qpdfEncrypt(printPdf(), USER_PW, OWNER_PW, ['256', '--modify=none']);
  await drop(page, [{ name: 'locked.pdf', b64: b64(locked) }]);
  await page
    .getByRole('dialog', { name: 'Password required' })
    .getByLabel('Password')
    .fill(USER_PW);
  await page.keyboard.press('Enter');
  await page.locator('[data-page="0"] img.page-preview').waitFor();
  await page.keyboard.press('Control+P');
  const d = dialog(page);
  await expect(d).not.toContainText('prints the sheets as pictures');
  await printButton(d).click();
  await expect(d).toHaveCount(0);

  const frame = page.locator('iframe.print-viewer-frame');
  await expect(frame).toHaveCount(1);
  expect(await frame.getAttribute('src')).toMatch(/^blob:/);
  const bytes = new Uint8Array(
    await page.evaluate(async () => {
      const blobs = (window as unknown as { pdfBlobs: Blob[] }).pdfBlobs;
      const last = blobs[blobs.length - 1];
      return last ? [...new Uint8Array(await last.arrayBuffer())] : [];
    }),
  );
  expect(latin1(bytes).startsWith('%PDF-')).toBe(true);
  expect(latin1(bytes)).toContain('/Encrypt'); // the restrictions stay (rule 9)
  const q = qpdf(bytes); // opens with no password: the viewer shows no prompt
  expect(q?.check).toBe(0);
  expect(q?.qdf).toMatch(/\/Count 3\b/);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { viewerPrints: number }).viewerPrints))
    .toBe(1);
  // The frame loaded under the CSP: the fixture's guard fails the test on any violation.
  expect(await guard.documentCspViolations()).toEqual([]);
});

/** A string as it appears in a qdf dump's /ActualText: UTF-16BE hex (qpdf writes it lower case). */
const actualText = (s: string): string =>
  `<feff${Array.from({ length: s.length }, (_, i) => s.charCodeAt(i).toString(16).padStart(4, '0')).join('')}>`;

// M16-11 (D-97, plan §11): page handling Size, Tile and Multiple.
test('Tile: an A0 plan on A4 with overlap, cut marks and labels; the preview shows where each tile sits', async ({
  page,
  pdfs,
}) => {
  test.skip(!hasQpdf(), 'qpdf reads the saved file');
  await noFilePickers(page);
  await page.goto('/');
  await openFixture(page, pdfs.a0(2000), 'plan.pdf');
  await page.keyboard.press('Control+P');
  const d = dialog(page);
  await d.getByRole('combobox', { name: 'Units' }).selectOption('mm');
  await d.getByRole('combobox', { name: 'Paper size' }).selectOption('A4');
  await d.getByRole('textbox', { name: 'Margins (mm)' }).fill('10');
  const handling = d.getByRole('group', { name: 'Page handling' });
  await handling.getByRole('radio', { name: 'Tile' }).check();
  await expect(d.getByRole('spinbutton', { name: 'Tile scale (%)' })).toHaveValue('100');
  await expect(d.getByRole('textbox', { name: 'Overlap (mm)' })).toHaveValue('10');
  await expect(d.getByRole('checkbox', { name: 'Cut marks' })).toBeChecked();
  await expect(d.getByRole('checkbox', { name: 'Label each tile' })).toBeChecked();
  await expect(d.getByTestId('print-count')).toHaveText('1 page will print on 25 sheets.');
  await expect(d.getByTestId('print-preview-caption')).toHaveText('Sheet 1 of 25 · A4 · 100%');
  const map = d.getByRole('img', { name: /^Where this tile sits on page 1/ });
  await expect(map).toHaveAccessibleName(
    'Where this tile sits on page 1: row 1 of 5, column 1 of 5',
  );
  await d.getByRole('button', { name: 'Last sheet' }).click();
  await expect(map).toHaveAccessibleName(
    'Where this tile sits on page 1: row 5 of 5, column 5 of 5',
  );
  await expect(d.getByRole('img', { name: 'Sheet 25 of 25 as it will print' })).toHaveAttribute(
    'data-sheet',
    '24',
  );
  const overlap = d.getByRole('textbox', { name: 'Overlap (mm)' });
  await overlap.fill('80');
  await expect(overlap).toHaveAccessibleDescription('Enter an overlap from 0 to 50 mm.');
  await expect(printButton(d)).toBeDisabled();
  await overlap.fill('10');
  const { violations } = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
  expect(violations.map((v) => v.id)).toEqual([]);

  const saved = await saveAsPdf(page, d);
  const q = qpdf(saved.bytes);
  expect(q?.check).toBe(0);
  const qdf = q?.qdf ?? '';
  // 25 landscape A4 sheets, each labelled in the shipped font (searchable), with cut marks.
  const boxes = mediaBoxes(qdf);
  expect(boxes).toHaveLength(25);
  expect(boxes.every((b) => Math.round(b[2] ?? 0) === 842 && Math.round(b[3] ?? 0) === 595)).toBe(
    true,
  );
  expect(qdf).toContain(actualText('Page 1, row 1, column 1'));
  expect(qdf).toContain(actualText('Page 1, row 5, column 5'));
  expect(qdf).toMatch(/\/BaseFont \/[A-Z]{6}\+NotoSans/);
  expect(qdf).not.toContain('Helvetica');
  expect(qdf).toContain('0.4 w');
});

test('Multiple: four pages a sheet down then across, with borders; kept for next time; Export Print-Ready prints one a sheet', async ({
  page,
}) => {
  test.skip(!hasQpdf(), 'qpdf reads the saved file');
  await noFilePickers(page);
  await page.goto('/');
  await openFixture(page);
  await page.keyboard.press('Control+P');
  const d = dialog(page);
  await d.getByRole('combobox', { name: 'Paper size' }).selectOption('A4');
  await d
    .getByRole('group', { name: 'Page handling' })
    .getByRole('radio', { name: 'Multiple' })
    .check();
  await expect(d.getByRole('combobox', { name: 'Pages per sheet' })).toHaveValue('2');
  await d.getByRole('combobox', { name: 'Pages per sheet' }).selectOption('4');
  await d.getByRole('combobox', { name: 'Page order' }).selectOption('down');
  await d.getByRole('checkbox', { name: 'Border round each page' }).check();
  // Each page turns in its cell with auto-rotate, whatever the orientation.
  await expect(d.getByRole('checkbox', { name: 'Auto-rotate pages' })).toBeEnabled();
  await expect(d.getByTestId('print-count')).toHaveText('3 pages will print on 1 sheet.');
  await expect(d.getByRole('img', { name: 'Sheet 1 of 1 as it will print' })).toHaveAttribute(
    'data-sheet',
    '0',
  );
  await expect(d.getByTestId('print-tile-map')).toHaveCount(0);

  const saved = await saveAsPdf(page, d);
  const q = qpdf(saved.bytes);
  expect(q?.check).toBe(0);
  const qdf = q?.qdf ?? '';
  expect(mediaBoxes(qdf).map((b) => b.map(Math.round))).toEqual([[0, 0, 595, 842]]);
  // The three pages as forms on one sheet, each with its thin border.
  expect(qdf).toMatch(/\/A0 Do/);
  expect(qdf).toMatch(/\/A1 Do/);
  expect(qdf).toMatch(/\/A2 Do/);
  expect(qdf).toMatch(/q 0 G 0\.5 w( [\d.]+){4} re( [\d.]+){4} re( [\d.]+){4} re S Q/);

  // The choices are kept; Export Print-Ready still makes one sheet a page.
  await page.getByTestId('document-view').focus();
  await page.keyboard.press('Control+P');
  await expect(d.getByRole('radio', { name: 'Multiple' })).toBeChecked();
  await expect(d.getByRole('combobox', { name: 'Pages per sheet' })).toHaveValue('4');
  await page.keyboard.press('Escape');
  await page.getByTestId('file-tab').click();
  const backstage = page.getByTestId('backstage');
  await backstage.getByRole('button', { name: 'Export Print-Ready PDF' }).first().click();
  await backstage
    .getByRole('region')
    .getByRole('button', { name: 'Export Print-Ready PDF' })
    .click();
  await expect(d.getByRole('radio', { name: 'Size' })).toBeChecked();
  await expect(d.getByTestId('print-count')).toHaveText('3 pages will print on 3 sheets.');
});

// M16-12 (D-97, plan §12): Summarize comments.
test('Summarize comments: numbers beside the comments, the list after the document, in Save as PDF and Print', async ({
  page,
}) => {
  test.skip(!hasQpdf(), 'qpdf reads the saved file');
  await noFilePickers(page);
  await stubFramePrint(page);
  await page.goto('/');
  await openFixture(page, printReviewPdf(), 'review.pdf');
  await page.keyboard.press('Control+P');
  const d = dialog(page);
  await d.getByRole('combobox', { name: 'Units' }).selectOption('mm');
  await d.getByRole('combobox', { name: 'Paper size' }).selectOption('A4');
  const count = d.getByTestId('print-count');
  await expect(count).toHaveText('3 pages will print on 3 sheets.');
  const tick = d.getByRole('checkbox', { name: 'Summarize comments' });
  await expect(tick).not.toBeChecked();
  await tick.check();
  // 50 comments with replies and long text: the list takes three more sheets of the same paper.
  await expect(count).toHaveText('3 pages will print on 6 sheets.');
  await d.getByRole('button', { name: 'Last sheet' }).click();
  await expect(d.getByTestId('print-preview-caption')).toHaveText(/^Sheet 6 of 6 · A4/);
  await expect(d.getByRole('img', { name: 'Sheet 6 of 6 as it will print' })).toHaveAttribute(
    'data-sheet',
    '5',
  );
  // Only when markups are printed.
  const what = d.getByRole('combobox', { name: 'Content' });
  await what.selectOption({ label: 'Document only' });
  await expect(tick).toBeDisabled();
  await expect(tick).not.toBeChecked();
  await expect(count).toHaveText('3 pages will print on 3 sheets.');
  await what.selectOption({ label: 'Document and markups' });
  await expect(tick).toBeChecked();
  await expect(count).toHaveText('3 pages will print on 6 sheets.');
  const { violations } = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
  expect(violations.map((v) => v.id)).toEqual([]);

  const saved = await saveAsPdf(page, d);
  const q = qpdf(saved.bytes);
  expect(q?.check).toBe(0);
  const qdf = q?.qdf ?? '';
  const boxes = mediaBoxes(qdf);
  expect(boxes).toHaveLength(6);
  // The list is on the document's paper, upright.
  expect(boxes.slice(3).every((b) => Math.round(b[2] ?? 0) === 595)).toBe(true);
  expect(qdf).toContain(actualText('Comments'));
  expect(qdf).toContain(actualText('Comments (continued)'));
  // A table: column headings, then number, page, author, comment and status; replies under their comment.
  for (const h of ['No.', 'Page', 'Author', 'Comment', 'Status'])
    expect(qdf).toContain(actualText(h));
  expect(qdf).toContain(actualText('Bo Lindqvist'));
  expect(qdf).toContain(actualText('Accepted'));
  expect(qdf).toContain(actualText(PRINT_REVIEW_LONG.slice(0, 40)).slice(0, -1));
  expect(qdf).toContain(actualText('Bo Lindqvist, Dec 18, 2026'));
  expect(qdf).toContain(actualText('Agreed, updated in rev C.'));
  expect(qdf).toContain(actualText('Check dimension 48 against the model.'));
  // Only comments with text that print: the screen-only rectangle (21) and the one without
  // text (37) are neither numbered nor listed; each of the 50 numbers links to its sheet.
  expect(qdf).not.toContain(actualText('Screen only'));
  expect(qdf).not.toContain(actualText('21'));
  expect(qdf).not.toContain(actualText('37'));
  expect(qdf).toContain(actualText('52'));
  expect(qdf.match(/\/Subtype \/Link/g)).toHaveLength(50);
  expect(qdf).toMatch(/\/BaseFont \/[A-Z]{6}\+NotoSans/);
  expect(qdf).not.toContain('Helvetica');

  // The tick is kept; Print sends the same six sheets.
  await page.getByTestId('document-view').focus();
  await page.keyboard.press('Control+P');
  await expect(tick).toBeChecked();
  await expect(count).toHaveText('3 pages will print on 6 sheets.');
  await printButton(d).click();
  await expect.poll(() => printCalls(page)).toBe(1);
  expect((await printDocument(page)).sheets).toHaveLength(6);
});
