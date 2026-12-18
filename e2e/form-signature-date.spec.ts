import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { simplePdf } from './fixtures/generate.ts';
import { cap, darkTheme, drop } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';

// M16-10 (D-96, ADR-039 Amendment 1, rules 4, 7, 9, 12): the Form tab's
// Signature and Date tools. A Signature field is signed from Sign Document
// (the picture goes in the field's own appearance, route b), cleared from its
// menu, and never reads as a digital signature. A Date field takes a typed
// date checked against its format, or one picked in Triya's own keyboard
// calendar, and stores it as text in that format. Ctrl+S is narrow; the only
// scripts written are the date field's fixed pair; everything reopens.

const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');

const toolbar = (page: Page) => page.getByRole('toolbar', { name: 'Form commands' });
const props = (page: Page) => page.getByTestId('field-properties');
const signature = (page: Page) => page.locator('.form-layer [data-own-kind="signature"]');
/** The "This document has N digital signatures" bar. */
const banner = (page: Page) => page.getByRole('region', { name: 'Digital signatures' });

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
  kind: string;
  hasPicture: boolean;
  signed: boolean;
}
interface DateFact {
  name: string;
  pattern: string;
  format: string | null;
  readable: boolean;
}

const ownFields = async (page: Page, id: string) =>
  (await cap(page, 'annotate', 'ownFields', id)) as Own[];
const dateFields = async (page: Page, id: string) =>
  (await cap(page, 'annotate', 'dateFields', id)) as DateFact[];

/** The JavaScript strings in a saved revision. */
const scripts = (tail: string) =>
  [...tail.matchAll(/\/JS\s*\(((?:\\.|[^\\)])*)\)/g)].map((m) =>
    (m[1] ?? '').replace(/\\(.)/g, '$1'),
  );

/** Leaves the design tools for filling (the Hand tool). */
async function fill(page: Page) {
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await toolbar(page).getByRole('button', { name: 'Hand', exact: true }).click();
}

test('Signature and Date fields: sign, clear, type and pick dates, Ctrl+S narrow, reopen @smoke', async ({
  page,
}) => {
  await page.goto('/');
  const source = simplePdf(1);
  const id = await open(page, source, 'permit.pdf');
  await page.getByRole('tab', { name: 'Form', exact: true }).click();
  const bar = toolbar(page);

  // A Signature field drawn, a Date field clicked in (its default size).
  await bar.getByRole('button', { name: 'Signature', exact: true }).click();
  await drag(page, [60, 200], [240, 248]);
  await expect(props(page).getByLabel('Type')).toHaveValue('Signature field');
  await expect(props(page).getByLabel('Name', { exact: true })).toHaveValue('Signature1');
  await bar.getByRole('button', { name: 'Date', exact: true }).click();
  const at = await screenPoint(page, 320, 210);
  await page.mouse.click(at.x, at.y);
  await expect(props(page).getByLabel('Type')).toHaveValue('Date field');
  await expect(props(page).getByLabel('Name', { exact: true })).toHaveValue('Date1');
  await expect(props(page).getByLabel('Date format')).toHaveValue('iso');
  await props(page).getByLabel('Date format').selectOption('dmy');
  await expect
    .poll(async () => (await dateFields(page, id)).map((d) => [d.name, d.format]))
    .toEqual([['Date1', 'dmy']]);

  // Filling: the empty signature field opens Sign Document for it.
  await fill(page);
  const sig = signature(page);
  await expect(sig).toHaveAttribute('aria-description', 'Click to sign');
  await sig.click();
  const dialog = page.getByRole('dialog', { name: 'Sign Field' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('note')).toContainText('not a certificate-based digital signature');
  await dialog.getByRole('radio', { name: 'Type' }).check();
  await dialog.getByLabel('Name', { exact: true }).fill('Alex Morgan');
  await dialog.getByRole('button', { name: 'Sign Field', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(sig).toHaveAttribute('data-picture', 'true');
  // A picture is not a digital signature: nothing reads as signed.
  expect((await ownFields(page, id)).find((f) => f.name === 'Signature1')).toMatchObject({
    hasPicture: true,
    signed: false,
  });
  await expect(banner(page)).toHaveCount(0);

  // Clear Signature on its menu, then signed again from the keyboard (saved signature).
  await sig.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Clear Signature' }).click();
  await expect(sig).toHaveAttribute('data-picture', 'false');
  await sig.focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('radio', { name: /^Saved \(/ })).toBeChecked();
  await dialog.getByRole('button', { name: 'Sign Field', exact: true }).click();
  await expect(sig).toHaveAttribute('data-picture', 'true');

  // The date: an unreadable one is refused; a short one is written in the format.
  const date = page.locator('.form-layer [data-field="Date1"]');
  await date.fill('31/02/2026');
  await date.press('Enter');
  await expect(page.getByTestId('snapshot-toast')).toHaveText(
    'That is not a date in the format dd/mm/yyyy.',
  );
  await expect(date).toHaveAttribute('aria-invalid', 'true');
  await date.fill('7/3/26');
  await date.press('Enter');
  await expect(date).toHaveValue('07/03/2026');
  // Alt+Down opens the calendar on that day; arrows and Page Down move, Enter picks.
  await date.press('Alt+ArrowDown');
  const calendar = page.getByRole('dialog', { name: 'Calendar for Date1' });
  await expect(calendar).toBeVisible();
  await expect(calendar.locator('[role="gridcell"]:focus')).toHaveAttribute(
    'data-date',
    '2026-3-7',
  );
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('PageDown');
  await expect(calendar.locator('[role="gridcell"]:focus')).toHaveAttribute(
    'data-date',
    '2026-4-8',
  );
  await page.keyboard.press('Enter');
  await expect(calendar).toBeHidden();
  await expect(date).toBeFocused();
  await expect(date).toHaveValue('08/04/2026');
  await date.press('Tab');
  expect(await cap(page, 'annotate', 'errors', '')).toEqual([]);

  // Ctrl+S: narrow and verified; the date pair is the only script.
  const saved = (await cap(page, 'save', 'verifiedSave', id)) as {
    mode: string;
    fellBack: boolean;
    tail: string;
  };
  expect(saved).toMatchObject({ mode: 'narrow', fellBack: false });
  const tail = Buffer.from(saved.tail, 'base64').toString('latin1');
  expect(scripts(tail).sort()).toEqual([
    'AFDate_FormatEx("dd/mm/yyyy");',
    'AFDate_KeystrokeEx("dd/mm/yyyy");',
  ]);

  // Reopened: the signature picture and the date are there; the format too.
  const file = Buffer.concat([Buffer.from(source), Buffer.from(saved.tail, 'base64')]);
  const again = await open(page, new Uint8Array(file), 'permit-saved.pdf');
  await expect(signature(page)).toHaveAttribute('data-picture', 'true');
  await expect(page.locator('.form-layer [data-field="Date1"]')).toHaveValue('08/04/2026');
  expect((await dateFields(page, again)).map((d) => d.format)).toEqual(['dmy']);
  await expect(banner(page)).toHaveCount(0);
});

test('Date field from the keyboard: placed with Enter, duplicated with its format, a signature field copied empty', async ({
  page,
}) => {
  await page.goto('/');
  const id = await open(page, simplePdf(1), 'keys.pdf');
  await page.getByRole('tab', { name: 'Form', exact: true }).click();
  await toolbar(page).getByRole('button', { name: 'Date', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.getByTestId('document-view').focus();
  await page.keyboard.press('Enter');
  await expect(props(page).getByLabel('Name', { exact: true })).toHaveValue('Date1');
  await props(page).getByLabel('Date format').selectOption('dmony');
  await expect
    .poll(async () => (await dateFields(page, id)).map((d) => d.format))
    .toEqual(['dmony']);
  // Duplicate (Ctrl+D): a Date field again, in the same format.
  await page.getByTestId('document-view').focus();
  await page.keyboard.press('Control+d');
  await expect
    .poll(async () => (await dateFields(page, id)).map((d) => [d.name, d.format]))
    .toEqual([
      ['Date1', 'dmony'],
      ['Date2', 'dmony'],
    ]);
  // A signed Signature field's copy is empty.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await toolbar(page).getByRole('button', { name: 'Signature', exact: true }).click();
  await drag(page, [60, 300], [240, 348]);
  await fill(page);
  await signature(page).click();
  const dialog = page.getByRole('dialog', { name: 'Sign Field' });
  await dialog.getByRole('radio', { name: 'Type' }).check();
  await dialog.getByLabel('Name', { exact: true }).fill('Sam Lee');
  await dialog.getByRole('button', { name: 'Sign Field', exact: true }).click();
  await expect(signature(page)).toHaveAttribute('data-picture', 'true');
  await page.getByRole('tab', { name: 'Form', exact: true }).click();
  await toolbar(page).getByRole('button', { name: 'Select Fields', exact: true }).click();
  const p = await screenPoint(page, 150, 324);
  await page.mouse.click(p.x, p.y);
  await expect(props(page).getByLabel('Name', { exact: true })).toHaveValue('Signature1');
  await page.getByTestId('document-view').focus();
  await page.keyboard.press('Control+d');
  await expect
    .poll(async () => (await ownFields(page, id)).map((f) => [f.name, f.hasPicture]))
    .toEqual([
      ['Signature1', true],
      ['Signature2', false],
    ]);
});

test('Signature and Date fields pass axe in light and dark, the calendar open @a11y', async ({
  page,
}) => {
  for (const dark of [false, true]) {
    if (dark) await darkTheme(page);
    await page.goto('/');
    await open(page, simplePdf(1), 'a11y.pdf');
    await page.getByRole('tab', { name: 'Form', exact: true }).click();
    await toolbar(page).getByRole('button', { name: 'Signature', exact: true }).click();
    await drag(page, [60, 100], [240, 148]);
    await toolbar(page).getByRole('button', { name: 'Date', exact: true }).click();
    await drag(page, [300, 100], [420, 124]);
    await expect(props(page).getByLabel('Date format')).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([]);
    await fill(page);
    await expect(signature(page)).toBeVisible();
    await page.locator('.form-layer [data-field="Date1"]').press('Alt+ArrowDown');
    const calendar = page.getByRole('dialog', { name: 'Calendar for Date1' });
    await expect(calendar).toBeVisible();
    expect(
      (await new AxeBuilder({ page }).include('.form-calendar').analyze()).violations.map(
        (v) => v.id,
      ),
    ).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(calendar).toBeHidden();
    await signature(page).click();
    await expect(page.getByRole('dialog', { name: 'Sign Field' })).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([]);
    await page.keyboard.press('Escape');
  }
});

const pack = (file: string) =>
  readFileSync(join(import.meta.dirname, '../Synthetic PDF Corpus/forms/interop', file));

test('Fields made elsewhere (spike S37 pack): date formats read, empty signature fields are not signatures, a certificate signature stays', async ({
  page,
}) => {
  await page.goto('/');
  // Dates in the four formats, each read and checked against its own.
  const dates = await open(page, pack('S37_3_date_fields.pdf'), 'S37_3_date_fields.pdf');
  await expect
    .poll(async () =>
      (await dateFields(page, dates)).filter((d) => d.readable).map((d) => d.format),
    )
    .toEqual(expect.arrayContaining(['iso', 'dmy', 'mdy', 'dmony']));
  const dmony = (await dateFields(page, dates)).find((d) => d.format === 'dmony');
  const field = page.locator(`.form-layer [data-field="${dmony?.name ?? ''}"]`);
  await field.fill('5 sept 26');
  await field.press('Enter');
  await expect(field).toHaveValue('05 Sep 2026');

  // Three empty signature fields: no digital signatures, each opens Sign Document.
  const empty = await open(page, pack('S37_4_signature_fields.pdf'), 'S37_4_signature_fields.pdf');
  await expect(page.locator('[data-page="0"] .form-layer [data-own-kind="signature"]')).toHaveCount(
    3,
  );
  await expect(banner(page)).toHaveCount(0);
  expect((await ownFields(page, empty)).filter((f) => f.kind === 'signature').length).toBe(3);

  // Signed with a certificate elsewhere: counted, drawn, never clickable or cleared.
  const signed = await open(page, pack('S37_5_signed_elsewhere.pdf'), 'S37_5_signed_elsewhere.pdf');
  await expect(banner(page)).toBeVisible();
  await expect.poll(async () => (await ownFields(page, signed)).some((f) => f.signed)).toBe(true);
  const certified = (await ownFields(page, signed)).filter((f) => f.signed).length;
  await expect(page.locator('.form-layer .form-own-static')).toHaveCount(certified);
});
