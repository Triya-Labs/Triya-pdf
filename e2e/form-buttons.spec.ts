import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { simplePdf } from './fixtures/generate.ts';
import { cap, darkTheme, drop } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';

// M16-09 (D-96, ADR-039 Amendment 1, rules 4, 6, 7, 12): the Form tab's Button
// and Image tools. Buttons are drawn, labelled and given an On click action
// (Go to a page, Reset the form, Open a web link, Print), then clicked outside
// the design tools: Go to a page is undone by Previous View, Reset and web
// links ask first, Print opens the Print dialog. An Image field takes a PNG or
// JPG from the picker and Clear Image empties it. Ctrl+S is narrow; the only
// script written is the image field's fixed marker; everything reopens.

const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');
const IMAGES = join(import.meta.dirname, 'fixtures/self-made/images');
const PUSHBUTTON = 1;

interface W {
  id: string;
  name: string;
  type: number;
  value: string;
}

const widgets = async (page: Page, id: string) =>
  ((await cap(page, 'save', 'widgets', id, 0)) as W[] | null) ?? [];
const toolbar = (page: Page) => page.getByRole('toolbar', { name: 'Form commands' });
const props = (page: Page) => page.getByTestId('field-properties');
const pageNumber = (page: Page) =>
  page
    .getByRole('contentinfo', { name: 'Status bar' })
    .getByRole('textbox', { name: 'Page number' });
const own = (page: Page, name: string) =>
  page.locator('.form-layer').getByRole('button', { name, exact: true });

async function open(page: Page, bytes: Uint8Array, name: string): Promise<string> {
  await drop(page, [{ name, b64: b64(bytes) }]);
  await expect(page.locator('[data-page="0"] img.page-preview').first()).toBeVisible();
  const id = (await cap(page, 'view', 'activeDocId')) as string;
  await expect.poll(() => cap(page, 'annotate', 'list', id)).not.toBeNull();
  return id;
}

/** The on-screen position of a point on page 1 (top-left origin), once the layout settles. */
async function screenPoint(page: Page, x: number, y: number) {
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
      { intervals: [150] },
    )
    .toBe(true);
  const box = await content.boundingBox();
  if (!box) throw new Error('page not laid out');
  const k = box.width / 595;
  return { x: box.x + x * k, y: box.y + y * k };
}

async function drag(page: Page, from: [number, number], to: [number, number]) {
  const a = await screenPoint(page, ...from);
  const b = await screenPoint(page, ...to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2);
  await page.mouse.move(b.x, b.y);
  await page.mouse.up();
}

interface Own {
  name: string;
  label: string;
  action: { kind: string };
}

/** The Button and Image fields as the Work worker reads them now. */
const ownFields = async (page: Page, id: string) =>
  (await cap(page, 'annotate', 'ownFields', id)) as Own[];

/** Waits until field `name` has an On click of `kind` (the change has landed). */
async function landed(page: Page, id: string, name: string, kind: string) {
  await expect
    .poll(async () => (await ownFields(page, id)).find((f) => f.name === name)?.action.kind)
    .toBe(kind);
}

/** Draws a button and gives it a label and an On click action. */
async function button(
  page: Page,
  id: string,
  name: string,
  at: [number, number],
  label: string,
  action: [string, string],
  detail?: [string, string],
) {
  // The tool stays on after a field is drawn (a second click would turn it off).
  const tool = toolbar(page).getByRole('button', { name: 'Button', exact: true });
  if ((await tool.getAttribute('aria-pressed')) !== 'true') await tool.click();
  await drag(page, at, [at[0] + 120, at[1] + 26]);
  await expect(props(page).getByLabel('Name', { exact: true })).toHaveValue(name);
  await expect(props(page).getByLabel('Type')).toHaveValue('Button');
  await props(page).getByLabel('Label', { exact: true }).fill(label);
  await props(page).getByLabel('Label', { exact: true }).press('Tab');
  await props(page).getByLabel('On click').selectOption({ label: action[0] });
  if (detail) {
    await props(page).getByLabel(detail[0]).fill(detail[1]);
    await props(page).getByLabel(detail[0]).press('Enter');
  }
  await landed(page, id, name, action[1]);
  expect((await ownFields(page, id)).find((f) => f.name === name)?.label).toBe(label);
}

/** Each showOpenFilePicker call returns the next picture. */
async function stubPicker(page: Page, files: string[]) {
  const picks = files.map((f) => ({
    name: f,
    type: f.endsWith('.png') ? 'image/png' : 'image/jpeg',
    b64: readFileSync(join(IMAGES, f)).toString('base64'),
  }));
  await page.evaluate((queue) => {
    const w = window as unknown as { showOpenFilePicker: () => Promise<unknown[]> };
    w.showOpenFilePicker = () => {
      const f = queue.shift();
      if (!f) return Promise.resolve([]);
      const bytes = Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0));
      const file = new File([bytes], f.name, { type: f.type });
      return Promise.resolve([
        { kind: 'file', name: f.name, getFile: () => Promise.resolve(file) },
      ]);
    };
  }, picks);
}

/** The JavaScript strings in a saved revision. */
const scripts = (tail: string) =>
  [...tail.matchAll(/\/JS\s*\(((?:\\.|[^\\)])*)\)/g)].map((m) =>
    (m[1] ?? '').replace(/\\(.)/g, '$1'),
  );

test('Button and Image fields: make them, run each action, put a picture in, Ctrl+S narrow, reopen @smoke', async ({
  page,
}) => {
  await page.goto('/');
  const source = simplePdf(2);
  const id = await open(page, source, 'site-form.pdf');
  await page.getByRole('tab', { name: 'Form', exact: true }).click();
  const bar = toolbar(page);

  // A text field to reset, then four buttons, one per action.
  await bar.getByRole('button', { name: 'Text Field', exact: true }).click();
  await drag(page, [60, 60], [260, 84]);
  await expect.poll(async () => (await widgets(page, id)).length).toBe(1);
  await button(
    page,
    id,
    'Button1',
    [60, 120],
    'Next sheet',
    ['Go to a page', 'goto'],
    ['Page or sheet number', '2'],
  );
  await button(page, id, 'Button2', [60, 160], 'Start again', ['Reset the form', 'reset']);
  await button(
    page,
    id,
    'Button3',
    [60, 200],
    'Supplier site',
    ['Open a web link', 'uri'],
    ['Web address', 'https://example.com/specs'],
  );
  await button(page, id, 'Button4', [60, 240], 'Print form', ['Print', 'print']);
  await expect
    .poll(async () =>
      (await widgets(page, id)).filter((w) => w.type === PUSHBUTTON).map((w) => w.name),
    )
    .toEqual(['Button1', 'Button2', 'Button3', 'Button4']);

  // The Image tool: a click makes a box of the default size.
  await bar.getByRole('button', { name: 'Image', exact: true }).click();
  const at = await screenPoint(page, 340, 120);
  await page.mouse.click(at.x, at.y);
  await expect(props(page).getByLabel('Type')).toHaveValue('Image field');
  await expect(props(page).getByLabel('Name', { exact: true })).toHaveValue('Image1');
  // Design boxes show each button's face, not its name.
  await expect(page.locator('.form-design').getByText('Start again')).toHaveCount(0);

  // Out of the design tools: the buttons are drawn, named by their label, and run.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await bar.getByRole('button', { name: 'Hand', exact: true }).click();
  await expect(own(page, 'Next sheet')).toBeVisible();
  await expect(page.locator('[data-own-kind="image"]')).toHaveAttribute(
    'aria-description',
    'Click to choose a picture',
  );

  // Go to a page; Previous View comes back.
  await own(page, 'Next sheet').click();
  await expect(pageNumber(page)).toHaveValue('2');
  await page.getByTestId('document-view').focus();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(pageNumber(page)).toHaveValue('1');

  // Reset the form asks first.
  const text = page.locator('[data-field="Text1"]');
  await text.fill('Pump P-101');
  await text.press('Enter');
  await own(page, 'Start again').click();
  const reset = page.getByRole('dialog', { name: 'Reset Form' });
  await expect(reset).toBeVisible();
  await reset.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(text).toHaveValue('');

  // A web link asks first and opens nothing on Cancel.
  await page.evaluate(() => {
    const w = window as unknown as { opened: unknown[]; open: (...a: unknown[]) => null };
    w.opened = [];
    w.open = (...a: unknown[]) => {
      w.opened.push(a);
      return null;
    };
  });
  await own(page, 'Supplier site').click();
  const link = page.getByRole('dialog', { name: 'Open this link in your browser?' });
  await expect(link.getByTestId('link-url')).toHaveText('https://example.com/specs');
  await link.getByRole('button', { name: 'Cancel' }).click();
  expect(await page.evaluate(() => (window as unknown as { opened: unknown[] }).opened)).toEqual(
    [],
  );

  // Print opens the Print dialog.
  await own(page, 'Print form').click();
  const print = page.getByRole('dialog', { name: 'Print' });
  await expect(print).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(print).toBeHidden();

  // The image field: a JPG, Clear Image on its menu, then a PNG.
  await stubPicker(page, ['site-photo-1.jpg', 'logo-alpha.png']);
  const image = page.locator('[data-own-kind="image"]');
  await image.click();
  await expect(image).toHaveAttribute('data-picture', 'true');
  await image.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Clear Image' }).click();
  await expect(image).toHaveAttribute('data-picture', 'false');
  await image.focus();
  await page.keyboard.press('Enter');
  await expect(image).toHaveAttribute('data-picture', 'true');
  expect(await cap(page, 'annotate', 'errors', '')).toEqual([]);

  // Ctrl+S: narrow and verified; the image field's marker is the only script.
  const saved = (await cap(page, 'save', 'verifiedSave', id)) as {
    mode: string;
    fellBack: boolean;
    tail: string;
  };
  expect(saved).toMatchObject({ mode: 'narrow', fellBack: false });
  const tail = Buffer.from(saved.tail, 'base64').toString('latin1');
  expect(scripts(tail)).toEqual(['event.target.buttonImportIcon();']);

  // Reopened: the same buttons and picture; the action is in Field Properties.
  const file = Buffer.concat([Buffer.from(source), Buffer.from(saved.tail, 'base64')]);
  await open(page, new Uint8Array(file), 'site-form-saved.pdf');
  await expect(own(page, 'Supplier site')).toBeVisible();
  await expect(page.locator('[data-own-kind="image"]')).toHaveAttribute('data-picture', 'true');
  await page.getByRole('tab', { name: 'Form', exact: true }).click();
  await bar.getByRole('button', { name: 'Select Fields', exact: true }).click();
  const p = await screenPoint(page, 120, 133);
  await page.mouse.click(p.x, p.y);
  await expect(props(page).getByLabel('On click')).toHaveValue('goto');
  await expect(props(page).getByLabel('Page or sheet number')).toHaveValue('2');
});

test('Button from the keyboard: placed with Enter, deleted and undone, duplicated, run with Enter', async ({
  page,
}) => {
  await page.goto('/');
  const id = await open(page, simplePdf(2), 'keys.pdf');
  await page.getByRole('tab', { name: 'Form', exact: true }).click();
  const bar = toolbar(page);
  await bar.getByRole('button', { name: 'Button', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.getByTestId('document-view').focus();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await widgets(page, id)).map((w) => w.name)).toEqual(['Button1']);
  await props(page).getByLabel('On click').selectOption({ label: 'Go to a page' });
  await props(page).getByLabel('Page or sheet number').fill('2');
  await props(page).getByLabel('Page or sheet number').press('Enter');
  await landed(page, id, 'Button1', 'goto');
  // Delete, then undo brings it back with its action.
  await page.getByTestId('document-view').focus();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await widgets(page, id)).length).toBe(0);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await widgets(page, id)).map((w) => w.name)).toEqual(['Button1']);
  await landed(page, id, 'Button1', 'goto');
  // Duplicate (Ctrl+D): a new field with the same label and action, selected.
  await page.getByTestId('document-view').focus();
  await page.keyboard.press('Control+d');
  await landed(page, id, 'Button2', 'goto');
  await expect(props(page).getByLabel('Name', { exact: true })).toHaveValue('Button2');
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await widgets(page, id)).map((w) => w.name)).toEqual(['Button1']);
  // Filling: Tab reaches the button and Enter runs it.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await bar.getByRole('button', { name: 'Hand', exact: true }).click();
  const b = own(page, 'Button');
  await expect(b).toBeVisible();
  await b.focus();
  await page.keyboard.press('Enter');
  await expect(pageNumber(page)).toHaveValue('2');
});

test('Button and Image fields pass axe in light and dark @a11y', async ({ page }) => {
  for (const dark of [false, true]) {
    if (dark) await darkTheme(page);
    await page.goto('/');
    await open(page, simplePdf(1), 'a11y.pdf');
    await page.getByRole('tab', { name: 'Form', exact: true }).click();
    await toolbar(page).getByRole('button', { name: 'Image', exact: true }).click();
    await drag(page, [300, 100], [440, 200]);
    await toolbar(page).getByRole('button', { name: 'Button', exact: true }).click();
    await drag(page, [60, 100], [180, 126]);
    await props(page).getByLabel('On click').selectOption({ label: 'Open a web link' });
    await expect(props(page).getByLabel('Web address')).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([]);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await toolbar(page).getByRole('button', { name: 'Hand', exact: true }).click();
    await expect(own(page, 'Button')).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([]);
  }
});

const pack = (file: string) =>
  readFileSync(join(import.meta.dirname, '../Synthetic PDF Corpus/forms/interop', file));

/** Pictures of the fields' own appearances, drawn on the page (S37: invisible in 1.2.0). */
const drawn = (page: Page, selector: string) =>
  page
    .locator(`${selector} img.form-own-look`)
    .evaluateAll((imgs) => imgs.filter((i) => (i as HTMLImageElement).naturalWidth > 0).length);

test('Fields made elsewhere (spike S37 pack): buttons, pictures and signature fields are drawn; a button runs its action; one is moved', async ({
  page,
}) => {
  await page.goto('/');
  const id = await open(page, pack('S37_1_buttons.pdf'), 'S37_1_buttons.pdf');
  // Eight shown buttons on page 1 (the hidden one is not), each with its own look.
  const buttons = page.locator('[data-page="0"] .form-layer [data-own-kind="button"]');
  await expect(buttons).toHaveCount(8);
  await expect.poll(() => drawn(page, '[data-page="0"] .form-layer')).toBe(8);
  // Its Go to a page action, then the page-2 button's back again.
  await page.locator('[data-page="0"] [data-field="GoToPage2"]').click();
  await expect(pageNumber(page)).toHaveValue('2');
  await page.locator('[data-page="1"] [data-field="BackToPage1"]').click();
  await expect(pageNumber(page)).toHaveValue('1');

  // Select Fields moves a button: the Render worker writes the new box.
  await page.getByRole('tab', { name: 'Form', exact: true }).click();
  await toolbar(page).getByRole('button', { name: 'Select Fields', exact: true }).click();
  const before = (await widgets(page, id)).find((w) => w.name === 'PrintForm') as W & {
    rect: { origin: { x: number; y: number } };
  };
  const from: [number, number] = [before.rect.origin.x + 10, before.rect.origin.y + 8];
  await page.mouse.click(...(Object.values(await screenPoint(page, ...from)) as [number, number]));
  await expect.poll(() => cap(page, 'annotate', 'selected', id)).toEqual([before.id]);
  await drag(page, from, [from[0] + 60, from[1] + 40]);
  await expect
    .poll(async () => {
      const w = (await widgets(page, id)).find((x) => x.name === 'PrintForm') as typeof before;
      return Math.round(w.rect.origin.x - before.rect.origin.x);
    })
    .toBe(60);
  expect(await cap(page, 'annotate', 'errors', '')).toEqual([]);

  // Image fields: two with a picture, one empty; signature fields drawn (signed from M16-10).
  await toolbar(page).getByRole('button', { name: 'Hand', exact: true }).click();
  await open(page, pack('S37_2_image_fields.pdf'), 'S37_2_image_fields.pdf');
  const images = page.locator('[data-page="0"] .form-layer [data-own-kind="image"]');
  await expect(images).toHaveCount(3);
  await expect(images.and(page.locator('[data-picture="true"]'))).toHaveCount(2);
  await open(page, pack('S37_4_signature_fields.pdf'), 'S37_4_signature_fields.pdf');
  const signatures = '[data-page="0"] .form-layer [data-own-kind="signature"]';
  await expect(page.locator(signatures)).toHaveCount(3);
  await expect.poll(() => drawn(page, signatures)).toBeGreaterThan(0);
});
