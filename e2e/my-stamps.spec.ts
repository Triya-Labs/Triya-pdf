import AxeBuilder from '@axe-core/playwright';
import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { simplePdf } from './fixtures/generate.ts';
import { cap, darkTheme, drop } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';

// M16-13 (D-98, ADR-039 Amendment 2): My stamps. A stamp is made in the maker
// (layout, words with live values and a named blank, look), kept on this
// device, and placed by click (natural size), drag (proportions kept) and
// Enter (page centre), the tool staying on. The blank is asked once and kept
// until the tool changes. A value changed in the Properties pane draws the
// stamp again as one undo step. Ctrl+S keeps the design and values in the
// page's Triya data, so the reopened file shows them again.
/* eslint-disable @typescript-eslint/no-non-null-assertion -- objects known to exist */

interface Obj {
  id: string;
  type: number;
  rect: { origin: { x: number; y: number }; size: { width: number; height: number } };
  contents?: string;
}
const STAMP = 13;
const SHOTS = '/mnt/project-files/M16-13';

const objects = async (page: Page, id: string) =>
  ((await cap(page, 'annotate', 'objects', id)) as Obj[] | null) ?? [];
const stamps = async (page: Page, id: string) =>
  (await objects(page, id)).filter((o) => o.type === STAMP);
const ribbon = (page: Page) => page.getByRole('toolbar', { name: 'Comment commands' });
const gallery = (page: Page) => page.getByTestId('stamp-gallery');
const openGallery = async (page: Page) => {
  await ribbon(page).getByRole('button', { name: 'Stamp gallery' }).click();
  await expect(gallery(page)).toBeVisible();
};
const maker = (page: Page) => page.getByRole('dialog', { name: 'New stamp' });
const blanks = (page: Page) => page.getByRole('dialog', { name: 'Fill in the stamp' });
const host = (page: Page) => page.locator('.document-host');
/** A dialog is modal (the rest of the app is hidden from assistive technology): checked alone. */
const axe = async (page: Page, within: string) =>
  (await new AxeBuilder({ page }).include(within).analyze()).violations.map((v) => v.id);

// Screenshots for people to look at (owner's rule): at device scale 2.
test.use({ deviceScaleFactor: 2 });

async function shot(page: Page, name: string) {
  await page.waitForTimeout(300);
  try {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
  } catch {
    await page.screenshot({ path: `test-results/m16-13/${name}.png` });
  }
}

async function reopen(page: Page, bytes: Uint8Array, name: string): Promise<string> {
  const before = await cap(page, 'view', 'activeDocId');
  await drop(page, [{ name, b64: Buffer.from(bytes).toString('base64') }]);
  await expect.poll(() => cap(page, 'view', 'activeDocId')).not.toBe(before);
  await expect(page.locator('[data-page="0"] img.page-preview').first()).toBeVisible();
  const id = (await cap(page, 'view', 'activeDocId')) as string;
  await expect.poll(() => cap(page, 'annotate', 'list', id)).not.toBeNull();
  return id;
}

async function open(page: Page, theme: 'light' | 'dark' = 'light') {
  if (theme === 'dark') await darkTheme(page);
  await page.goto('/');
  await cap(page, 'annotate', 'setProfile', 'Ana de Vries');
  const bytes = simplePdf(1);
  const id = await reopen(page, bytes, 'my-stamps.pdf');
  await page.getByRole('tab', { name: 'Comment', exact: true }).click();
  return { id, bytes };
}

/** The on-screen point of a page point (top-left origin, 595 pt wide page). */
async function at(page: Page, x: number, y: number) {
  const box = await page.locator('[data-page="0"] .page-content').boundingBox();
  if (!box) throw new Error('page not laid out');
  const s = box.width / 595;
  return { x: box.x + x * s, y: box.y + y * s };
}

/** A sign-off stamp with a blank, made in the maker (opened by the ribbon button). */
async function makeSignOff(page: Page) {
  // New Stamp… at the foot of the Stamp gallery opens the maker (M16-14).
  await openGallery(page);
  await gallery(page).getByRole('button', { name: 'New Stamp…' }).click();
  const d = maker(page);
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
  return d;
}

async function settled(page: Page, id: string) {
  await expect
    .poll(async () => {
      const list = (await cap(page, 'annotate', 'list', id)) as { commit: string }[] | null;
      return list?.every((a) => a.commit === 'synced') ?? false;
    })
    .toBe(true);
}

test('make a stamp, place it by click, drag and Enter, change a value, save and reopen @smoke', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  const { id, bytes } = await open(page);
  const d = await makeSignOff(page);
  await shot(page, '01-maker-light');
  await d.getByRole('button', { name: 'Save and Place' }).click();

  // The blank is asked before the first placing, and kept for the tool.
  const b = blanks(page);
  await expect(b).toBeVisible();
  await b.getByLabel('Checked by').fill('B. Engineer');
  await expect(b.getByLabel('Use these for every stamp until I change tools')).toBeChecked();
  await shot(page, '02-blanks-light');
  await b.getByRole('button', { name: 'Continue' }).click();
  await expect(host(page)).toHaveAttribute('data-tool', 'triyaStamp');

  // Click: natural size, centred on the point (as the outline under the pointer showed).
  let p = await at(page, 160, 150);
  await page.mouse.click(p.x, p.y);
  await expect.poll(async () => (await stamps(page, id)).length).toBe(1);
  const [one] = await stamps(page, id);
  const centre = (r: Obj['rect']) => ({
    x: r.origin.x + r.size.width / 2,
    y: r.origin.y + r.size.height / 2,
  });
  expect(Math.abs(centre(one!.rect).x - 160)).toBeLessThan(2);
  expect(Math.abs(centre(one!.rect).y - 150)).toBeLessThan(2);
  const natural = one!.rect.size;
  expect(natural.width).toBeGreaterThan(natural.height);

  // Drag: sized by the drag's width, proportions kept. The tool stays on.
  p = await at(page, 320, 120);
  const q = await at(page, 320 + natural.width * 1.5, 125);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move((p.x + q.x) / 2, q.y, { steps: 4 });
  await page.mouse.move(q.x, q.y, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await stamps(page, id)).length).toBe(2);
  const dragged = (await stamps(page, id)).find((s) => s.id !== one!.id)!;
  expect(dragged.rect.size.width / dragged.rect.size.height).toBeCloseTo(
    natural.width / natural.height,
    1,
  );
  expect(dragged.rect.size.width).toBeGreaterThan(natural.width * 1.3);

  // Enter: at the page centre.
  await page.getByTestId('document-view').focus();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await stamps(page, id)).length).toBe(3);
  const centred = (await stamps(page, id)).find((s) => s.id !== one!.id && s.id !== dragged.id)!;
  expect(Math.abs(centre(centred.rect).x - 595 / 2)).toBeLessThan(2);
  await expect(host(page)).toHaveAttribute('data-tool', 'triyaStamp');
  await shot(page, '03-placed-light');

  // Every stamp was filled in with the reviewer, today's date and the blank.
  for (const s of await stamps(page, id))
    expect(s.contents).toMatch(
      /^APPROVED\nName: Ana de Vries\nDate: .+\nChecked by: B\. Engineer$/,
    );

  // A value changed in the Properties pane: drawn again, one undo step.
  await ribbon(page).getByRole('button', { name: 'Stamp', exact: true }).click(); // tool off
  await expect(host(page)).not.toHaveAttribute('data-tool', 'triyaStamp');
  await settled(page, id);
  await cap(page, 'annotate', 'select', id, 0, one!.id);
  await page.getByRole('tab', { name: 'View', exact: true }).click();
  await page.getByRole('button', { name: 'Properties Pane', exact: true }).click();
  const values = page.locator('[data-section="stampValues"]');
  await expect(values.getByLabel('Checked by')).toHaveValue('B. Engineer');
  await expect(values.getByLabel('Reviewer name')).toHaveValue('Ana de Vries');
  await values.getByLabel('Checked by').fill('C. Lead');
  await values.getByLabel('Checked by').press('Tab');
  const contentsOf = async (sid: string) =>
    (await objects(page, id)).find((o) => o.id === sid)?.contents;
  await expect.poll(() => contentsOf(one!.id)).toMatch(/Checked by: C\. Lead$/);
  expect(await contentsOf(dragged.id)).toMatch(/Checked by: B\. Engineer$/);
  await values.scrollIntoViewIfNeeded();
  await shot(page, '04-values-light');
  await cap(page, 'annotate', 'undo', id);
  await expect.poll(() => contentsOf(one!.id)).toMatch(/Checked by: B\. Engineer$/);
  await cap(page, 'annotate', 'redo', id);
  await expect.poll(() => contentsOf(one!.id)).toMatch(/Checked by: C\. Lead$/);

  // Ctrl+S (narrow) keeps the stamps, their /Name and the Triya data.
  await settled(page, id);
  const s = (await cap(page, 'save', 'verifiedSave', id)) as { mode: string; tail: string };
  expect(s.mode).toBe('narrow');
  const tail = Buffer.from(s.tail, 'base64').toString('latin1');
  expect(tail.match(/\/Subtype\s*\/Stamp/g)).toHaveLength(3);
  expect(tail).toMatch(/\/Name\s*\/Approved/);
  expect(tail).toMatch(/\/Stamps\s*<</);
  const file = Buffer.concat([Buffer.from(bytes), Buffer.from(s.tail, 'base64')]);

  // Reopened: the stamp's values are in the Properties pane again.
  const again = await reopen(page, file, 'my-stamps-saved.pdf');
  await expect.poll(async () => (await stamps(page, again)).length).toBe(3);
  const back = (await stamps(page, again)).find((o) => o.contents?.includes('C. Lead'))!;
  await cap(page, 'annotate', 'select', again, 0, back.id);
  await expect(page.locator('[data-section="stampValues"]').getByLabel('Checked by')).toHaveValue(
    'C. Lead',
  );
});

test('the maker, the blanks dialog and My stamps in the gallery pass axe, light and dark @a11y', async ({
  page,
}) => {
  test.setTimeout(120_000);
  for (const theme of ['light', 'dark'] as const) {
    await page.setViewportSize({ width: 1280, height: 800 });
    await open(page, theme);
    if (theme === 'light') {
      await makeSignOff(page);
      expect(await axe(page, '[role="dialog"]')).toEqual([]);
      await maker(page).getByRole('button', { name: 'Save to My Stamps' }).click();
      await expect(maker(page)).toBeHidden();
    } else {
      // My stamps are kept on this device: the stamp made in light is still there.
      await openGallery(page);
      const mine = gallery(page).getByRole('listbox', { name: 'My stamps' });
      await expect(mine.getByRole('option', { name: 'Approved, checked' })).toBeVisible();
      await shot(page, '05-menu-dark');
      expect(await axe(page, '.stamp-gallery-popover')).toEqual([]);
      // The maker: New Stamp… at the foot of the gallery.
      await gallery(page).getByRole('button', { name: 'New Stamp…' }).click();
      await expect(maker(page)).toBeVisible();
      await maker(page).getByTestId('stamp-maker-shape').selectOption('oval');
      await maker(page).getByTestId('stamp-maker-border').selectOption('double');
      await shot(page, '06-maker-dark');
      expect(await axe(page, '[role="dialog"]')).toEqual([]);
      await maker(page).getByRole('button', { name: 'Cancel' }).click();
      // Picking the stamp asks for its blank first.
      await openGallery(page);
      await gallery(page)
        .getByRole('listbox', { name: 'My stamps' })
        .getByRole('option', { name: 'Approved, checked' })
        .click();
      await expect(blanks(page)).toBeVisible();
      await shot(page, '07-blanks-dark');
      expect(await axe(page, '[role="dialog"]')).toEqual([]);
      await blanks(page).getByRole('button', { name: 'Cancel' }).click();

      // Clear all local data deletes My stamps too: it says so and offers the export first.
      await page.getByTestId('file-tab').click();
      const backstage = page.getByTestId('backstage');
      await backstage.getByRole('button', { name: 'Settings', exact: true }).click();
      await backstage.getByRole('button', { name: 'Clear all local data…' }).click();
      const confirm = page.getByRole('dialog', { name: 'Clear all local data?' });
      await expect(confirm.getByTestId('local-data-warn-stamps')).toContainText(
        '1 stamp in My stamps is deleted too',
      );
      const download = page.waitForEvent('download');
      await confirm.getByRole('button', { name: 'Export My Stamps…' }).click();
      expect((await download).suggestedFilename()).toBe('My stamps.triya-stamps.json');
      await shot(page, '08-clear-all-dark');
      expect(await axe(page, '[role="dialog"]')).toEqual([]);
    }
  }
});
