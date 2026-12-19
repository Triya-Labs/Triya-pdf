import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { corpusBytes, corpusPair } from './fixtures/comparison-corpus/index.ts';
import { hasQpdf } from './fixtures/encrypted.ts';
import { helpFormPdf } from './fixtures/help-samples.ts';
import { pageBytes } from './fixtures/page-corpus/index.ts';
import { cap, drop } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';
import { skipReviewerPrompt } from './support/shots.ts';

// M16-16 (plan M16 §16): the owner's hand-check files for 1.3.0, made by the
// real commands on self-made files (the page corpus's A3 sheet set, Help's
// inspection form, comparison corpus pair 20; rule 13):
//   1  stamps of every kind (ready-made, review status, a sign-off of My stamps
//      with a blank, a picture stamp) and one stamp placed on all six sheets;
//   2  a form with the four new fields: buttons, an image field, a signature
//      field (one signed, one empty) and date fields;
//   3  a sheet tiled on A4, 4  six sheets four to a page in grayscale, and
//   5  a print with the comment summary, each saved with Save as PDF;
//   6  the two revisions of pair 20 (small changes) to compare in Triya PDF.
// Each file is checked by qpdf. With M16_OWNER_PACK_OUT set, the files are
// written there for the owner to open in Acrobat Reader, the second desktop
// editor and the Chrome or Edge viewer (docs/acceptance/M16.md).
/* eslint-disable @typescript-eslint/no-non-null-assertion -- objects known to exist */

const OUT = process.env.M16_OWNER_PACK_OUT;
const SET = '01_sheet_set_A3_6_sheets.pdf';
const A3 = 1191;
const STAMP = 13;

interface Obj {
  id: string;
  type: number;
  pageIndex: number;
}

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
const objects = async (page: Page, id: string) =>
  ((await cap(page, 'annotate', 'objects', id)) as Obj[] | null) ?? [];
const stamps = async (page: Page, id: string) =>
  (await objects(page, id)).filter((o) => o.type === STAMP);
const comment = (page: Page) => page.getByRole('toolbar', { name: 'Comment commands' });
const form = (page: Page) => page.getByRole('toolbar', { name: 'Form commands' });
const props = (page: Page) => page.getByTestId('field-properties');
const gallery = (page: Page) => page.getByTestId('stamp-gallery');
const palette = (page: Page) => page.getByRole('dialog', { name: 'Stamps Palette' });
const stampButton = (page: Page) =>
  comment(page)
    .getByRole('button', { name: /^Stamp/ })
    .first();

function check(bytes: Uint8Array, name: string): void {
  const dir = mkdtempSync(join(tmpdir(), 'm16-pack-'));
  const file = join(dir, name);
  writeFileSync(file, bytes);
  const r = spawnSync('qpdf', ['--check', file], { encoding: 'utf8' });
  expect(r.status, `${name}: ${r.stdout}${r.stderr}`).toBe(0);
  if (OUT) {
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, name), bytes);
  }
}

async function start(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 1000 });
  // Downloads instead of the save picker, so the saved bytes can be read.
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showOpenFilePicker', { value: undefined });
    Object.defineProperty(window, 'showSaveFilePicker', { value: undefined });
  });
  await page.goto('/');
  await skipReviewerPrompt(page);
  await cap(page, 'annotate', 'setProfile', 'Ana de Vries');
}

async function open(page: Page, name: string, bytes: Uint8Array): Promise<string> {
  await drop(page, [{ name, b64: b64(bytes) }]);
  await expect(page.locator('[data-page="0"] img.page-preview').first()).toBeVisible();
  const id = (await cap(page, 'view', 'activeDocId')) as string;
  await expect.poll(() => cap(page, 'annotate', 'list', id)).not.toBeNull();
  return id;
}

/** Screen point of a point on page 1 (top-left origin) of a `width`-point page, once it settles. */
async function at(page: Page, x: number, y: number, width: number) {
  const content = page.locator('[data-page="0"] .page-content');
  let last = '';
  await expect
    .poll(
      async () => {
        const now = JSON.stringify(await content.boundingBox());
        const same = now === last;
        last = now;
        return same;
      },
      { intervals: [200] },
    )
    .toBe(true);
  const box = (await content.boundingBox())!;
  const s = box.width / width;
  return { x: box.x + x * s, y: box.y + y * s };
}

async function drag(page: Page, from: [number, number], to: [number, number], width: number) {
  const a = await at(page, ...from, width);
  const b = await at(page, ...to, width);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2);
  await page.mouse.move(b.x, b.y);
  await page.mouse.up();
}

/** Ctrl+S the incremental way: the original file with the saved tail after it. */
async function saved(page: Page, id: string, original: Uint8Array): Promise<Uint8Array> {
  await expect
    .poll(async () => {
      const list = (await cap(page, 'annotate', 'list', id)) as { commit: string }[] | null;
      return list?.every((a) => a.commit === 'synced') ?? false;
    })
    .toBe(true);
  const s = (await cap(page, 'save', 'verifiedSave', id)) as { mode: string; tail: string };
  expect(s.mode).toBe('narrow');
  return new Uint8Array(Buffer.concat([Buffer.from(original), Buffer.from(s.tail, 'base64')]));
}

async function fitPage(page: Page) {
  await page.getByTestId('document-view').focus();
  await page.keyboard.press('Control+0');
  await page.waitForTimeout(400);
}

/** Picks a stamp in the gallery by typing in its filter; the Stamp tool is then on. */
async function pick(page: Page, words: string, name: string) {
  await comment(page).getByRole('button', { name: 'Stamp gallery' }).click();
  await gallery(page).getByRole('searchbox', { name: 'Filter stamps' }).fill(words);
  await gallery(page)
    .getByRole('listbox', { name: 'Matching stamps' })
    .getByRole('option', { name, exact: true })
    .click();
  await expect(gallery(page)).toBeHidden();
}

async function toolOff(page: Page) {
  if ((await stampButton(page).getAttribute('aria-pressed')) === 'true')
    await stampButton(page).click();
}

async function printDialog(page: Page): Promise<Locator> {
  await page.getByTestId('document-view').focus();
  await page.keyboard.press('Control+P');
  const d = page.getByRole('dialog', { name: 'Print' });
  await expect(d).toBeVisible();
  await d.getByRole('combobox', { name: 'Units' }).selectOption('mm');
  await d.getByRole('combobox', { name: 'Paper size' }).selectOption('A4');
  return d;
}

async function saveAsPdf(page: Page, d: Locator): Promise<Uint8Array> {
  const download = page.waitForEvent('download');
  await d.getByRole('button', { name: 'Save as PDF…' }).click();
  const file = await download;
  await expect(d).toHaveCount(0);
  return new Uint8Array(readFileSync(await file.path()));
}

test.beforeEach(() => {
  test.skip(!hasQpdf(), 'qpdf checks the saved files');
  test.setTimeout(180_000);
});

test('file 1: stamps of every kind, and one stamp on every sheet', async ({ page }) => {
  await start(page);
  const source = pageBytes(SET);
  const id = await open(page, 'sheet-set.pdf', source);
  await fitPage(page);
  await page.getByRole('tab', { name: 'Comment', exact: true }).click();
  let n = 0;
  const place = async (x: number, y: number) => {
    const p = await at(page, x, y, A3);
    await page.mouse.click(p.x, p.y);
    n += 1;
    await expect.poll(async () => (await stamps(page, id)).length).toBe(n);
  };

  // Ready-made stamps of four sets, and a review status stamp.
  await pick(page, 'approved', 'Approved');
  await place(200, 200);
  await pick(page, 'issued constr', 'Issued for Construction');
  await place(480, 200);
  await pick(page, 'not for constr', 'Not for Construction');
  await place(780, 200);
  await pick(page, 'RR', 'RR Revise & Resubmit');
  const ask = page.getByRole('dialog', { name: 'Fill in the stamp' });
  await ask.getByLabel('Document number').fill('P-1001');
  await ask.getByLabel('Revision').fill('C');
  await ask.getByLabel('Revision').press('Enter');
  await expect(ask).toBeHidden();
  await place(200, 300);

  // A sign-off of My stamps with a blank, made in the maker.
  await comment(page).getByRole('button', { name: 'Stamp gallery' }).click();
  await gallery(page).getByRole('button', { name: 'New Stamp…' }).click();
  const maker = page.getByRole('dialog', { name: 'New stamp' });
  await maker.getByLabel('Name in My stamps').fill('Approved, checked');
  await maker.getByRole('radio', { name: 'Sign-off table' }).check();
  await maker.getByLabel('Title', { exact: true }).fill('APPROVED');
  await maker.getByRole('button', { name: 'Add Row' }).click();
  await maker.getByLabel('Row 3 label').fill('Checked by');
  await maker.getByLabel('Row 3 value').fill('{Checked by}');
  await maker.getByTestId('stamp-maker-symbol').selectOption('tick');
  await maker.getByRole('button', { name: 'Save and Place' }).click();
  const blanks = page.getByRole('dialog', { name: 'Fill in the stamp' });
  await blanks.getByLabel('Checked by').fill('B. Lindqvist');
  await blanks.getByRole('button', { name: 'Continue' }).click();
  await place(520, 330);
  await toolOff(page);

  // A picture stamp, from a PNG of a part of the sheet.
  const png = await page.locator('[data-page="0"] .page-content').screenshot({ type: 'png' });
  await comment(page).getByRole('button', { name: 'Stamp gallery' }).click();
  await gallery(page).getByRole('button', { name: 'Stamps Palette…' }).click();
  await palette(page)
    .getByRole('toolbar', { name: 'Stamp sources and collections' })
    .getByRole('button', { name: 'From File…' })
    .click();
  const fromFile = page.getByRole('dialog', { name: 'Stamp from file' });
  await fromFile
    .getByLabel('Choose a PNG, JPG or PDF file')
    .setInputFiles({ name: 'Key plan.png', mimeType: 'image/png', buffer: png });
  await expect(fromFile.locator('.stamp-source-preview img')).toBeVisible();
  await fromFile.getByRole('button', { name: 'Save and Place' }).click();
  await expect(fromFile).toBeHidden();
  // Dragged, so the picture is small on the sheet.
  await drag(page, [820, 280], [1000, 400], A3);
  n += 1;
  await expect.poll(async () => (await stamps(page, id)).length).toBe(n);
  await toolOff(page);

  // One stamp on all six sheets, bottom left.
  await comment(page).getByRole('button', { name: 'Stamp gallery' }).click();
  await gallery(page).getByRole('button', { name: 'Stamps Palette…' }).click();
  await palette(page)
    .getByRole('listbox', { name: 'Stamp sets' })
    .getByRole('option', { name: 'Engineering' })
    .click();
  await palette(page).getByRole('option', { name: 'Issued for Review', exact: true }).click();
  await palette(page)
    .getByRole('toolbar', { name: 'Stamp sources and collections' })
    .getByRole('button', { name: 'Place on Pages…' })
    .click();
  const pages = page.getByRole('dialog', { name: 'Place on pages' });
  await expect(pages.getByTestId('stamp-pages-count')).toHaveText('6 pages will be stamped.');
  await pages.getByRole('radio', { name: 'Bottom left' }).check({ force: true });
  await pages.getByRole('button', { name: 'Place', exact: true }).click();
  await expect.poll(async () => (await stamps(page, id)).length, { timeout: 60_000 }).toBe(n + 6);
  expect(new Set((await stamps(page, id)).map((s) => s.pageIndex)).size).toBe(6);

  const file = await saved(page, id, source);
  expect(
    Buffer.from(file)
      .toString('latin1')
      .match(/\/Subtype\s*\/Stamp/g)?.length,
  ).toBe(n + 6);
  check(file, 'M16_1_stamps.pdf');
});

test('file 2: a form with buttons, an image field, signature fields and date fields', async ({
  page,
}) => {
  await start(page);
  const source = helpFormPdf();
  const id = await open(page, 'Inspection record IR-3.pdf', source);
  await fitPage(page);
  await page.getByRole('tab', { name: 'Form', exact: true }).click();
  await page.waitForTimeout(600);
  const own = async () =>
    ((await cap(page, 'annotate', 'ownFields', id)) as { fields?: unknown[] } | unknown[] | null) ??
    [];
  const field = async (
    tool: string,
    name: string,
    from: [number, number],
    to: [number, number],
  ) => {
    const b = form(page).getByRole('button', { name: tool, exact: true });
    if ((await b.getAttribute('aria-pressed')) !== 'true') await b.click();
    await drag(page, from, to, 595);
    await expect(props(page).getByLabel('Name', { exact: true })).toHaveValue(name);
  };
  const button = async (
    name: string,
    x: number,
    label: string,
    action: string,
    address?: string,
  ) => {
    await field('Button', name, [x, 790], [x + 110, 814]);
    await props(page).getByLabel('Label', { exact: true }).fill(label);
    await props(page).getByLabel('Label', { exact: true }).press('Tab');
    await props(page).getByLabel('On click').selectOption({ label: action });
    if (address) {
      await props(page).getByLabel('Web address').fill(address);
      await props(page).getByLabel('Web address').press('Enter');
    }
  };
  await button('Button1', 72, 'Print record', 'Print');
  await button('Button2', 192, 'Reset form', 'Reset the form');
  await button('Button3', 312, 'Triya PDF', 'Open a web link', 'https://app.triyapdf.com/');
  await field('Image', 'Image1', [400, 600], [523, 700]);
  await field('Signature', 'Signature1', [72, 690], [232, 740]);
  await field('Signature', 'Signature2', [72, 620], [232, 670]);
  await field('Date', 'Date1', [250, 716], [380, 740]);
  await props(page).getByLabel('Date format').selectOption('dmony');
  await field('Date', 'Date2', [250, 646], [380, 670]);
  await expect.poll(async () => JSON.stringify(await own()).length).toBeGreaterThan(100);

  // Signature1 is signed; Signature2 stays empty for the other viewers.
  await form(page).getByRole('button', { name: 'Hand', exact: true }).click();
  const s = await at(page, 150, 715, 595);
  await page.mouse.click(s.x, s.y);
  const sign = page.getByRole('dialog', { name: 'Sign Field' });
  await sign.getByRole('radio', { name: 'Type' }).check();
  await sign.getByLabel('Name', { exact: true }).fill('Ana de Vries');
  await sign.getByRole('button', { name: 'Sign Field', exact: true }).click();
  await expect(sign).toBeHidden();
  await page.waitForTimeout(800);

  const file = await saved(page, id, source);
  const text = Buffer.from(file).toString('latin1');
  expect(text.match(/\/FT\s*\/Sig/g)?.length).toBe(2);
  expect(text.match(/\/FT\s*\/Btn/g)?.length ?? 0).toBeGreaterThanOrEqual(4);
  check(file, 'M16_2_form_fields.pdf');
});

test('files 3 to 5: a tiled sheet, four sheets a page in grayscale, and a comment summary', async ({
  page,
}) => {
  await start(page);
  const id = await open(page, 'sheet-set.pdf', pageBytes(SET));
  await fitPage(page);
  // Three comments with text and one shape without, for the summary.
  const square = async (x: number, y: number, contents?: string) => {
    const a = (await cap(page, 'annotate', 'createSquare', id, 0, x, y)) as string;
    if (contents) await cap(page, 'annotate', 'update', id, 0, a, { contents });
  };
  await square(200, 200, 'Check access to valve V-11 for maintenance.');
  await square(500, 300, 'Confirm the pump duty point with the supplier.');
  await square(800, 250, 'Add the drain valve here.');
  await square(300, 500);
  await expect
    .poll(async () => {
      const list = (await cap(page, 'annotate', 'list', id)) as { commit: string }[] | null;
      return list?.length === 4 && list.every((a) => a.commit === 'synced');
    })
    .toBe(true);

  // 3: sheet 1 tiled on A4 at 100 %, with overlap, cut marks and labels.
  let d = await printDialog(page);
  await d.getByRole('radio', { name: 'Current page (1)' }).check();
  await d.getByRole('textbox', { name: 'Margins (mm)' }).fill('10');
  await d
    .getByRole('group', { name: 'Page handling' })
    .getByRole('radio', { name: 'Tile' })
    .check();
  await expect(d.getByTestId('print-count')).toHaveText(/1 page will print on \d+ sheets\./);
  check(await saveAsPdf(page, d), 'M16_3_print_tiled_A3_on_A4.pdf');

  // 4: all six sheets, four to a page, bordered, in grayscale.
  d = await printDialog(page);
  await d.getByRole('radio', { name: 'All pages' }).check();
  await d
    .getByRole('group', { name: 'Page handling' })
    .getByRole('radio', { name: 'Multiple' })
    .check();
  await d.getByRole('combobox', { name: 'Pages per sheet' }).selectOption('4');
  await d.getByRole('checkbox', { name: 'Border round each page' }).check();
  await d.getByRole('checkbox', { name: 'Grayscale' }).check();
  await expect(d.getByTestId('print-count')).toHaveText('6 pages will print on 2 sheets.');
  check(await saveAsPdf(page, d), 'M16_4_print_4_per_sheet_grayscale.pdf');

  // 5: one sheet a page, fitted, with the comment summary after the document.
  d = await printDialog(page);
  await d
    .getByRole('group', { name: 'Page handling' })
    .getByRole('radio', { name: 'Size' })
    .check();
  await d.getByRole('checkbox', { name: 'Grayscale' }).uncheck();
  await d.getByRole('checkbox', { name: 'Summarize comments' }).check();
  await expect(d.getByTestId('print-count')).toHaveText('6 pages will print on 7 sheets.');
  const summary = await saveAsPdf(page, d);
  check(summary, 'M16_5_print_comment_summary.pdf');
});

test('file 6: the two revisions with small changes, for the overlay', () => {
  const pair = corpusPair('overlay', '20');
  check(corpusBytes(pair, 'old'), 'M16_6_schedule_revA.pdf');
  check(corpusBytes(pair, 'new'), 'M16_6_schedule_revB.pdf');
});
