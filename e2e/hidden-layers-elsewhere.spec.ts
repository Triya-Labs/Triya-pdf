import AxeBuilder from '@axe-core/playwright';
import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { simplePdf } from './fixtures/generate.ts';
import { cap, darkTheme, drop } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';

// M15-07 (D-81, plan M15 §7): hidden markup layers elsewhere. Measurements on a
// hidden layer leave the Measurements pane's list and totals (with "1 layer
// hidden: 1 measurement not counted" and Show them), the placed summary and the
// export; the Comments pane lists every comment, dims a hidden layer's and
// filters by layer; Export CRS has "Only visible layers", off by default.
// Self-made PDFs only.

interface Obj {
  id: string;
  type: number;
  contents?: string;
}

const T = { LINE: 4, FREETEXT: 3 };
const MM = 72 / 25.4;
const H = 842; // simplePdf is A4: user y → EmbedPDF y = H - y
const SHOTS = '/mnt/project-files/M15-07';

test.use({ deviceScaleFactor: 2 });

const measureTab = (page: Page) => page.getByRole('toolbar', { name: 'Measure commands' });
const mpane = (page: Page) => page.getByTestId('measurements-pane');
const cpane = (page: Page) => page.getByTestId('comments-pane');
const layersPane = (page: Page) => page.locator('.layers-pane');
const layerList = (page: Page) => layersPane(page).getByRole('list', { name: 'Markup layers' });
const objects = async (page: Page, id: string) =>
  ((await cap(page, 'annotate', 'objects', id)) as Obj[] | null) ?? [];
const valueOf = async (page: Page, id: string, annot: string) =>
  (await objects(page, id)).find((o) => o.id === annot)?.contents ?? null;
const layerOf = async (page: Page, id: string, annot: string) =>
  ((await cap(page, 'layers', 'markup', id)) as { on: Record<string, string | null> }).on[annot] ??
  null;
const axe = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id);

async function shot(page: Page, name: string) {
  await page.waitForTimeout(500);
  try {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
  } catch {
    await page.screenshot({ path: `test-results/M15-07/${name}.png` });
  }
}

async function open(page: Page) {
  await page.setViewportSize({ width: 1366, height: 800 });
  await page.goto('/');
  await cap(page, 'annotate', 'setProfile', 'Ana de Vries');
  await drop(page, [{ name: 'plan.pdf', b64: Buffer.from(simplePdf(1)).toString('base64') }]);
  await expect(page.locator('[data-page="0"] img.page-preview')).toBeVisible();
  const id = (await cap(page, 'view', 'activeDocId')) as string;
  await expect.poll(() => cap(page, 'annotate', 'list', id)).not.toBeNull();
  return id;
}

async function openRail(page: Page, rail: string, shown: () => Promise<boolean>) {
  await expect(async () => {
    if (!(await shown())) await page.locator(`[data-rail="${rail}"] button`).click();
    expect(await shown()).toBe(true);
  }).toPass({ timeout: 10_000 });
}

const openLayers = (page: Page) => openRail(page, 'rail.layers', () => layerList(page).isVisible());
const openMeasurements = (page: Page) =>
  openRail(page, 'rail.measurements', () => mpane(page).isVisible());
const openComments = (page: Page) => openRail(page, 'rail.comments', () => cpane(page).isVisible());

/** A new layer from the Layers pane, with the selected markups moved onto it. */
async function newLayerWith(page: Page, id: string, name: string, markups: string[]) {
  await openLayers(page);
  await layersPane(page).getByRole('button', { name: 'New Layer' }).click();
  await layersPane(page).getByRole('textbox', { name: 'Name of the layer' }).fill(name);
  await page.keyboard.press('Enter');
  await cap(page, 'annotate', 'selectMany', id, markups);
  await layerList(page)
    .getByRole('button', { name: `Options for ${name}`, exact: true })
    .click();
  await page.getByRole('menuitem', { name: 'Move Selected Markups Here' }).click();
  for (const m of markups) await expect.poll(() => layerOf(page, id, m)).toBe(name);
}

const eye = (page: Page, verb: 'Hide' | 'Show', name: string) =>
  layerList(page).getByRole('button', { name: `${verb} ${name}`, exact: true });

/** A Length from a → b (user-space points), drawn by clicks and then set exactly. */
async function length(page: Page, id: string, a: [number, number], b: [number, number]) {
  const before = new Set((await objects(page, id)).map((o) => o.id));
  await measureTab(page).getByRole('button', { name: 'Length', exact: true }).click();
  const box = await page.locator('[data-page="0"] .page-content').boundingBox();
  if (!box) throw new Error('page not laid out');
  const s = box.width / 595;
  for (const [x, y] of [
    [100, 150],
    [200, 150],
  ] as const) {
    await page.mouse.move(box.x + x * s, box.y + y * s, { steps: 3 });
    await page.mouse.click(box.x + x * s, box.y + y * s);
  }
  await page.keyboard.press('Enter');
  let m: string | undefined;
  await expect
    .poll(async () => {
      m = (await objects(page, id)).find(
        (o) => o.type === T.LINE && !before.has(o.id) && !!o.contents,
      )?.id;
      return m ?? null;
    })
    .not.toBeNull();
  if (!m) throw new Error('no measurement');
  await page.keyboard.press('Escape');
  await cap(page, 'annotate', 'update', id, 0, m, {
    linePoints: { start: { x: a[0], y: H - a[1] }, end: { x: b[0], y: H - b[1] } },
  });
  await expect.poll(() => valueOf(page, id, m ?? '')).toMatch(/ m$/);
  return m;
}

test('Measurements pane, summary and export leave a hidden layer out; Show them @smoke', async ({
  page,
}) => {
  const id = await open(page);
  await page.getByRole('tab', { name: 'Measure', exact: true }).click();
  await measureTab(page).getByRole('button', { name: 'Set Scale' }).click();
  const dialog = page.getByRole('dialog', { name: 'Set scale' });
  await dialog.getByLabel('Real').fill('100');
  await dialog.getByLabel('Units').selectOption({ label: 'Metres' });
  await dialog.getByLabel('Decimal places').selectOption({ value: '2' });
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(dialog).toBeHidden();
  const wall = await length(page, id, [60, 120], [60 + 20 * MM, 120]); // 2.00 m
  const demo = await length(page, id, [60, 300], [60 + 15 * MM, 300]); // 1.50 m
  await expect.poll(() => layerOf(page, id, wall)).toBe('Measurements');

  // The summary first, with both lengths.
  await openMeasurements(page);
  const group = mpane(page).getByTestId('measure-group-length');
  await expect(group).toContainText('Total 3.50 m');
  await mpane(page).getByRole('button', { name: 'Place summary' }).click();
  let sid = '';
  await expect
    .poll(async () => {
      const s = (await objects(page, id)).find(
        (o) => o.type === T.FREETEXT && (o.contents ?? '').startsWith('Measurements'),
      );
      sid = s?.id ?? '';
      return s?.contents ?? null;
    })
    .toContain('Length\t2\t3.50 m');

  // The demolition length on its own layer, hidden.
  await newLayerWith(page, id, 'Demolition', [demo]);
  await eye(page, 'Hide', 'Demolition').click();

  await openMeasurements(page);
  const note = mpane(page).getByTestId('measure-hidden-note');
  await expect(note).toContainText('1 layer hidden: 1 measurement not counted');
  await expect(mpane(page).getByTestId('measure-row')).toHaveCount(1);
  await expect(group).toContainText('Total 2.00 m');
  await expect.poll(() => valueOf(page, id, sid)).toContain('Length\t1\t2.00 m');
  expect(await axe(page)).toEqual([]);
  await shot(page, '01-measurements-hidden-light');

  // The export says so too.
  await mpane(page).getByRole('button', { name: 'Export…' }).click();
  const exp = page.getByRole('dialog', { name: 'Export measurements' });
  await expect(exp.getByTestId('measure-hidden-note')).toContainText(
    '1 layer hidden: 1 measurement not counted',
  );
  await shot(page, '02-export-note-light');
  await page.keyboard.press('Escape');
  await expect(exp).toBeHidden();

  // Show them: the layer is shown again and everything counts.
  await note.getByRole('button', { name: 'Show them' }).click();
  await expect(note).toHaveCount(0);
  await expect(mpane(page).getByTestId('measure-row')).toHaveCount(2);
  await expect(group).toContainText('Total 3.50 m');
  await expect.poll(() => valueOf(page, id, sid)).toContain('Length\t2\t3.50 m');
  await openLayers(page);
  await expect(eye(page, 'Hide', 'Demolition')).toBeVisible();
});

test('Comments pane dims a hidden layer and filters by layer; CRS Only visible layers', async ({
  page,
}) => {
  await darkTheme(page);
  const id = await open(page);
  const keep = (await cap(page, 'annotate', 'createSquare', id, 0, 60, 60)) as string;
  const site = (await cap(page, 'annotate', 'createSquare', id, 0, 260, 60)) as string;
  await cap(page, 'annotate', 'update', id, 0, keep, { contents: 'Check the wall' });
  await cap(page, 'annotate', 'update', id, 0, site, { contents: 'Move the crane' });
  await expect.poll(() => layerOf(page, id, keep)).toBe('Markups');
  await newLayerWith(page, id, 'Site', [site]);
  await eye(page, 'Hide', 'Site').click();

  // Every comment listed; the hidden layer's dimmed and said so.
  await openComments(page);
  const card = (text: string) => cpane(page).locator('[data-comment]').filter({ hasText: text });
  await expect(card('Check the wall')).not.toHaveAttribute('data-hidden-layer');
  await expect(card('Move the crane')).toHaveAttribute('data-hidden-layer', 'true');
  await expect(card('Move the crane')).toContainText('On a hidden layer');
  expect(await axe(page)).toEqual([]);
  await shot(page, '03-comments-dimmed-dark');

  // Options › Show › Layer › Site.
  await cpane(page).getByRole('button', { name: 'Options' }).click();
  await page.getByRole('menuitem', { name: 'Show', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Layer' }).click();
  await shot(page, '04-layer-filter-menu-dark');
  await page.getByRole('menuitemcheckbox', { name: 'Site' }).click();
  await page.keyboard.press('Escape');
  await expect(cpane(page).locator('[data-comment]')).toHaveCount(1);
  await expect(card('Move the crane')).toBeVisible();
  const chip = cpane(page).getByRole('button', { name: 'Remove filter Layer: Site' });
  await expect(chip).toBeVisible();
  await shot(page, '05-layer-filter-chip-dark');
  await chip.click();
  await expect(cpane(page).locator('[data-comment]')).toHaveCount(2);

  // Export CRS: Only visible layers, off by default; with every layer hidden, nothing to export.
  await openLayers(page);
  await eye(page, 'Hide', 'Markups').click();
  await page.getByRole('tab', { name: 'Comment', exact: true }).click();
  await page
    .getByRole('button', { name: /^Export CRS/ })
    .first()
    .click();
  const crs = page.getByRole('dialog', { name: 'Export Comment Review Sheet' });
  const visible = crs.getByLabel('Only visible layers');
  await expect(visible).not.toBeChecked();
  await visible.check();
  await shot(page, '06-crs-visible-layers-dark');
  await crs.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(crs.getByRole('alert')).toHaveText('There are no comments to export.');
});
