// Help's pictures for M16 (M16-16): the comment menu, Hide All Comments, the
// stamp maker, the Stamps Palette, Place on Pages, the four new form fields
// and the Print dialog's Tile and comment summary. Drawn on Help's own sample
// documents (rule 13) with the real commands. shots.spec.ts runs these as
// tests, one picture each.
import type { Page } from '@playwright/test';
import { cap } from '../support/app.ts';
import { expect } from '../support/fixtures.ts';
import { shoot, type Box } from './shoot.ts';
import {
  DRAWING,
  FORM,
  at,
  commentsPane,
  dialog,
  drag,
  fitPage,
  open,
  openCommentsPane,
  pageBox,
  reviewedDrawing,
  ribbonTab,
  start,
  statusBar,
  toolbar,
} from './scenes.ts';

const FREETEXT = 3;

/** Every comment committed (the plugin's commit is async). */
async function settled(page: Page, id: string) {
  await expect
    .poll(async () => {
      const list = (await cap(page, 'annotate', 'list', id)) as { commit: string }[] | null;
      return list?.every((a) => a.commit === 'synced') ?? false;
    })
    .toBe(true);
}

// --- Comments ----------------------------------------------------------------

export async function commentMenuShot(page: Page): Promise<void> {
  await start(page);
  const id = await open(page);
  await fitPage(page);
  const box = (await cap(page, 'annotate', 'create', id, 0, {
    type: FREETEXT,
    rect: { origin: { x: 150, y: 600 }, size: { width: 250, height: 60 } },
    contents: 'Check access to valve V-11',
    fontFamily: 4,
    fontSize: 14,
    fontColor: '#E44234',
    strokeColor: '#E44234',
    strokeWidth: 1,
    color: 'transparent',
    textAlign: 0,
    verticalAlign: 0,
  })) as string;
  await settled(page, id);
  await cap(page, 'annotate', 'select', id, 0, box);
  const p = await at(page, DRAWING, 392, 640);
  await page.mouse.click(p.x, p.y, { button: 'right' });
  const menu = page.getByRole('menu', { name: 'Comment' });
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Duplicate' }).hover();
  await page.waitForTimeout(300);
  await shoot(page, 'comment-menu-1', {
    clip: [menu, await pageBox(page, DRAWING, 135, 585, 280, 90)],
    pad: 10,
    mouseAway: false,
  });
}

export async function hidingCommentsShot(page: Page): Promise<void> {
  await reviewedDrawing(page);
  await openCommentsPane(page);
  await ribbonTab(page, 'View').click();
  await toolbar(page, 'View')
    .getByRole('button', { name: 'Hide All Comments', exact: true })
    .click();
  const note = page.getByTestId('comments-hidden-status');
  await expect(note).toContainText('Comments hidden');
  await page.waitForTimeout(600);
  const pane = (await commentsPane(page).boundingBox()) as Box;
  const bar = (await statusBar(page).boundingBox()) as Box;
  await shoot(page, 'hiding-comments-1', {
    clip: { x: 0, y: pane.y, width: 1000, height: bar.y + bar.height - pane.y },
    pad: 0,
    callouts: [
      { n: 1, target: commentsPane(page).locator('[data-comment]').first(), at: 'r', dx: -14 },
      { n: 2, target: note, at: 'r', dx: 18, outline: true },
    ],
  });
}

// --- Stamps --------------------------------------------------------------------

const gallery = (page: Page) => page.getByTestId('stamp-gallery');
const palette = (page: Page) => page.getByRole('dialog', { name: 'Stamps Palette' });

async function openGallery(page: Page) {
  await ribbonTab(page, 'Comment').click();
  await toolbar(page, 'Comment').getByRole('button', { name: 'Stamp gallery' }).click();
  await expect(gallery(page)).toBeVisible();
}

async function openPalette(page: Page) {
  await openGallery(page);
  await gallery(page).getByRole('button', { name: 'Stamps Palette…' }).click();
  await expect(palette(page)).toBeVisible();
}

export async function myStampsShot(page: Page): Promise<void> {
  await start(page);
  await open(page);
  await openGallery(page);
  await gallery(page).getByRole('button', { name: 'New Stamp…' }).click();
  const d = dialog(page, 'New stamp');
  await expect(d).toBeVisible();
  await d.getByLabel('Name in My stamps').fill('Approved, checked');
  await d.getByRole('radio', { name: 'Sign-off table' }).check();
  await d.getByLabel('Title', { exact: true }).fill('APPROVED');
  await d.getByRole('button', { name: 'Add Row' }).click();
  await d.getByLabel('Row 3 label').fill('Checked by');
  await d.getByLabel('Row 3 value').fill('{Checked by}');
  await d.getByTestId('stamp-maker-symbol').selectOption('tick');
  await expect(d.getByTestId('stamp-maker-preview').locator('img')).toHaveAttribute(
    'alt',
    /APPROVED/,
  );
  await page.waitForTimeout(600);
  await shoot(page, 'my-stamps-1', { clip: d, pad: 8 });
}

export async function stampPaletteShot(page: Page): Promise<void> {
  await start(page);
  await open(page);
  await openPalette(page);
  const w = palette(page);
  await w.getByRole('option', { name: 'Engineering', exact: true }).click();
  const grid = w.getByRole('listbox', { name: 'Stamps in Engineering' });
  await expect(grid.getByRole('option').first().locator('img')).toBeVisible();
  await grid.getByRole('option').first().click();
  await page.waitForTimeout(900);
  await shoot(page, 'stamp-palette-1', {
    clip: w,
    pad: 8,
    callouts: [
      { n: 1, target: w.getByRole('listbox', { name: 'Stamp sets' }), at: 'tr', dx: -14, dy: 14 },
      { n: 2, target: w.getByRole('toolbar', { name: 'Stamp actions' }), at: 'r', dx: 14 },
      {
        n: 3,
        target: w.getByRole('toolbar', { name: 'Stamp sources and collections' }),
        at: 'r',
        dx: 14,
      },
    ],
  });
}

export async function stampsOnPagesShot(page: Page): Promise<void> {
  await start(page);
  await open(page);
  await openPalette(page);
  const w = palette(page);
  await w.getByRole('option', { name: 'Standard', exact: true }).click();
  await w.getByRole('option', { name: 'Approved', exact: true }).click();
  await w
    .getByRole('toolbar', { name: 'Stamp sources and collections' })
    .getByRole('button', { name: 'Place on Pages…' })
    .click();
  const d = dialog(page, 'Place on pages');
  await expect(d.getByTestId('stamp-pages-count')).toBeVisible();
  await d.getByRole('radio', { name: 'Top right' }).check({ force: true });
  await page.waitForTimeout(500);
  await shoot(page, 'stamps-on-pages-1', { clip: d, pad: 8 });
}

// --- Form fields -------------------------------------------------------------------

const formBar = (page: Page) => toolbar(page, 'Form');
const props = (page: Page) => page.getByTestId('field-properties');
const ownFields = async (page: Page, id: string) =>
  ((await cap(page, 'annotate', 'ownFields', id)) as { name: string }[] | null) ?? [];

/** Draws a field of `tool` on the form (page points from the top-left) and waits for it. */
async function field(
  page: Page,
  tool: string,
  name: string,
  from: [number, number],
  to: [number, number],
) {
  // A field tool stays on after a field is drawn: a second click would put it down.
  const button = formBar(page).getByRole('button', { name: tool, exact: true });
  if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click();
  await drag(page, FORM, from, to);
  await expect(props(page).getByLabel('Name', { exact: true })).toHaveValue(name);
}

async function openForm(page: Page): Promise<string> {
  await start(page);
  const id = await open(page, FORM);
  await fitPage(page);
  await ribbonTab(page, 'Form').click();
  // The Form tab opens the Properties pane; let the page settle in the narrower area.
  await page.waitForTimeout(600);
  return id;
}

export async function buttonImageShot(page: Page): Promise<void> {
  const id = await openForm(page);
  await field(page, 'Image', 'Image1', [400, 600], [523, 700]);
  await field(page, 'Button', 'Button1', [72, 720], [192, 746]);
  await props(page).getByLabel('Label', { exact: true }).fill('Print record');
  await props(page).getByLabel('Label', { exact: true }).press('Tab');
  await props(page).getByLabel('On click').selectOption({ label: 'Print' });
  await field(page, 'Button', 'Button2', [204, 720], [324, 746]);
  await props(page).getByLabel('Label', { exact: true }).fill('Reset form');
  await props(page).getByLabel('Label', { exact: true }).press('Tab');
  await props(page).getByLabel('On click').selectOption({ label: 'Reset the form' });
  await expect.poll(async () => (await ownFields(page, id)).length).toBe(3);
  await page.waitForTimeout(800);
  const pbox = (await props(page).boundingBox()) as Box;
  const left = await at(page, FORM, 40, 560);
  await shoot(page, 'button-image-fields-1', {
    clip: {
      x: left.x,
      y: pbox.y,
      width: pbox.x + pbox.width - left.x,
      height: Math.min(pbox.height, 620),
    },
    pad: 0,
  });
}

export async function signatureDateShot(page: Page): Promise<void> {
  await openForm(page);
  await field(page, 'Signature', 'Signature1', [72, 700], [272, 760]);
  await field(page, 'Date', 'Date1', [300, 640], [440, 664]);
  await props(page).getByLabel('Date format').selectOption('dmony');
  await formBar(page).getByRole('button', { name: 'Hand', exact: true }).click();
  const s = await at(page, FORM, 170, 730);
  await page.mouse.click(s.x, s.y);
  const sign = dialog(page, 'Sign Field');
  await sign.getByRole('radio', { name: 'Type' }).check();
  await sign.getByLabel('Name', { exact: true }).fill('Alex Morgan');
  await sign.getByRole('button', { name: 'Sign Field', exact: true }).click();
  await expect(sign).toBeHidden();
  const d = await at(page, FORM, 350, 652);
  await page.mouse.click(d.x, d.y);
  await page.keyboard.press('Alt+ArrowDown');
  const calendar = dialog(page, 'Calendar for Date1');
  await expect(calendar).toBeVisible();
  await page.waitForTimeout(600);
  await shoot(page, 'signature-date-fields-1', {
    clip: [await pageBox(page, FORM, 60, 630, 400, 140), calendar],
    pad: 10,
  });
}

// --- Print -----------------------------------------------------------------------------

async function openPrint(page: Page) {
  await page.getByTestId('document-view').focus();
  await page.keyboard.press('Control+P');
  const d = dialog(page, 'Print');
  await expect(d).toBeVisible();
  await d.getByLabel('Units').selectOption({ label: 'Millimetres' });
  await d.getByRole('combobox', { name: 'Paper size' }).selectOption('A4');
  await expect(d.locator('[data-sheet="0"]')).toBeVisible();
  return d;
}

export async function printTileShot(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1366, height: 900 });
  await start(page);
  await open(page);
  const d = await openPrint(page);
  const handling = d.getByRole('group', { name: 'Page handling' });
  await handling.getByRole('radio', { name: 'Tile' }).check();
  const map = d.getByRole('img', { name: /^Where this tile sits on page 1/ });
  await expect(map).toBeVisible();
  await page.waitForTimeout(800);
  await shoot(page, 'print-tile-multiple-1', {
    clip: d,
    pad: 8,
    callouts: [
      { n: 1, target: handling, at: 'tr', dx: -14, dy: 14 },
      { n: 2, target: d.locator('[data-sheet="0"]'), at: 'tl', dx: 14, dy: 14 },
      { n: 3, target: map, at: 'l', dx: -16 },
    ],
  });
}

export async function printSummaryShot(page: Page): Promise<void> {
  await reviewedDrawing(page);
  const d = await openPrint(page);
  await d.getByRole('checkbox', { name: 'Summarize comments' }).check();
  // The list is laid out by the Work worker, then its sheet joins the count.
  await expect(d.getByTestId('print-count')).toHaveText(/3 sheets/);
  await d.getByRole('button', { name: 'Last sheet' }).click();
  await expect(d.locator('[data-sheet="2"]')).toBeVisible();
  await page.waitForTimeout(800);
  await shoot(page, 'print-comment-summary-1', {
    clip: d,
    pad: 8,
    outline: [d.getByRole('checkbox', { name: 'Summarize comments' })],
  });
}
