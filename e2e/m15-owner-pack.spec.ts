import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { hasQpdf } from './fixtures/encrypted.ts';
import { layerFileBytes } from './fixtures/layer-corpus/index.ts';
import { pageBytes } from './fixtures/page-corpus/index.ts';
import { cap, drop } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';
import { skipReviewerPrompt } from './support/shots.ts';

// M15-14 (plan M15 §14): the owner's hand-check file. One PDF holding every M15
// feature, made by the real commands on self-made files (the layer and page
// corpora, M15-01 and M15-02; a sketch sheet from File › New):
//   Combine Files joins the 8-layer plan, three sheets of the A3 set and a sketch
//   sheet (5 pages); Sheet Names gives them M-101 … M-105 and titles; Page Marks
//   adds page numbers with the sheet number in the footer and a print-only
//   watermark; Import as Layer puts a letterhead behind sheets 2-4; markups go on
//   the automatic Markups layer and on a hidden "Hidden review" layer; the drawing
//   layer Electrical is off as the file's default; links go to sheet 5, to a spot
//   on sheet 3 and to a web address; the title block stays fillable.
// Saved the Ctrl+S way (Save As, a new document) and checked by qpdf. With
// M15_OWNER_PACK_OUT set, the file is written there for the owner to open in
// Acrobat Reader, the second desktop editor and the Chrome or Edge viewer
// (docs/acceptance/M15.md).

const NAME = 'M15_owner_pack.pdf';
const tabs = (page: Page) => page.getByRole('tablist', { name: 'Open documents' }).getByRole('tab');
const organize = (page: Page) => page.getByRole('toolbar', { name: 'Organize commands' });
const layersPane = (page: Page) => page.locator('.layers-pane');
const markupList = (page: Page) => layersPane(page).getByRole('list', { name: 'Markup layers' });

async function openFile(page: Page, name: string, bytes: Uint8Array): Promise<void> {
  await drop(page, [{ name, b64: Buffer.from(bytes).toString('base64') }]);
  await expect(tabs(page).filter({ hasText: name })).toHaveAttribute('aria-selected', 'true');
  await page.locator('[data-page="0"] img.page-preview').waitFor();
}

const busyDone = (page: Page) => expect.poll(() => cap(page, 'pages', 'busy')).toBe(false);

/** Screen point of a page point (top-left origin) on page `index` of a `width`-point page. */
async function at(page: Page, index: number, x: number, y: number, width: number) {
  const el = page.locator(`[data-page="${String(index)}"] .page-content`);
  await el.scrollIntoViewIfNeeded();
  const box = await el.boundingBox();
  if (!box) throw new Error('page not laid out');
  const s = box.width / width;
  return { x: box.x + x * s, y: box.y + y * s };
}

async function drawLink(page: Page, from: [number, number], to: [number, number]) {
  await page.getByRole('tab', { name: 'Comment' }).click();
  const b = page
    .getByRole('toolbar', { name: 'Comment commands' })
    .getByRole('button', { name: 'Link', exact: true });
  if ((await b.getAttribute('aria-pressed')) !== 'true') await b.click();
  // Page 1 is the A2 plan (1,684 pt wide).
  const a = await at(page, 0, ...from, 1684);
  const c = await at(page, 0, ...to, 1684);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(c.x, c.y, { steps: 6 });
  await page.mouse.up();
  return page.getByRole('dialog', { name: 'Link' });
}

test('the owner pack: every M15 feature in one file, saved and checked', async ({ page }) => {
  test.skip(!hasQpdf(), 'qpdf checks the saved file');
  test.setTimeout(420_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/');
  await skipReviewerPrompt(page);
  await cap(page, 'annotate', 'setProfile', 'Ana de Vries');

  // --- A sketch sheet from File › New, its project filled in --------------------
  await page.getByTestId('file-tab').click();
  await page
    .getByTestId('backstage')
    .getByRole('region', { name: 'Templates' })
    .getByRole('button', { name: 'Sketch sheet' })
    .click();
  const newPdf = page.getByRole('dialog', { name: 'New PDF' });
  await newPdf.getByRole('radio', { name: 'Across the bottom' }).check();
  await newPdf.getByLabel('Page size').selectOption('a3');
  await newPdf.getByRole('radio', { name: 'Landscape' }).check();
  await newPdf.getByLabel('Number of pages').fill('1');
  await newPdf.getByRole('button', { name: 'Create' }).click();
  await expect(tabs(page)).toHaveCount(1);
  const project = page.getByRole('textbox', { name: 'Project' }).first();
  await project.fill('Triya PDF 1.2.0 owner check');
  await project.press('Tab');

  // --- The other files, then Combine Files from the layered plan ---------------
  await openFile(page, 'Pump house sheets.pdf', pageBytes('01_sheet_set_A3_6_sheets.pdf'));
  await openFile(page, 'Services plan.pdf', layerFileBytes('01_cad_plan_8_layers.pdf'));
  await page.getByRole('tab', { name: 'Organize' }).click();
  await organize(page).getByRole('button', { name: 'Combine Files' }).click();
  const combine = page.getByRole('dialog', { name: 'Combine Files' });
  await expect(combine.locator('.combine-name')).toHaveText(['Services plan.pdf']);
  for (const name of ['Pump house sheets.pdf', 'Untitled 1.pdf']) {
    await combine.getByRole('button', { name: 'Add Open Document' }).click();
    await page.getByRole('menuitem', { name }).click();
  }
  await combine.getByLabel('Pages of Pump house sheets.pdf').fill('2-4');
  await expect(combine.getByTestId('combine-total')).toHaveText('5 pages from 3 files');
  await combine.getByRole('button', { name: 'Combine', exact: true }).click();
  await expect(tabs(page)).toHaveCount(4);
  const id = (await cap(page, 'view', 'activeDocId')) as string;
  await expect
    .poll(async () => ((await cap(page, 'pages', 'info', id)) as unknown[]).length)
    .toBe(5);
  await expect.poll(() => cap(page, 'annotate', 'list', id)).not.toBeNull();

  // --- Sheet names: M-101 … M-105 with titles ----------------------------------
  await page.getByRole('tab', { name: 'Organize' }).click();
  await organize(page).getByRole('button', { name: 'Sheet Names' }).click();
  const sheets = page.getByRole('dialog', { name: 'Sheet Names' });
  await expect(sheets.getByTestId('sheet-row')).toHaveCount(5);
  await sheets.getByTestId('sheet-range-prefix').fill('M-');
  await sheets.getByTestId('sheet-range-start').fill('101');
  await sheets.getByRole('button', { name: 'Fill Numbers' }).click();
  const titles = [
    'Services plan (drawing layers)',
    'Ground floor piping plan',
    'First floor piping plan',
    'Pump room layout',
    'Sketch sheet (fill the title block)',
  ];
  for (const [i, title] of titles.entries())
    await sheets.getByLabel(`Title of page ${String(i + 1)}`).fill(title);
  await sheets.getByRole('button', { name: 'Apply' }).click();
  await expect(sheets).toBeHidden();
  await busyDone(page);
  await expect(page.getByLabel('Sheet number or page number')).toHaveValue(/M-101/);

  // --- Page marks: numbers with the sheet number; a print-only watermark -------
  const marks = page.getByRole('dialog', { name: 'Page Marks' });
  const openMarks = async (item: string) => {
    await page.getByRole('tab', { name: 'Organize' }).click();
    await organize(page).getByRole('button', { name: 'Page Marks options' }).click();
    await page.getByRole('menuitem', { name: item }).click();
    await expect(marks.getByTestId('marks-preview')).toBeVisible();
  };
  await openMarks('Page Numbers');
  await marks.getByLabel('Text', { exact: true }).fill('{sheet} · Page {page} of {total}');
  await marks.getByTestId('marks-position').selectOption('bottom-left');
  await marks.getByRole('button', { name: 'Apply' }).click();
  await expect(marks).toBeHidden();
  await busyDone(page);
  await expect.poll(() => cap(page, 'pages', 'text', id, 1)).toContain('M-102 · Page 2 of 5');
  await openMarks('Watermark');
  await marks.getByRole('textbox', { name: 'Text', exact: true }).fill('CHECK PRINT');
  await marks.getByLabel('Show', { exact: true }).selectOption({ label: 'Only when printed' });
  await marks.getByRole('button', { name: 'Apply' }).click();
  await expect(marks).toBeHidden();
  await busyDone(page);

  // --- Import as layer: the letterhead behind sheets 2-4 -----------------------
  await page.getByRole('tab', { name: 'Organize' }).click();
  await organize(page).getByRole('button', { name: 'Import as Layer' }).click();
  const imp = page.getByRole('dialog', { name: 'Import as Layer' });
  await imp.getByTestId('import-file').setInputFiles({
    name: 'Letterhead.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(pageBytes('03_letterhead_A4.pdf')),
  });
  await expect(imp.getByRole('img', { name: /Source page 1/ })).toBeVisible();
  await imp.getByRole('radio', { name: 'Pages:' }).check();
  await imp.getByLabel('Page range').fill('2-4');
  await imp.getByRole('radio', { name: 'Behind the page' }).check();
  await imp.getByLabel('Opacity (%)').fill('40');
  await imp.getByRole('button', { name: 'Place on Page' }).click();
  const bar = page.getByRole('region', { name: 'Place the imported page' });
  await expect(bar).toBeVisible();
  const placing = page.locator('[data-testid="import-place-layer"]').first();
  await expect(placing).toBeVisible();
  const pbox = await placing.boundingBox();
  if (!pbox) throw new Error('no placement');
  await page.mouse.move(pbox.x + pbox.width * 0.5, pbox.y + pbox.height * 0.5);
  await page.mouse.down();
  await page.mouse.up();
  await bar.getByLabel('Centre X (mm)').fill('210');
  await bar.getByLabel('Centre Y (mm)').fill('148');
  await bar.getByLabel('Centre Y (mm)').press('Enter');
  await expect(bar).toBeHidden();
  await busyDone(page);
  await expect.poll(() => cap(page, 'pages', 'text', id, 1)).toContain('TRIYA ENGINEERING');

  // --- Markup layers: Markups (automatic) and a hidden "Hidden review" ----------
  await page
    .getByRole('complementary', { name: 'Navigation panes' })
    .getByRole('button', { name: 'Layers', exact: true })
    .click();
  const a = (await cap(page, 'annotate', 'createSquare', id, 0, 80, 80)) as string;
  const markup = () =>
    cap(page, 'layers', 'markup', id) as Promise<{ on: Record<string, string | null> }>;
  await expect.poll(async () => (await markup()).on[a]).toBe('Markups');
  await layersPane(page).getByRole('button', { name: 'New Layer' }).click();
  const field = layersPane(page).getByRole('textbox', { name: 'Name of the layer' });
  await field.fill('Hidden review');
  await page.keyboard.press('Enter');
  const review = markupList(page).getByRole('button', { name: 'Hidden review', exact: true });
  await review.click();
  await expect(review).toHaveAttribute('aria-pressed', 'true');
  const b = (await cap(page, 'annotate', 'createSquare', id, 0, 300, 80)) as string;
  await expect.poll(async () => (await markup()).on[b]).toBe('Hidden review');
  await review.click();
  await markupList(page).getByRole('button', { name: 'Hide Hidden review' }).click();
  await expect(markupList(page).getByRole('button', { name: 'Show Hidden review' })).toBeVisible();

  // --- Drawing layers: Electrical off too; this view saved as the file's default --
  const drawing = layersPane(page).getByRole('list', { name: 'Drawing layers' });
  await drawing.getByRole('button', { name: /^Hide Electrical/ }).click();
  await expect(drawing.getByRole('button', { name: /^Show Electrical/ })).toBeVisible();
  await layersPane(page).getByRole('button', { name: 'Layer options' }).click();
  await page.getByRole('menuitem', { name: /Save as File's Default/ }).click();

  // --- Links: to sheet 5, to a spot on sheet 3, to a web address ---------------
  let link = await drawLink(page, [60, 20], [260, 50]);
  await link.getByLabel('A page in this document').check();
  await link.getByLabel('Page (1 to 5)').fill('5');
  await link.getByRole('button', { name: 'Create link' }).click();
  await expect(link).toBeHidden();
  link = await drawLink(page, [300, 20], [500, 50]);
  await link.getByLabel('A web address').check();
  await link
    .getByRole('textbox', { name: 'Web address' })
    .fill('https://github.com/Triya-Labs/Triya-pdf');
  await link.getByRole('button', { name: 'Create link' }).click();
  await expect(link).toBeHidden();
  link = await drawLink(page, [540, 20], [740, 50]);
  await link.getByLabel('A spot in this document (page, position and zoom)').check();
  await link.getByRole('button', { name: 'Choose the Spot…' }).click();
  await expect(page.getByTestId('link-spot-bar')).toBeVisible();
  await page.locator('[data-page="2"] .page-content').scrollIntoViewIfNeeded();
  await page.getByTestId('link-spot-bar').getByRole('button', { name: 'Use This View' }).click();
  await link.getByRole('button', { name: 'Create link' }).click();
  await expect(link).toBeHidden();
  await page.keyboard.press('Escape');

  // --- Save the Ctrl+S way: a new document goes through Save As ----------------
  await page.evaluate((f) => {
    (window as unknown as { showSaveFilePicker: unknown }).showSaveFilePicker = async () => {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle('e2e-files', { create: true });
      return dir.getFileHandle(f, { create: true });
    };
  }, NAME);
  await page.getByTestId('document-view').focus();
  await page.keyboard.press('Control+S');
  await expect(tabs(page).filter({ hasText: NAME })).not.toHaveAccessibleName(/unsaved/);
  const bytes = Buffer.from((await cap(page, 'open', 'readFile', NAME)) as string, 'base64');

  // --- Checks on the file -------------------------------------------------------
  const dir = mkdtempSync(join(tmpdir(), 'm15-owner-'));
  const out = join(dir, NAME);
  writeFileSync(out, bytes);
  const check = spawnSync('qpdf', ['--check', out], { encoding: 'utf8' });
  expect(check.status, check.stdout + check.stderr).toBe(0);
  const qdf = join(dir, 'qdf.pdf');
  expect(spawnSync('qpdf', ['--qdf', '--object-streams=disable', out, qdf]).status).toBe(0);
  const text = readFileSync(qdf, 'latin1');
  expect(text).toContain('/PageLabels');
  expect(text).toMatch(/\(M-\)/u);
  for (const layer of ['Markups', 'Hidden review', 'Page marks', 'Letterhead', 'Electrical'])
    expect(text, layer).toContain(`(${layer})`);
  expect(text).toMatch(/\/T \(Project\)/u);
  // Electrical and Hidden review are off in the file's default view.
  const off = /\/OFF \[([^\]]*)\]/u.exec(text)?.[1] ?? '';
  const numOf = (name: string) =>
    new RegExp(`\\n(\\d+) 0 obj\\n<<[^>]*?/Name \\(${name}\\)`, 'u').exec(text)?.[1];
  for (const layer of ['Electrical', 'Hidden review'])
    expect(off, layer).toContain(`${String(numOf(layer))} 0 R`);
  expect(text.match(/\/Subtype \/Link/gu)?.length ?? 0).toBeGreaterThanOrEqual(3);

  const outDir = process.env.M15_OWNER_PACK_OUT;
  if (outDir) {
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, NAME), bytes);
  }
});
