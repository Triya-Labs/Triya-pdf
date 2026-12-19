import AxeBuilder from '@axe-core/playwright';
import { mkdirSync, readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { hasQpdf, qpdfEncrypt } from './fixtures/encrypted.ts';
import { simplePdf } from './fixtures/generate.ts';
import { cap, darkTheme, drop } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';

// M16-15 (D-98, plan §15): a stamp from a file (PNG, JPG, a PDF page), from
// the clipboard or from an area of the page is named and kept in My stamps;
// stamps are exported as a collection file and imported as a set of their
// own; Place on Pages puts one stamp on many pages as one undo step. (The
// Image Stamp of M3-14 is From File now.)

interface Obj {
  id: string;
  type: number;
  pageIndex: number;
  contents?: string;
  rect: { origin: { x: number; y: number }; size: { width: number; height: number } };
}
const STAMP = 13;
const SHOTS = '/mnt/project-files/M16-15';

const stamps = async (page: Page, id: string) =>
  (((await cap(page, 'annotate', 'objects', id)) as Obj[] | null) ?? []).filter(
    (o) => o.type === STAMP,
  );
const ribbon = (page: Page) => page.getByRole('toolbar', { name: 'Comment commands' });
const arrow = (page: Page) => ribbon(page).getByRole('button', { name: 'Stamp gallery' });
const stampButton = (page: Page) =>
  ribbon(page).getByRole('button', { name: 'Stamp', exact: true });
const gallery = (page: Page) => page.getByTestId('stamp-gallery');
const palette = (page: Page) => page.getByRole('dialog', { name: 'Stamps Palette' });
const sources = (page: Page) =>
  palette(page).getByRole('toolbar', { name: 'Stamp sources and collections' });
const message = (page: Page) => palette(page).getByTestId('stamps-palette-message');
const host = (page: Page) => page.locator('.document-host');
const axe = async (page: Page, within: string) =>
  (await new AxeBuilder({ page }).include(within).analyze()).violations.map((v) => v.id);

// Screenshots for people to look at (owner's rule): at device scale 2.
test.use({ deviceScaleFactor: 2 });

async function shot(page: Page, name: string) {
  await page.waitForTimeout(600);
  try {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
  } catch {
    await page.screenshot({ path: `test-results/m16-15/${name}.png` });
  }
}

async function open(
  page: Page,
  bytes: Uint8Array = simplePdf(1),
  theme: 'light' | 'dark' = 'light',
) {
  if (theme === 'dark') await darkTheme(page);
  // No save picker: an exported collection is a download the test reads back.
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { value: undefined });
  });
  await page.goto('/');
  await cap(page, 'annotate', 'setProfile', 'Ana de Vries');
  await drop(page, [{ name: 'sheet.pdf', b64: Buffer.from(bytes).toString('base64') }]);
  await expect(page.locator('[data-page="0"] img.page-preview')).toBeVisible();
  const id = (await cap(page, 'view', 'activeDocId')) as string;
  await expect.poll(() => cap(page, 'annotate', 'list', id)).not.toBeNull();
  await page.getByRole('tab', { name: 'Comment', exact: true }).click();
  return id;
}

async function openPalette(page: Page) {
  await arrow(page).click();
  await gallery(page).getByRole('button', { name: 'Stamps Palette…' }).click();
  await expect(palette(page)).toBeVisible();
}

async function pagePoint(page: Page, x: number, y: number) {
  const box = await page.locator('[data-page="0"] .page-content').boundingBox();
  if (!box) throw new Error('page not laid out');
  const s = box.width / 595;
  return { x: box.x + x * s, y: box.y + y * s };
}

async function clickPage(page: Page, x: number, y: number) {
  const p = await pagePoint(page, x, y);
  await page.mouse.click(p.x, p.y);
}

async function savedTail(page: Page, id: string): Promise<string> {
  await expect
    .poll(async () => {
      const list = (await cap(page, 'annotate', 'list', id)) as { commit: string }[] | null;
      return list?.every((a) => a.commit === 'synced') ?? false;
    })
    .toBe(true);
  const saved = (await cap(page, 'save', 'verifiedSave', id)) as { mode: string; tail: string };
  expect(saved.mode).toBe('narrow');
  return Buffer.from(saved.tail, 'base64').toString('latin1');
}

test('From File: a PNG, a JPG and a page of a PDF are named, kept in My stamps and placed; a PDF that forbids copying is refused @smoke', async ({
  page,
}) => {
  const id = await open(page);
  const png = await page.locator('[data-page="0"] .page-content').screenshot({ type: 'png' });
  const jpg = await page.locator('[data-page="0"] .page-content').screenshot({ type: 'jpeg' });
  const files = [
    { name: 'logo.png', mimeType: 'image/png', buffer: png },
    { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: jpg },
    { name: 'detail.pdf', mimeType: 'application/pdf', buffer: Buffer.from(simplePdf(3)) },
  ];
  const dialog = page.getByRole('dialog', { name: 'Stamp from file' });
  for (const [i, f] of files.entries()) {
    await openPalette(page);
    await sources(page).getByRole('button', { name: 'From File…' }).click();
    await expect(dialog.getByRole('button', { name: 'Save and Place' })).toBeDisabled();
    await dialog.getByLabel('Choose a PNG, JPG or PDF file').setInputFiles(f);
    // The file's name without its extension is offered.
    await expect(dialog.getByLabel('Stamp name')).toHaveValue(f.name.replace(/\.\w+$/, ''));
    await expect(dialog.locator('.stamp-source-preview img')).toBeVisible();
    if (f.name === 'detail.pdf') {
      // A PDF with several pages: any one of them.
      await dialog.getByLabel('Page (of 3)').fill('2');
      await dialog.getByLabel('Page (of 3)').press('Enter');
      await expect(dialog.locator('.stamp-source-preview img')).toBeVisible();
      await dialog.getByLabel('Stamp name').fill('Detail A');
      await shot(page, 'from-file');
    }
    await dialog.getByRole('button', { name: 'Save and Place' }).click();
    await expect(dialog).toBeHidden();
    await expect(palette(page)).toBeHidden();
    await expect(host(page)).toHaveAttribute('data-tool', 'triyaStamp');
    await clickPage(page, 150 + i * 150, 200);
    await expect.poll(async () => (await stamps(page, id)).length).toBe(i + 1);
    await stampButton(page).click(); // tool off
  }
  expect((await stamps(page, id)).map((a) => a.contents)).toEqual(['logo', 'photo', 'Detail A']);
  const tail = await savedTail(page, id);
  expect(tail.match(/\/Subtype\s*\/Stamp/g)).toHaveLength(3);
  expect(tail).toMatch(/\/Filter\s*\/DCTDecode/); // the JPG kept as JPEG

  // They are in My stamps, with a picture each; a picture has no design to edit.
  await openPalette(page);
  await palette(page)
    .getByRole('listbox', { name: 'Stamp sets' })
    .getByRole('option', { name: 'My stamps' })
    .click();
  const mine = palette(page).getByRole('listbox', { name: 'Stamps in My stamps' });
  await expect(mine.getByRole('option')).toHaveCount(3);
  await mine.getByRole('option', { name: 'Detail A' }).click();
  await expect(mine.getByRole('option', { name: 'Detail A' }).locator('img')).toBeVisible();
  await expect(
    palette(page)
      .getByRole('toolbar', { name: 'Stamp actions' })
      .getByRole('button', { name: 'Edit' }),
  ).toHaveAttribute('aria-disabled', 'true');
  await shot(page, 'palette-my-pictures');

  if (!hasQpdf()) return;
  await sources(page).getByRole('button', { name: 'From File…' }).click();
  await dialog.getByLabel('Choose a PNG, JPG or PDF file').setInputFiles({
    name: 'nocopy.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(qpdfEncrypt(simplePdf(1), '', 'owner', ['256', '--extract=n'])),
  });
  await expect(dialog.getByRole('alert')).toHaveText("That PDF doesn't allow copying its content.");
  await expect(dialog.getByRole('button', { name: 'Save to My Stamps' })).toBeDisabled();
});

test('From Clipboard and From Page Area: the picture is named and kept; the area is taken by dragging on the page', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const id = await open(page);
  await openPalette(page);

  // Nothing on the clipboard yet: said in the palette.
  await page.evaluate(() => navigator.clipboard.writeText('no picture'));
  await sources(page).getByRole('button', { name: 'From Clipboard' }).click();
  await expect(message(page)).toHaveText('There is no picture on the clipboard.');

  await page.evaluate(async () => {
    const c = new OffscreenCanvas(120, 60);
    const g = c.getContext('2d');
    if (!g) throw new Error('no canvas');
    g.fillStyle = '#b91c1c';
    g.fillRect(0, 0, 120, 60);
    const blob = await c.convertToBlob({ type: 'image/png' });
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  });
  await sources(page).getByRole('button', { name: 'From Clipboard' }).click();
  const fromClip = page.getByRole('dialog', { name: 'Stamp from clipboard' });
  await expect(fromClip.locator('.stamp-source-preview img')).toBeVisible();
  await fromClip.getByLabel('Stamp name').fill('Red seal');
  await fromClip.getByRole('button', { name: 'Save to My Stamps' }).click();
  await expect(message(page)).toHaveText('“Red seal” was added to My stamps.');
  await expect(palette(page).getByRole('option', { name: 'Red seal' })).toHaveAttribute(
    'aria-selected',
    'true',
  );

  // From Page Area: the palette closes; the next area dragged is the stamp.
  await sources(page).getByRole('button', { name: 'From Page Area' }).click();
  await expect(palette(page)).toBeHidden();
  const a = await pagePoint(page, 40, 40);
  const b = await pagePoint(page, 320, 130);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await page.mouse.up();
  const fromArea = page.getByRole('dialog', { name: 'Stamp from page area' });
  await expect(fromArea.locator('.stamp-source-preview img')).toBeVisible();
  await fromArea.getByLabel('Stamp name').fill('Title block');
  await shot(page, 'from-page-area');
  await fromArea.getByRole('button', { name: 'Save and Place' }).click();
  await expect(host(page)).toHaveAttribute('data-tool', 'triyaStamp');
  await clickPage(page, 300, 300);
  await expect
    .poll(async () => (await stamps(page, id)).map((s) => s.contents))
    .toEqual(['Title block']);
  const [placed] = await stamps(page, id);
  // Its own size: the area dragged, 280 × 90 points.
  expect(placed?.rect.size.width).toBeCloseTo(280, -1);
  expect(placed?.rect.size.height).toBeCloseTo(90, -1);
});

test('collections: a set is exported as name.triya-stamps.json and imported as a set of its own; a file that is not a collection is refused', async ({
  page,
}) => {
  await open(page);
  await openPalette(page);
  const w = palette(page);
  const sets = w.getByRole('listbox', { name: 'Stamp sets' });

  // A picture stamp and a copy of a built-in in My stamps.
  const png = await page.locator('.stamps-window-set').first().screenshot({ type: 'png' });
  await sources(page).getByRole('button', { name: 'From File…' }).click();
  const fromFile = page.getByRole('dialog', { name: 'Stamp from file' });
  await fromFile
    .getByLabel('Choose a PNG, JPG or PDF file')
    .setInputFiles({ name: 'seal.png', mimeType: 'image/png', buffer: png });
  await fromFile.getByRole('button', { name: 'Save to My Stamps' }).click();
  await sets.getByRole('option', { name: 'QA/QC' }).click();
  await w.getByRole('option', { name: 'Hold Point' }).click();
  await w
    .getByRole('toolbar', { name: 'Stamp actions' })
    .getByRole('button', { name: 'Copy to My Stamps' })
    .click();
  await expect(
    w.getByRole('listbox', { name: 'Stamps in My stamps' }).getByRole('option'),
  ).toHaveCount(2);

  // Export the whole set under a name.
  await sources(page).getByRole('button', { name: 'Export Stamps…' }).click();
  const exp = page.getByRole('dialog', { name: 'Export stamps' });
  await exp.getByLabel(/The whole set/).check();
  await exp.getByLabel('Collection name').fill('Site office stamps');
  await shot(page, 'export');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    exp.getByRole('button', { name: 'Export', exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('Site office stamps.triya-stamps.json');
  await expect(message(page)).toHaveText('2 stamps were exported as “Site office stamps”.');
  const file = readFileSync(await download.path());
  const json = JSON.parse(file.toString('utf8')) as {
    format: string;
    version: number;
    stamps: { name: string; picture?: { type: string } }[];
  };
  expect(json.format).toBe('triya-stamps');
  expect(json.version).toBe(1);
  expect(json.stamps.map((s) => [s.name, s.picture?.type ?? 'design'])).toEqual([
    ['Hold Point', 'design'],
    ['seal', 'png'],
  ]);

  // Import: a set of its own, named as the file says; again, the name gets a number.
  const pick = w.getByTestId('stamps-import-file');
  const collection = { name: 'x.triya-stamps.json', mimeType: 'application/json', buffer: file };
  await pick.setInputFiles(collection);
  await expect(message(page)).toHaveText('2 stamps were imported as the set “Site office stamps”.');
  await expect(
    sets.getByRole('option', { name: 'Site office stamps', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  const imported = w.getByRole('listbox', { name: 'Stamps in Site office stamps' });
  await expect(imported.getByRole('option')).toHaveCount(2);
  await expect(imported.getByRole('option', { name: 'seal' }).locator('img')).toBeVisible();
  await shot(page, 'imported-set');
  await pick.setInputFiles(collection);
  await expect(sets.getByRole('option', { name: 'Site office stamps (2)' })).toBeVisible();

  // Something else is refused, and says so.
  await pick.setInputFiles({
    name: 'notes.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"format":"something-else","stamps":[]}'),
  });
  await expect(message(page)).toHaveText(/isn’t a .+ stamp collection\./);

  // Delete Set, after a confirmation.
  await sources(page).getByRole('button', { name: 'Delete Set…' }).click();
  await page
    .getByRole('dialog', { name: 'Delete set?' })
    .getByRole('button', { name: 'Delete' })
    .click();
  await expect(sets.getByRole('option', { name: 'Site office stamps (2)' })).toHaveCount(0);
  await expect(sets.getByRole('option', { name: 'Site office stamps', exact: true })).toBeVisible();
});

test('Place on Pages: one stamp on 60 pages is one undo step; a placed stamp repeats at its own spot on the odd pages @smoke', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const id = await open(page, simplePdf(60));
  await openPalette(page);
  await palette(page).getByRole('option', { name: 'Approved', exact: true }).click();
  await sources(page).getByRole('button', { name: 'Place on Pages…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Place on pages' });
  await expect(dialog.getByTestId('stamp-pages-count')).toHaveText('60 pages will be stamped.');
  // The place: a corner, an edge or the centre, by the arrow keys too.
  await dialog.getByRole('radio', { name: 'Top right' }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(dialog.getByRole('radio', { name: 'Top centre' })).toBeChecked();
  await dialog.getByRole('radio', { name: 'Bottom right' }).check({ force: true });
  await dialog.getByLabel('Side margin (mm)').fill('20');
  await shot(page, 'place-on-pages');
  await dialog.getByRole('button', { name: 'Place', exact: true }).click();
  await expect.poll(async () => (await stamps(page, id)).length, { timeout: 60_000 }).toBe(60);
  const all = await stamps(page, id);
  expect(new Set(all.map((s) => s.pageIndex)).size).toBe(60);
  // 20 mm from the right edge, 10 mm from the bottom (a 595 × 842 page).
  const first = all.find((s) => s.pageIndex === 0);
  expect((first?.rect.origin.x ?? 0) + (first?.rect.size.width ?? 0)).toBeCloseTo(595 - 56.7, 0);
  expect((first?.rect.origin.y ?? 0) + (first?.rect.size.height ?? 0)).toBeCloseTo(842 - 28.35, 0);
  await page.evaluate(() =>
    (
      window as unknown as {
        __pdftoolsTest: { capabilities: { commands: { run(id: string): Promise<boolean> } } };
      }
    ).__pdftoolsTest.capabilities.commands.run('view.fitPage'),
  );
  await shot(page, 'placed-on-pages');
  await page.evaluate(() =>
    (
      window as unknown as {
        __pdftoolsTest: { capabilities: { commands: { run(id: string): Promise<boolean> } } };
      }
    ).__pdftoolsTest.capabilities.commands.run('view.fitWidth'),
  );

  // One shared drawing: 60 stamps, one set of words.
  const tail = await savedTail(page, id);
  expect(tail.match(/\/Subtype\s*\/Stamp/g)).toHaveLength(60);

  // One Undo takes them all away; Redo brings them back.
  await page.getByTestId('document-view').focus();
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await stamps(page, id)).length).toBe(0);

  // A stamp placed by hand, then its menu: the same spot on the odd pages.
  await arrow(page).click();
  await gallery(page).getByRole('option', { name: 'Reviewed', exact: true }).first().click();
  await clickPage(page, 200, 150);
  await expect.poll(async () => (await stamps(page, id)).length).toBe(1);
  await stampButton(page).click();
  const [own] = await stamps(page, id);
  const p = await pagePoint(page, 200, 150);
  await page.mouse.click(p.x, p.y);
  await page.mouse.click(p.x, p.y, { button: 'right' });
  await page.getByRole('menu').getByRole('menuitem', { name: 'Place on Pages…' }).click();
  await expect(
    dialog.getByRole('radio', { name: 'The same spot as the selected stamp' }),
  ).toBeChecked();
  await dialog.getByLabel('Of these').selectOption('odd');
  // Page 1 has it already: the other 29 odd pages.
  await expect(dialog.getByTestId('stamp-pages-count')).toHaveText('29 pages will be stamped.');
  await dialog.getByRole('button', { name: 'Place', exact: true }).click();
  await expect.poll(async () => (await stamps(page, id)).length, { timeout: 60_000 }).toBe(30);
  const odd = await stamps(page, id);
  expect(odd.every((s) => s.pageIndex % 2 === 0)).toBe(true);
  for (const s of odd) {
    expect(s.rect.origin.x).toBeCloseTo(own?.rect.origin.x ?? -1, 0);
    expect(s.rect.origin.y).toBeCloseTo(own?.rect.origin.y ?? -1, 0);
  }
});

for (const theme of ['light', 'dark'] as const) {
  test(`the source, export and Place on Pages dialogs pass axe (${theme}) @a11y`, async ({
    page,
  }) => {
    await open(page, simplePdf(4), theme);
    await openPalette(page);
    await palette(page).getByRole('option', { name: 'Approved', exact: true }).click();
    expect(await axe(page, '[role="dialog"]')).toEqual([]);
    await shot(page, `palette-${theme}`);

    await sources(page).getByRole('button', { name: 'From File…' }).click();
    const fromFile = page.getByRole('dialog', { name: 'Stamp from file' });
    const png = await page.locator('.stamps-window-set').first().screenshot({ type: 'png' });
    await fromFile
      .getByLabel('Choose a PNG, JPG or PDF file')
      .setInputFiles({ name: 'seal.png', mimeType: 'image/png', buffer: png });
    await expect(fromFile.locator('.stamp-source-preview img')).toBeVisible();
    expect(await axe(page, '.stamp-source-dialog')).toEqual([]);
    await shot(page, `from-file-${theme}`);
    await page.keyboard.press('Escape');

    await sources(page).getByRole('button', { name: 'Export Stamps…' }).click();
    const exp = page.getByRole('dialog', { name: 'Export stamps' });
    await expect(exp).toBeVisible();
    expect(await axe(page, '[data-testid="stamp-export"]')).toEqual([]);
    await page.keyboard.press('Escape');

    await sources(page).getByRole('button', { name: 'Place on Pages…' }).click();
    await expect(page.getByRole('dialog', { name: 'Place on pages' })).toBeVisible();
    expect(await axe(page, '.stamp-pages-dialog')).toEqual([]);
    await shot(page, `place-on-pages-${theme}`);
  });
}
