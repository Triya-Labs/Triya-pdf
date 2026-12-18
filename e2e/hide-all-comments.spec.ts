import AxeBuilder from '@axe-core/playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { hasQpdf } from './fixtures/encrypted.ts';
import { printPdf } from './fixtures/generate.ts';
import { cap, darkTheme, drop } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';
import { stubSavePicker } from './support/savePicker.ts';

// M16-06 (D-95, ADR-039, plan M16 §6): Hide All Comments. One switch per open
// document hides everything the Comments pane lists on the pages, out of reach;
// the status bar says "Comments hidden" with Show and the Comments pane keeps its
// list, dimmed. A comment or measure tool, or Go to from the pane, shows them
// again with a short note. Print and exports ignore the switch; reopening the
// file shows everything. Self-made PDF: printPdf's page 1 has two squares.

const SHOTS = '/mnt/project-files/M16-06';
const NAME = 'review.pdf';

test.use({ deviceScaleFactor: 2 });

const cpane = (page: Page) => page.getByTestId('comments-pane');
const tiles = (page: Page) => page.locator('[data-page="0"] .annotation-tiles img');
const status = (page: Page) => page.getByTestId('comments-hidden-status');
const viewTab = (page: Page) => page.getByRole('toolbar', { name: 'View commands' });
const hideButton = (page: Page) =>
  viewTab(page).getByRole('button', { name: 'Hide All Comments', exact: true });
const axe = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id);

async function shot(page: Page, name: string) {
  await page.waitForTimeout(400);
  try {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
  } catch {
    await page.screenshot({ path: `test-results/M16-06/${name}.png` });
  }
}

async function open(page: Page): Promise<string> {
  await page.setViewportSize({ width: 1366, height: 800 });
  await page.goto('/');
  await cap(page, 'annotate', 'setProfile', 'Ana de Vries');
  await drop(page, [{ name: NAME, b64: Buffer.from(printPdf()).toString('base64') }]);
  await expect(page.locator('[data-page="0"] img.page-preview')).toBeVisible();
  const id = (await cap(page, 'view', 'activeDocId')) as string;
  await expect
    .poll(async () => ((await cap(page, 'annotate', 'list', id)) as unknown[] | null)?.length ?? 0)
    .toBe(2);
  await expect(tiles(page).first()).toBeVisible();
  return id;
}

async function openComments(page: Page) {
  await expect(async () => {
    if (!(await cpane(page).isVisible()))
      await page.locator('[data-rail="rail.comments"] button').click();
    await expect(cpane(page)).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
}

const firstId = async (page: Page, id: string) =>
  ((await cap(page, 'annotate', 'list', id)) as { id: string }[])[0]?.id ?? '';
const selected = async (page: Page, id: string) =>
  ((await cap(page, 'annotate', 'selected', id)) as string[] | null) ?? [];

test('Hide All Comments: off the page and out of reach, said in the status bar and the pane; a comment tool shows them again @smoke', async ({
  page,
}) => {
  const id = await open(page);
  await openComments(page);
  await expect(cpane(page).locator('[data-comment]')).toHaveCount(2);

  // The Comments pane's Options menu: Show is greyed while nothing is hidden.
  await cpane(page).getByRole('button', { name: 'Options' }).click();
  await expect(page.getByRole('menuitem', { name: 'Show All Comments' })).toBeDisabled();
  await shot(page, '00-pane-menu-light');
  await page.getByRole('menuitem', { name: 'Hide All Comments' }).click();

  await expect(tiles(page)).toHaveCount(0);
  await expect(status(page)).toContainText('Comments hidden');
  await expect(cpane(page)).toHaveAttribute('data-comments-hidden', 'true');
  await expect(cpane(page).getByTestId('comments-hidden-note')).toContainText(
    'Hidden on the pages',
  );
  // The list stays; nothing on the page can be picked up; the file is not changed.
  await expect(cpane(page).locator('[data-comment]')).toHaveCount(2);
  await cap(page, 'annotate', 'select', id, 0, await firstId(page, id));
  expect(await selected(page, id)).toEqual([]);
  await expect(page.getByRole('tab', { name: NAME, exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'View', exact: true }).click();
  await expect(hideButton(page)).toHaveAttribute('aria-pressed', 'true');
  expect(await axe(page)).toEqual([]);
  await shot(page, '01-hidden-light');

  // A comment tool shows them again, with a short note.
  await page.getByRole('tab', { name: 'Comment', exact: true }).click();
  await page
    .getByRole('toolbar', { name: 'Comment commands' })
    .getByRole('button', { name: 'Rectangle', exact: true })
    .click();
  await expect(page.getByTestId('comments-shown-note')).toHaveText(
    'Hidden comments are shown again.',
  );
  await expect(tiles(page).first()).toBeVisible();
  await expect(status(page)).toHaveCount(0);
  await expect(cpane(page)).not.toHaveAttribute('data-comments-hidden');
  await shot(page, '02-shown-again-light');
  await page.keyboard.press('Escape');
});

test('print and the export ignore it; Show, Go to from the pane and reopening show everything', async ({
  page,
}) => {
  await darkTheme(page);
  const id = await open(page);
  await stubSavePicker(page);
  await page.getByRole('tab', { name: 'View', exact: true }).click();
  await hideButton(page).click();
  await expect(tiles(page)).toHaveCount(0);
  await openComments(page);
  expect(await axe(page)).toEqual([]);
  await shot(page, '03-hidden-dark');

  // The comment export lists both comments.
  await page.getByRole('tab', { name: 'Comment', exact: true }).click();
  await page
    .getByRole('toolbar', { name: 'Comment commands' })
    .getByRole('button', { name: 'Export Comments (CSV / XLSX / JSON)' })
    .click();
  const exp = page.getByRole('dialog', { name: 'Export Annotations' });
  await exp.getByLabel('CSV (.csv)').check();
  await exp.getByRole('button', { name: 'Export' }).click();
  await expect(exp).toBeHidden();
  const csv = (await cap(page, 'annotate', 'lastAnnotationExport')) as { b64: string };
  const rows = Buffer.from(csv.b64, 'base64').toString('utf8').trim().split(/\r\n/);
  expect(rows).toHaveLength(3); // the heading and two comments
  await expect(status(page)).toBeVisible();

  // Print: the sheet still carries page 1's red square.
  if (hasQpdf()) {
    await page.keyboard.press('Control+p');
    const d = page.getByRole('dialog', { name: 'Print' });
    await d.getByRole('radio', { name: 'Pages:' }).check();
    await d.getByRole('textbox', { name: 'Page range' }).fill('1');
    const download = page.waitForEvent('download');
    await page.evaluate(() => {
      Object.defineProperty(window, 'showSaveFilePicker', { value: undefined });
    });
    await d.getByRole('button', { name: 'Save as PDF…' }).click();
    const file = await download;
    const dir = join(tmpdir(), `triya-hide-${String(Date.now())}`);
    mkdirSync(dir, { recursive: true });
    const f = join(dir, 'sheet.pdf');
    writeFileSync(f, readFileSync(await file.path()));
    const qdf = spawnSync('qpdf', ['--qdf', '--object-streams=disable', f, '-']).stdout.toString(
      'latin1',
    );
    expect(qdf).toContain('1 0 0 rg 0 0 100 100 re f');
    await expect(status(page)).toBeVisible();
  }

  // Show in the status bar: everything is back, with no note (the reader asked for it).
  await status(page).getByRole('button', { name: 'Show' }).click();
  await expect(tiles(page).first()).toBeVisible();
  await expect(page.getByTestId('comments-shown-note')).toHaveCount(0);

  // Go to a comment from the pane: shown again, the comment selected.
  await page.getByRole('tab', { name: 'View', exact: true }).click();
  await hideButton(page).click();
  await expect(tiles(page)).toHaveCount(0);
  await cpane(page).locator('[data-comment]').first().click();
  await expect(page.getByTestId('comments-shown-note')).toBeVisible();
  await expect.poll(() => selected(page, id)).toHaveLength(1);
  await shot(page, '04-go-to-dark');

  // Hidden, closed and opened again: everything shows.
  await page.keyboard.press('Escape');
  await hideButton(page).click();
  await expect(status(page)).toBeVisible();
  await page.getByRole('button', { name: `Close ${NAME}` }).click();
  await expect(page.getByRole('tab', { name: NAME, exact: true })).toHaveCount(0);
  await drop(page, [{ name: NAME, b64: Buffer.from(printPdf()).toString('base64') }]);
  await expect(tiles(page).first()).toBeVisible();
  await expect(status(page)).toHaveCount(0);
});
