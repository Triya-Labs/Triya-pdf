import AxeBuilder from '@axe-core/playwright';
import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { simplePdf } from './fixtures/generate.ts';
import { cap, darkTheme, drop } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';

// M16-14 (D-98, plan §14): the Stamp split button on Comment and Home. The
// button places the stamp used last; its arrow opens the gallery (filter,
// Recent, Favourites, the sets, Stamps Palette…). The 85 built-in stamps are
// vector Triya stamps with their words in the UI language. Review status, one
// stamp per code of the active scheme, replaces the Dynamic Stamp dialog and
// writes the words the CRS has always read. The Stamps Palette window lists
// every set and manages My stamps and favourites. Image Stamp left the
// ribbon; Tell Me still finds it and opens From File (M16-15).

interface Obj {
  id: string;
  type: number;
  contents?: string;
}
const STAMP = 13;
const SHOTS = '/mnt/project-files/M16-14';

const stamps = async (page: Page, id: string) =>
  (((await cap(page, 'annotate', 'objects', id)) as Obj[] | null) ?? []).filter(
    (o) => o.type === STAMP,
  );
const ribbon = (page: Page, tab = 'Comment') =>
  page.getByRole('toolbar', { name: `${tab} commands` });
const stampButton = (page: Page, tab = 'Comment') =>
  ribbon(page, tab).getByRole('button', { name: 'Stamp', exact: true });
const arrow = (page: Page, tab = 'Comment') =>
  ribbon(page, tab).getByRole('button', { name: 'Stamp gallery' });
const gallery = (page: Page) => page.getByTestId('stamp-gallery');
const palette = (page: Page) => page.getByRole('dialog', { name: 'Stamps Palette' });
const host = (page: Page) => page.locator('.document-host');
const axe = async (page: Page, within: string) =>
  (await new AxeBuilder({ page }).include(within).analyze()).violations.map((v) => v.id);

// Screenshots for people to look at (owner's rule): at device scale 2.
test.use({ deviceScaleFactor: 2 });

async function shot(page: Page, name: string) {
  // Previews are drawn as their tiles come on screen.
  await page.waitForTimeout(600);
  try {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
  } catch {
    await page.screenshot({ path: `test-results/m16-14/${name}.png` });
  }
}

async function open(page: Page, theme: 'light' | 'dark' = 'light') {
  if (theme === 'dark') await darkTheme(page);
  await page.goto('/');
  await cap(page, 'annotate', 'setProfile', 'Ana de Vries');
  const bytes = simplePdf(1);
  await drop(page, [{ name: 'sheet.pdf', b64: Buffer.from(bytes).toString('base64') }]);
  await expect(page.locator('[data-page="0"] img.page-preview')).toBeVisible();
  const id = (await cap(page, 'view', 'activeDocId')) as string;
  await expect.poll(() => cap(page, 'annotate', 'list', id)).not.toBeNull();
  await page.getByRole('tab', { name: 'Comment', exact: true }).click();
  return { id, bytes };
}

async function clickPage(page: Page, x: number, y: number) {
  const box = await page.locator('[data-page="0"] .page-content').boundingBox();
  if (!box) throw new Error('page not laid out');
  const s = box.width / 595;
  await page.mouse.click(box.x + x * s, box.y + y * s);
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

test('gallery by mouse: filter, pick a built-in, place it; the Stamp button places the last one; saved as a vector stamp @smoke', async ({
  page,
}) => {
  const { id } = await open(page);
  await arrow(page).click();
  const g = gallery(page);
  await expect(g).toBeVisible();
  await expect(g.getByRole('searchbox', { name: 'Filter stamps' })).toBeFocused();
  // Standard is open at first; every stamp has a preview once it is on screen.
  const standard = g.getByRole('listbox', { name: 'Standard' });
  await expect(standard.getByRole('option')).toHaveCount(18);
  await expect(
    standard.getByRole('option', { name: 'Approved', exact: true }).locator('img'),
  ).toBeVisible();

  // The filter narrows the list as it is typed.
  await g.getByRole('searchbox', { name: 'Filter stamps' }).fill('issued constr');
  const results = g.getByRole('listbox', { name: 'Matching stamps' });
  await expect(results.getByRole('option')).toHaveCount(1);
  await results.getByRole('option', { name: 'Issued for Construction' }).click();
  await expect(g).toBeHidden();
  await expect(host(page)).toHaveAttribute('data-tool', 'triyaStamp');
  await expect(stampButton(page)).toHaveAttribute('aria-pressed', 'true');
  await clickPage(page, 300, 150);
  await expect
    .poll(async () => (await stamps(page, id)).map((s) => s.contents))
    .toEqual(['ISSUED FOR CONSTRUCTION']);

  // Off, then the button again: the same stamp, here placed with Enter.
  await stampButton(page).click();
  await expect(host(page)).not.toHaveAttribute('data-tool', 'triyaStamp');
  await stampButton(page).click();
  await expect(host(page)).toHaveAttribute('data-tool', 'triyaStamp');
  await page.getByTestId('document-view').focus();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await stamps(page, id)).length).toBe(2);
  await stampButton(page).click();

  // It heads Recent now.
  await arrow(page).click();
  await expect(
    g
      .getByRole('listbox', { name: 'Recent' })
      .getByRole('option', { name: 'Issued for Construction' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(g).toBeHidden();

  const tail = await savedTail(page, id);
  expect(tail.match(/\/Subtype\s*\/Stamp/g)).toHaveLength(2);
  expect(tail).toMatch(/\/Name\s*\/IssuedForConstruction/);
  expect(tail).toMatch(/\/Stamps\s*<</);
  expect(tail).not.toMatch(/\/Subtype\s*\/Image/); // drawn as vectors, never a picture
});

test('gallery by keyboard: a review status stamp asks the number and revision and writes what the CRS reads', async ({
  page,
}) => {
  const { id } = await open(page);
  await arrow(page).focus();
  await page.keyboard.press('Enter');
  const g = gallery(page);
  await expect(g.getByRole('searchbox', { name: 'Filter stamps' })).toBeFocused();
  await page.keyboard.type('RR');
  await page.keyboard.press('ArrowDown');
  await expect(g.getByRole('option', { name: 'RR Revise & Resubmit' })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(g.getByRole('searchbox', { name: 'Filter stamps' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');

  const ask = page.getByRole('dialog', { name: 'Fill in the stamp' });
  await ask.getByLabel('Document number').fill('P-1001');
  await ask.getByLabel('Revision').fill('C');
  await ask.getByLabel('Revision').press('Enter');
  await expect(host(page)).toHaveAttribute('data-tool', 'triyaStamp');
  await page.getByTestId('document-view').focus();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await stamps(page, id)).length).toBe(1);
  const [stamp] = await stamps(page, id);
  expect(stamp?.contents).toMatch(/^RR Revise & Resubmit\nAna de Vries · .+\nP-1001 · Rev\. C$/);

  const tail = await savedTail(page, id);
  expect(tail).toMatch(/\/Subj\s*\(RR Revise & Resubmit\)/);
  expect(tail).toMatch(/\/T\s*\(Ana de Vries\)/);
  expect(tail).not.toMatch(/\/Subtype\s*\/Image/);
});

test('Stamps Palette: sets, favourite, copy to My stamps, rename, delete, place; Home has the button; Tell Me opens From File', async ({
  page,
}) => {
  const { id } = await open(page);
  await arrow(page).click();
  await gallery(page).getByRole('button', { name: 'Stamps Palette…' }).click();
  const w = palette(page);
  await expect(w).toBeVisible();
  const sets = w.getByRole('listbox', { name: 'Stamp sets' });
  await sets.getByRole('option', { name: 'QA/QC' }).click();
  const grid = w.getByRole('listbox', { name: 'Stamps in QA/QC' });
  await expect(grid.getByRole('option')).toHaveCount(10);
  const tools = w.getByRole('toolbar', { name: 'Stamp actions' });

  // A built-in stamp can be a favourite and copied, never renamed or deleted.
  await grid.getByRole('option', { name: 'Hold Point' }).click();
  await expect(tools.getByRole('button', { name: 'Rename' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await expect(tools.getByRole('button', { name: 'Delete' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await tools.getByRole('button', { name: 'Favourite' }).click();
  await expect(tools.getByRole('button', { name: 'Favourite' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await sets.getByRole('option', { name: 'Favourites' }).click();
  await expect(
    w.getByRole('listbox', { name: 'Stamps in Favourites' }).getByRole('option'),
  ).toHaveCount(1);

  // Copy to My Stamps: the copy is selected in My stamps and can be renamed by F2.
  await w.getByRole('option', { name: 'Hold Point' }).click();
  await tools.getByRole('button', { name: 'Copy to My Stamps' }).click();
  await expect(w.getByTestId('stamps-palette-message')).toHaveText(
    '“Hold Point” was copied to My stamps.',
  );
  const mine = w.getByRole('listbox', { name: 'Stamps in My stamps' });
  await expect(mine.getByRole('option', { name: 'Hold Point' })).toBeFocused();
  await page.keyboard.press('F2');
  await w.getByRole('textbox', { name: 'Stamp name' }).fill('Hold, client');
  await page.keyboard.press('Enter');
  await expect(mine.getByRole('option', { name: 'Hold, client' })).toBeFocused();

  // Enter places the selected stamp: the window closes and the tool is on.
  await page.keyboard.press('Enter');
  await expect(w).toBeHidden();
  await expect(host(page)).toHaveAttribute('data-tool', 'triyaStamp');
  await clickPage(page, 300, 200);
  await expect
    .poll(async () => (await stamps(page, id)).map((s) => s.contents))
    .toEqual(['HOLD POINT']);
  await stampButton(page).click();

  // Delete (after a confirmation) takes it out of My stamps.
  await arrow(page).click();
  await gallery(page).getByRole('button', { name: 'Stamps Palette…' }).click();
  await w.getByRole('option', { name: 'Hold, client' }).click();
  await page.keyboard.press('Delete');
  await page
    .getByRole('dialog', { name: 'Delete stamp?' })
    .getByRole('button', { name: 'Delete' })
    .click();
  await expect(w.getByRole('option', { name: 'Hold, client' })).toHaveCount(0);
  await w.locator('.ui-dialog-footer').getByRole('button', { name: 'Close' }).click();

  // Home has the same split button; Image Stamp is no longer on the ribbon.
  await expect(ribbon(page).getByRole('button', { name: 'Image Stamp' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Home', exact: true }).click();
  await arrow(page, 'Home').click();
  await expect(gallery(page)).toBeVisible();
  await page.keyboard.press('Escape');

  // Tell Me still finds Image Stamp: it opens From File (M16-15).
  await page.keyboard.press('Alt+q');
  const box = page.getByRole('combobox', { name: 'Tell me what you want to do' });
  await box.fill('image stamp');
  await box.press('Enter');
  await page
    .getByTestId('tell-me')
    .getByRole('option', { name: /Image Stamp/ })
    .click();
  await expect(page.getByRole('dialog', { name: 'Stamp from file' })).toBeVisible();
});

for (const theme of ['light', 'dark'] as const) {
  test(`the gallery and the Stamps Palette pass axe, with a picture of every set (${theme}) @a11y`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await open(page, theme);
    await arrow(page).click();
    const g = gallery(page);
    await expect(
      g.getByRole('option', { name: 'Approved', exact: true }).locator('img'),
    ).toBeVisible();
    expect(await axe(page, '.stamp-gallery-popover')).toEqual([]);
    await shot(page, `01-gallery-${theme}`);
    await g.getByRole('searchbox', { name: 'Filter stamps' }).fill('checked');
    await expect(g.getByRole('listbox', { name: 'Matching stamps' })).toBeVisible();
    expect(await axe(page, '.stamp-gallery-popover')).toEqual([]);
    await shot(page, `02-gallery-filter-${theme}`);
    await g.getByRole('searchbox', { name: 'Filter stamps' }).fill('');

    await g.getByRole('button', { name: 'Stamps Palette…' }).click();
    const w = palette(page);
    await expect(w).toBeVisible();
    const sets = w.getByRole('listbox', { name: 'Stamp sets' });
    const names = [
      'Standard',
      'Engineering',
      'Sign-off',
      'Dated',
      'QA/QC',
      'Piping and mechanical',
      'Electrical and instruments',
      'Civil and structural',
      'Review status',
    ];
    for (const [i, name] of names.entries()) {
      await sets.getByRole('option', { name, exact: true }).click();
      const grid = w.getByRole('listbox', { name: `Stamps in ${name}` });
      await expect(grid.getByRole('option').first().locator('img')).toBeVisible();
      if (i === 0) {
        await grid.getByRole('option', { name: 'Approved', exact: true }).click();
        expect(await axe(page, '[role="dialog"]')).toEqual([]);
      }
      await shot(
        page,
        `${String(i + 3).padStart(2, '0')}-set-${name.toLowerCase().replace(/\W+/g, '-')}-${theme}`,
      );
    }
    expect(await axe(page, '[role="dialog"]')).toEqual([]);
  });
}
