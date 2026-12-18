import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { layerFile, layerFileBytes, type ManifestFile } from './fixtures/layer-corpus/index.ts';
import { cap, drop } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';
import { printCalls, stubFramePrint } from './support/printStub.ts';

// M15-03 (D-80, ADR-036 Amendment 1): the Layers pane's drawing layer switches are
// the reader's view, kept on this device for the file; Save as File's Default
// writes them into the file with the next Ctrl+S; print and Print-Ready print the
// layers as shown unless the file's default is asked for. The layer corpus (M15-01)
// has a legend swatch per layer, so what is drawn is read from the pixels.

const PLAN = '01_cad_plan_8_layers.pdf';
const plan = layerFile(PLAN);
const tabs = (page: Page) => page.getByRole('tablist', { name: 'Open documents' }).getByRole('tab');
const pane = (page: Page) => page.locator('.layers-pane');
const drawing = (page: Page) => pane(page).getByRole('list', { name: 'Drawing layers' });
const eye = (page: Page, name: string) =>
  drawing(page).getByRole('button', { name: new RegExp(`^(Show|Hide) ${name}( \\(locked\\))?$`) });

async function openFile(page: Page, name: string, bytes: Uint8Array | Buffer): Promise<void> {
  await drop(page, [{ name, b64: Buffer.from(bytes).toString('base64') }]);
  await expect(tabs(page).filter({ hasText: name })).toHaveAttribute('aria-selected', 'true');
  await page.locator('[data-page="0"] img.page-preview').waitFor();
}

/** Shows the Layers pane (its button toggles it, and the pane may already be open). */
async function openLayers(page: Page): Promise<void> {
  const button = page
    .getByRole('complementary', { name: 'Navigation panes' })
    .getByRole('button', { name: 'Layers' });
  await expect(async () => {
    if ((await pane(page).count()) === 0) await button.click();
    await expect(drawing(page)).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 10_000 });
}

/** The layers whose legend swatch is inked in `png` (an image of page 0, any scale). */
async function inkedIn(page: Page, png: string, f: ManifestFile): Promise<string[]> {
  return page.evaluate(
    async ([png, probes, w, h]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${png}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const g = c.getContext('2d');
      if (!g) return [];
      g.drawImage(img, 0, 0);
      const out: string[] = [];
      for (const p of probes) {
        const x = Math.round((p.at[0] / w) * c.width);
        const y = Math.round(((h - p.at[1]) / h) * c.height);
        const d = g.getImageData(x - 1, y - 1, 3, 3).data;
        let min = 255;
        for (let i = 0; i < d.length; i += 4)
          min = Math.min(min, d[i] ?? 255, d[i + 1] ?? 255, d[i + 2] ?? 255);
        if (p.layer && min < 215) out.push(p.layer);
      }
      return out;
    },
    [png, plan.probes, f.width, f.height] as const,
  );
}

/** The layers drawn on screen on page 0. */
async function shownOnScreen(page: Page): Promise<string[]> {
  const shot = await page.locator('[data-page="0"] .page-content').screenshot();
  return inkedIn(page, shot.toString('base64'), plan);
}

const allKeys = plan.layers.map((l) => l.key);
const without = (drop: string[]) => allKeys.filter((k) => !drop.includes(k));

test('switching a drawing layer changes the view only; the file keeps it for next time', async ({
  page,
}) => {
  await page.goto('/');
  await openFile(page, 'plan.pdf', layerFileBytes(PLAN));
  await openLayers(page);
  await expect(pane(page).getByTestId('layers-note')).toHaveText(
    "Showing the file's default layers. Switching a layer changes only your view.",
  );
  // Nested as the file lists them: Hot water and Cold water under Piping.
  await expect(drawing(page).getByRole('listitem')).toHaveCount(plan.layers.length);
  await expect(eye(page, 'Walls')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => shownOnScreen(page)).toEqual(allKeys);

  await eye(page, 'Walls').click();
  await expect(eye(page, 'Walls')).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => shownOnScreen(page), { timeout: 15_000 }).toEqual(without(['walls']));
  // A parent hides its sub-layers; theirs stay on and say why.
  await eye(page, 'Piping').click();
  await expect
    .poll(() => shownOnScreen(page), { timeout: 15_000 })
    .toEqual(without(['walls', 'piping', 'hot', 'cold']));
  await expect(eye(page, 'Hot water')).toHaveAttribute('aria-pressed', 'true');
  await expect(eye(page, 'Hot water')).toHaveAccessibleDescription(
    'Hidden because Piping is hidden.',
  );
  // A locked layer can't be switched.
  const locked = eye(page, 'Title block \\(locked\\)');
  await expect(locked).toHaveAttribute('aria-disabled', 'true');
  await locked.click({ force: true });
  await expect(locked).toHaveAttribute('aria-pressed', 'true');
  await expect(pane(page).getByTestId('layers-note')).toContainText('differs');
  // A view only: the document is not changed.
  await expect(tabs(page).first()).not.toHaveAccessibleName(/unsaved/);
  const { violations } = await new AxeBuilder({ page }).include('.layers-pane').analyze();
  expect(violations.map((v) => v.id)).toEqual([]);

  // Closed and opened again: the switches are back, as is the drawing.
  await page.getByRole('button', { name: 'Close plan.pdf' }).click();
  await expect(tabs(page)).toHaveCount(0);
  await openFile(page, 'plan again.pdf', layerFileBytes(PLAN));
  await openLayers(page);
  await expect(eye(page, 'Walls')).toHaveAttribute('aria-pressed', 'false');
  await expect
    .poll(() => shownOnScreen(page), { timeout: 15_000 })
    .toEqual(without(['walls', 'piping', 'hot', 'cold']));

  // Reset: back to the file's default.
  await pane(page).getByRole('button', { name: 'Layer options' }).click();
  await page.getByRole('menuitem', { name: /Reset to File's Default/ }).click();
  await expect(eye(page, 'Walls')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => shownOnScreen(page), { timeout: 15_000 }).toEqual(allKeys);
  await expect(tabs(page).first()).not.toHaveAccessibleName(/unsaved/);
});

test("Save as File's Default writes the layers into the file with Ctrl+S; undo takes it back", async ({
  page,
}) => {
  await page.goto('/');
  await openFile(page, 'plan.pdf', layerFileBytes(PLAN));
  await openLayers(page);
  await eye(page, 'Walls').click();
  await expect(eye(page, 'Walls')).toHaveAttribute('aria-pressed', 'false');
  await pane(page).getByRole('button', { name: 'Layer options' }).click();
  await page.getByRole('menuitem', { name: /Save as File's Default/ }).click();
  // Staged for the next save: the document is changed, the view is as it was.
  await expect(tabs(page).first()).toHaveAccessibleName(/unsaved/);
  await expect(pane(page).getByTestId('layers-note')).toContainText('default layers');
  await expect(eye(page, 'Walls')).toHaveAttribute('aria-pressed', 'false');
  // One undo step.
  await page.keyboard.press('Control+Z');
  await expect(pane(page).getByTestId('layers-note')).toContainText('differs');
  await page.keyboard.press('Control+Y');
  await expect(pane(page).getByTestId('layers-note')).toContainText('default layers');

  await page.evaluate(() => {
    (window as unknown as { showSaveFilePicker: unknown }).showSaveFilePicker = async () => {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle('e2e-files', { create: true });
      return dir.getFileHandle('plan.pdf', { create: true });
    };
  });
  await page.keyboard.press('Control+S');
  await expect(tabs(page).first()).not.toHaveAccessibleName(/unsaved/);
  const saved = Buffer.from((await cap(page, 'open', 'readFile', 'plan.pdf')) as string, 'base64');
  // Incremental (rule 7): the original bytes, then the update.
  expect(
    saved.subarray(0, layerFileBytes(PLAN).length).equals(Buffer.from(layerFileBytes(PLAN))),
  ).toBe(true);
  await page.getByRole('button', { name: 'Close plan.pdf' }).click();

  // Opened anew, the file's default hides Walls; nothing is switched.
  await openFile(page, 'saved.pdf', saved);
  await openLayers(page);
  await expect(eye(page, 'Walls')).toHaveAttribute('aria-pressed', 'false');
  await expect(pane(page).getByTestId('layers-note')).toContainText('default layers');
  await expect.poll(() => shownOnScreen(page), { timeout: 15_000 }).toEqual(without(['walls']));
});

/** The layers inked on page 0 of the print document (its first band). */
async function printed(page: Page): Promise<string[]> {
  const png = await page.evaluate(() => {
    // The frame's own realm: not an instance of this window's HTMLImageElement.
    const img = document
      .querySelector<HTMLIFrameElement>('iframe.print-frame')
      ?.contentDocument?.querySelector<HTMLImageElement>('.sheet img');
    if (!img) return '';
    const c = document.createElement('canvas');
    // The band is the page's top 1,024 rows; the legend sits in it. Draw it onto a
    // page-sized canvas so the probes' fractions apply.
    const scale = img.naturalWidth / 1683.7795275590554;
    c.width = img.naturalWidth;
    c.height = Math.round(1190.5511811023623 * scale);
    const g = c.getContext('2d');
    if (!g) return '';
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0);
    return c.toDataURL('image/png').split(',')[1] ?? '';
  });
  return inkedIn(page, png, plan);
}

test('print prints the layers as shown, or the file’s default when ticked', async ({ page }) => {
  await stubFramePrint(page);
  await page.goto('/');
  await openFile(page, 'plan.pdf', layerFileBytes(PLAN));
  await openLayers(page);
  const dialog = page.getByRole('dialog', { name: 'Print' });
  // Never-print layers never print.
  await page.keyboard.press('Control+P');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('print-layers')).toHaveCount(0);
  // Each sheet the page's own size (kept for the next prints), so the probes' fractions apply.
  await dialog.getByRole('combobox', { name: 'Paper size' }).selectOption('match');
  await dialog.getByRole('button', { name: 'Print', exact: true }).click();
  await expect.poll(() => printCalls(page)).toBe(1);
  expect(await printed(page)).toEqual(without(['vports']));

  await eye(page, 'Walls').click();
  await expect(eye(page, 'Walls')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Control+P');
  await expect(dialog.getByTestId('print-layers')).toContainText(
    'The layers print as shown: 1 layer hidden.',
  );
  const { violations } = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  await dialog.getByRole('button', { name: 'Print', exact: true }).click();
  await expect.poll(() => printCalls(page)).toBe(2);
  expect(await printed(page)).toEqual(without(['vports', 'walls']));

  await page.keyboard.press('Control+P');
  await dialog.getByRole('checkbox', { name: "Use the file's default layers" }).check();
  await expect(dialog.getByTestId('print-layers')).toContainText(
    'The layers print as the file sets them.',
  );
  await dialog.getByRole('button', { name: 'Print', exact: true }).click();
  await expect.poll(() => printCalls(page)).toBe(3);
  expect(await printed(page)).toEqual(without(['vports']));
});
