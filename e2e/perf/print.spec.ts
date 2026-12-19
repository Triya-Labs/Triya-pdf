import { drop } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';
import { printCalls, stubFramePrint } from '../support/printStub.ts';
import { savedFiles, stubSavePicker } from '../support/savePicker.ts';

// M2-15, M16-08 (D-97): a 50-page picture print (print copy and sheets in the
// Work worker, PNG encoding in the encoder worker, a hidden frame of band
// images) has no main-thread long task up to the print() call (the native
// dialog itself is exempt, ADR-001 B4).

test('print: 50 pages as pictures at standard quality up to print(), no long tasks', async ({
  page,
  pdfs,
  guard,
}, testInfo) => {
  await stubFramePrint(page);
  await page.goto('/');
  await drop(page, [{ name: 'fifty.pdf', b64: pdfs.contract(50).toString('base64') }]);
  await page.locator('[data-page="0"] img.page-preview').waitFor();
  await guard.startMeasuring();
  const t0 = Date.now();
  await page.keyboard.press('Control+P');
  const dialog = page.getByRole('dialog', { name: 'Print' });
  await expect(dialog.getByTestId('print-count')).toHaveText('50 pages will print on 50 sheets.');
  await dialog.getByRole('button', { name: 'Print', exact: true }).click();
  await expect.poll(() => printCalls(page), { timeout: 60_000 }).toBe(1);
  testInfo.annotations.push({ type: 'm2-print-50-ms', description: String(Date.now() - t0) });
});

// M16-08 (plan §8): Save as PDF of the 500-page contract, each page fitted on
// A4 (print copy, 500 sheets, compact rewrite, prune) with no main-thread long
// task up to the saved file. Measured and reported (a heavy file, ADR-002).
test('save as PDF: the 500-page contract on A4, no long tasks', async ({
  page,
  pdfs,
  guard,
}, testInfo) => {
  test.setTimeout(180_000);
  await page.goto('/');
  await drop(page, [{ name: 'contract.pdf', b64: pdfs.contract(500).toString('base64') }]);
  await page.locator('[data-page="0"] img.page-preview').waitFor();
  await stubSavePicker(page);
  await guard.startMeasuring();
  const t0 = Date.now();
  await page.keyboard.press('Control+P');
  const dialog = page.getByRole('dialog', { name: 'Print' });
  await dialog.getByRole('combobox', { name: 'Paper size' }).selectOption('A4');
  await expect(dialog.getByTestId('print-count')).toHaveText('500 pages will print on 500 sheets.');
  await dialog.getByRole('button', { name: 'Save as PDF…' }).click();
  await expect.poll(() => savedFiles(page), { timeout: 120_000 }).toHaveLength(1);
  await expect(dialog).toHaveCount(0);
  testInfo.annotations.push({
    type: 'm16-save-500-ms',
    description: String(Date.now() - t0),
  });
  testInfo.annotations.push({
    type: 'm16-save-500-kb',
    description: String(Math.round(((await savedFiles(page))[0]?.bytes ?? 0) / 1024)),
  });
});

// M16-11 (plan §11): an A0 drawing (20k segments, "typical") tiled on A4 at
// 100 % with labels, saved as PDF: 18 sheets, one shared page form and one
// label font, with no main-thread long task up to the saved file.
test('save as PDF: an A0 drawing tiled on A4, no long tasks', async ({
  page,
  pdfs,
  guard,
}, testInfo) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await drop(page, [{ name: 'plan.pdf', b64: pdfs.a0(20_000).toString('base64') }]);
  await page.locator('[data-page="0"] img.page-preview').waitFor();
  await stubSavePicker(page);
  await page.keyboard.press('Control+P');
  const dialog = page.getByRole('dialog', { name: 'Print' });
  await dialog.getByRole('combobox', { name: 'Paper size' }).selectOption('A4');
  await guard.startMeasuring();
  const t0 = Date.now();
  await dialog.getByRole('radio', { name: 'Tile' }).check();
  await expect(dialog.getByTestId('print-count')).toHaveText('1 page will print on 18 sheets.');
  await dialog.getByRole('button', { name: 'Save as PDF…' }).click();
  await expect.poll(() => savedFiles(page), { timeout: 60_000 }).toHaveLength(1);
  await expect(dialog).toHaveCount(0);
  testInfo.annotations.push({ type: 'm16-tile-a0-ms', description: String(Date.now() - t0) });
  testInfo.annotations.push({
    type: 'm16-tile-a0-kb',
    description: String(Math.round(((await savedFiles(page))[0]?.bytes ?? 0) / 1024)),
  });
});
