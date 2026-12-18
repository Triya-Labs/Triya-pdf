import AxeBuilder from '@axe-core/playwright';
import { mkdirSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { simplePdf } from './fixtures/generate.ts';
import { cap, darkTheme, drop } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';

// M16-05 (D-94, ADR-039, owner Q2, Q3, Q26): the comment menu. Locked,
// Printable and Marked show a tick (a dash when the selection disagrees), the
// icon unchanged. Fit Box by Text Content sizes text boxes, callouts and
// typewriters to their text as wrapped now (top-left fixed, a callout's tip and
// knee kept), one undo step. Duplicate (below Copy, Ctrl+D) copies the
// selection 10 pt right and down, selected, one undo step: comments, a stamp,
// a Count (the next number), form fields (the next name; a radio button joins
// its group) and links. Arrange moves markups in the page's /Annots order.
// Each by mouse and keyboard, saved with Ctrl+S and reopened.
/* eslint-disable @typescript-eslint/no-non-null-assertion -- objects known to exist */

interface Rect {
  origin: { x: number; y: number };
  size: { width: number; height: number };
}
interface Obj {
  id: string;
  type: number;
  rect: Rect;
  contents?: string;
  intent?: string;
  flags?: string[];
  calloutLine?: { x: number; y: number }[];
  rectangleDifferences?: { left: number; top: number; right: number; bottom: number };
  measure?: { tool: string; group?: string; n?: number };
  target?: { action?: { uri?: string } };
}
interface W {
  id: string;
  name: string;
  type: number;
  exportValue?: string;
}

const FREETEXT = 3;
const SQUARE = 5;
const STAMP = 13;
const LINK = 2;
const RADIO = 3;
const TEXT = 6;
const SHOTS = '/mnt/project-files/M16-05';

const objects = async (page: Page, id: string) =>
  ((await cap(page, 'annotate', 'objects', id)) as Obj[] | null) ?? [];
const byId = async (page: Page, id: string, annot: string) =>
  (await objects(page, id)).find((o) => o.id === annot)!;
const widgets = async (page: Page, id: string) =>
  ((await cap(page, 'save', 'widgets', id, 0)) as W[] | null) ?? [];
const view = (page: Page) => page.getByTestId('document-view');
const menu = (page: Page) => page.getByRole('menu', { name: 'Comment' });
/** An open menu is modal (the rest of the app is hidden from assistive technology): checked alone. */
const axe = async (page: Page) =>
  (await new AxeBuilder({ page }).include('[role="menu"]').analyze()).violations.map((v) => v.id);

// Screenshots for people to look at (owner's rule): at device scale 2.
test.use({ deviceScaleFactor: 2 });

async function shot(page: Page, name: string) {
  await page.waitForTimeout(300);
  try {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
  } catch {
    await page.screenshot({ path: `test-results/m16-05/${name}.png` });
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
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await cap(page, 'annotate', 'setProfile', 'Ana de Vries');
  const bytes = simplePdf(1);
  const id = await reopen(page, bytes, 'comment-menu.pdf');
  return { id, bytes };
}

/** Every annotation committed (the plugin's commit is async). */
async function settled(page: Page, id: string) {
  await expect
    .poll(async () => {
      const list = (await cap(page, 'annotate', 'list', id)) as { commit: string }[] | null;
      return list?.every((a) => a.commit === 'synced') ?? false;
    })
    .toBe(true);
}

/** Ctrl+S (narrow, verified) and the saved file reopened in a new tab. */
async function saveAndReopen(page: Page, id: string, bytes: Uint8Array, name: string) {
  await settled(page, id);
  const s = (await cap(page, 'save', 'verifiedSave', id)) as {
    mode: string;
    fellBack: boolean;
    tail: string;
  };
  expect(s).toMatchObject({ mode: 'narrow', fellBack: false });
  const file = Buffer.concat([Buffer.from(bytes), Buffer.from(s.tail, 'base64')]);
  return { back: await reopen(page, new Uint8Array(file), name), tail: s.tail };
}

/** A page point (top-left origin) on screen, once the layout has settled. */
async function at(page: Page, x: number, y: number) {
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
      { intervals: [300] },
    )
    .toBe(true);
  const r = await content.boundingBox();
  if (!r) throw new Error('page not laid out');
  const k = r.width / 595;
  return { x: r.x + x * k, y: r.y + y * k };
}

async function rightClick(page: Page, x: number, y: number) {
  const p = await at(page, x, y);
  await page.mouse.click(p.x, p.y, { button: 'right' });
  await expect(menu(page)).toBeVisible();
}

/** The comment menu from the keyboard (Shift+F10), then down to `item` and Enter. */
async function byKeys(page: Page, item: string, sub?: string) {
  await view(page).focus();
  await page.keyboard.press('Shift+F10');
  await expect(menu(page)).toBeVisible();
  await pressUntil(page, menu(page), item);
  if (!sub) {
    await page.keyboard.press('Enter');
    return;
  }
  await page.keyboard.press('ArrowRight');
  const inner = page.getByRole('menu').last();
  await pressUntil(page, inner, sub);
  await page.keyboard.press('Enter');
}

async function pressUntil(page: Page, within: Locator, name: string) {
  const target = within.locator('[role^="menuitem"]').filter({ hasText: name }).first();
  for (let i = 0; i < 30; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press('ArrowDown');
  }
  await expect(target).toBeFocused();
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.6;

test('ticks: Locked, Printable and Marked show a tick, a dash for a mixed selection; axe light and dark', async ({
  page,
}) => {
  const { id } = await open(page);
  const a = (await cap(page, 'annotate', 'createSquare', id, 0, 60, 60)) as string;
  const b = (await cap(page, 'annotate', 'createSquare', id, 0, 200, 60)) as string;
  await settled(page, id);
  await cap(page, 'annotate', 'update', id, 0, a, { flags: ['print', 'locked'] });
  await cap(page, 'annotate', 'selectMany', id, [a, b]);
  await rightClick(page, 210, 60);
  const locked = menu(page).getByRole('menuitemcheckbox', { name: 'Locked' });
  const printable = menu(page).getByRole('menuitemcheckbox', { name: 'Printable' });
  // One locked, one not: a dash; both printable: a tick.
  await expect(locked).toHaveAttribute('aria-checked', 'mixed');
  await expect(printable).toHaveAttribute('aria-checked', 'true');
  await expect(locked.locator('.ui-menu-check svg')).toHaveCount(1);
  await expect(menu(page).getByRole('menuitemcheckbox', { name: 'Marked' })).toHaveAttribute(
    'aria-checked',
    'false',
  );
  await shot(page, '01-ticks-light');
  expect(await axe(page)).toEqual([]);
  // A mixed selection turns the flag on for all.
  await locked.click();
  await expect
    .poll(async () => (await objects(page, id)).filter((o) => o.flags?.includes('locked')).length)
    .toBe(2);
  await rightClick(page, 210, 60);
  await expect(locked).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');

  // Dark.
  await darkTheme(page);
  await page.reload();
  const again = await reopen(page, simplePdf(1), 'dark.pdf');
  const c = (await cap(page, 'annotate', 'createSquare', again, 0, 60, 60)) as string;
  await settled(page, again);
  await cap(page, 'annotate', 'select', again, 0, c);
  await rightClick(page, 70, 60);
  await expect(menu(page).getByRole('menuitemcheckbox', { name: 'Printable' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await shot(page, '02-ticks-dark');
  expect(await axe(page)).toEqual([]);
});

test('Fit Box by Text Content: a text box, a callout and a typewriter fit their text in one undo step, by mouse and keyboard; saved and reopened @smoke', async ({
  page,
  guard,
}) => {
  test.setTimeout(150_000);
  const { id, bytes } = await open(page);
  const text = (await cap(page, 'annotate', 'create', id, 0, {
    type: FREETEXT,
    rect: { origin: { x: 60, y: 60 }, size: { width: 300, height: 120 } },
    contents: 'Check the weld at grid B',
    fontFamily: 4, // Helvetica
    fontSize: 12,
    fontColor: '#E44234',
    strokeColor: '#E44234',
    strokeWidth: 1,
    color: 'transparent',
    textAlign: 0,
    verticalAlign: 0,
  })) as string;
  const typewriter = (await cap(page, 'annotate', 'create', id, 0, {
    type: FREETEXT,
    intent: 'FreeTextTypeWriter',
    rect: { origin: { x: 60, y: 220 }, size: { width: 320, height: 90 } },
    contents: 'Drawing 102 revision C\nIssued for review',
    fontFamily: 4,
    libraryFont: 'inter',
    fontSize: 11,
    fontColor: '#1F3A93',
    color: 'transparent',
    textAlign: 0,
    verticalAlign: 0,
  })) as string;
  // A callout: its text box at (300, 360) 200 × 100, a knee and an arrow tip below.
  const callout = (await cap(page, 'annotate', 'create', id, 0, {
    type: FREETEXT,
    intent: 'FreeTextCallout',
    rect: { origin: { x: 296, y: 356 }, size: { width: 208, height: 178 } },
    rectangleDifferences: { left: 4, top: 4, right: 4, bottom: 74 },
    calloutLine: [
      { x: 450, y: 530 },
      { x: 420, y: 490 },
      { x: 400, y: 460 },
    ],
    lineEnding: 1, // open arrow
    contents: 'Move this valve',
    fontFamily: 0, // Courier
    fontSize: 10,
    fontColor: '#000000',
    strokeColor: '#000000',
    strokeWidth: 1,
    color: '#FFFFFF',
    textAlign: 0,
    verticalAlign: 0,
  })) as string;
  await settled(page, id);
  const before = new Map((await objects(page, id)).map((o) => [o.id, o]));

  // By mouse: all three selected, the menu on the text box.
  await cap(page, 'annotate', 'selectMany', id, [text, typewriter, callout]);
  await rightClick(page, 62, 100);
  await shot(page, '03-fit-menu');
  await guard.startMeasuring();
  await menu(page).getByRole('menuitem', { name: 'Fit Box by Text Content' }).click();
  await expect.poll(async () => (await byId(page, id, text)).rect.size.width).toBeLessThan(200);
  await settled(page, id);
  // Text measured in the Render worker: no main-thread task over 100 ms (rule 1).
  expect(await guard.failingLongTasks()).toEqual([]);
  const fitted = new Map((await objects(page, id)).map((o) => [o.id, o]));
  const t = fitted.get(text)!;
  // One line of 12 pt Helvetica (and the 1 pt border both sides), its top-left where it was.
  expect(t.rect.origin).toEqual(before.get(text)!.rect.origin);
  expect(t.rect.size.width).toBeGreaterThan(120);
  expect(t.rect.size.height).toBeLessThan(20);
  // The typewriter: two lines in Inter, no border.
  const w = fitted.get(typewriter)!;
  expect(w.rect.origin).toEqual(before.get(typewriter)!.rect.origin);
  expect(w.rect.size.width).toBeLessThan(160);
  expect(w.rect.size.height).toBeGreaterThan(20);
  expect(w.rect.size.height).toBeLessThan(35);
  // The callout: its text box keeps its top-left corner, the tip and the knee stay.
  const c = fitted.get(callout)!;
  const rd = c.rectangleDifferences!;
  expect(near(c.rect.origin.x + rd.left, 300) && near(c.rect.origin.y + rd.top, 360)).toBe(true);
  expect(c.calloutLine?.slice(0, 2)).toEqual(before.get(callout)!.calloutLine?.slice(0, 2));
  expect(c.rect.size.width - rd.left - rd.right).toBeLessThan(120);
  // The whole page in the picture (the callout sits low on it).
  await page.getByRole('button', { name: 'Fit Page', exact: true }).click();
  await shot(page, '04-fit-done');

  // One undo step: all three back; Redo fits them again.
  await cap(page, 'annotate', 'undo', id);
  await expect
    .poll(async () => (await byId(page, id, typewriter)).rect)
    .toEqual(before.get(typewriter)!.rect);
  expect((await byId(page, id, text)).rect).toEqual(before.get(text)!.rect);
  expect((await byId(page, id, callout)).rect).toEqual(before.get(callout)!.rect);
  await cap(page, 'annotate', 'redo', id);
  await expect.poll(async () => (await byId(page, id, text)).rect).toEqual(t.rect);
  await cap(page, 'annotate', 'undo', id);
  await expect.poll(async () => (await byId(page, id, text)).rect).toEqual(before.get(text)!.rect);

  // By keyboard: the same boxes.
  await cap(page, 'annotate', 'selectMany', id, [text, typewriter, callout]);
  await byKeys(page, 'Fit Box by Text Content');
  await expect.poll(async () => (await byId(page, id, text)).rect).toEqual(t.rect);
  await expect.poll(async () => (await byId(page, id, typewriter)).rect).toEqual(w.rect);

  // Saved and reopened: the fitted boxes.
  const { back } = await saveAndReopen(page, id, bytes, 'fitted.pdf');
  const read = await objects(page, back);
  const rectOf = (contents: string) => read.find((o) => o.contents === contents)!.rect;
  for (const [k, v] of [
    [text, t],
    [typewriter, w],
    [callout, c],
  ] as const) {
    const r = rectOf(fitted.get(k)!.contents!);
    expect(near(r.origin.x, v.rect.origin.x) && near(r.size.width, v.rect.size.width), k).toBe(
      true,
    );
    expect(near(r.origin.y, v.rect.origin.y) && near(r.size.height, v.rect.size.height), k).toBe(
      true,
    );
  }
  expect(await cap(page, 'annotate', 'errors', 'annotate.')).toEqual([]);
});

test('Duplicate: comments, a stamp, a Count, form fields and a link; 10 pt right and down, selected, one undo step; Ctrl+D and the menu; saved and reopened', async ({
  page,
  guard,
}) => {
  test.setTimeout(180_000);
  const { id, bytes } = await open(page);
  const sq = (await cap(page, 'annotate', 'createSquare', id, 0, 60, 60)) as string;
  const note = (await cap(page, 'annotate', 'create', id, 0, {
    type: FREETEXT,
    rect: { origin: { x: 200, y: 60 }, size: { width: 160, height: 30 } },
    contents: 'Check the weld',
    fontFamily: 4,
    fontSize: 10,
    fontColor: '#E44234',
    color: 'transparent',
    textAlign: 0,
    verticalAlign: 0,
  })) as string;
  // At the right edge: its copy goes left instead.
  const edge = (await cap(page, 'annotate', 'createSquare', id, 0, 540, 200)) as string;
  const stamp = (await cap(page, 'annotate', 'stamp', id, 0, 150, 300)) as string;
  const link = (await cap(page, 'annotate', 'create', id, 0, {
    type: LINK,
    rect: { origin: { x: 60, y: 700 }, size: { width: 120, height: 20 } },
    target: { type: 'action', action: { type: 3, uri: 'https://example.com/specs' } },
  })) as string;
  await settled(page, id);
  const before = new Map((await objects(page, id)).map((o) => [o.id, o]));

  // Ctrl+D: the square, the text box, the edge square and the stamp.
  await cap(page, 'annotate', 'selectMany', id, [sq, note, edge, stamp]);
  await view(page).focus();
  await guard.startMeasuring();
  await page.keyboard.press('Control+d');
  await expect.poll(async () => (await objects(page, id)).length).toBe(before.size + 4);
  await settled(page, id);
  // The stamp's look is exported in the Render worker: no main-thread task over 100 ms.
  expect(await guard.failingLongTasks()).toEqual([]);
  const copies = (await objects(page, id)).filter((o) => !before.has(o.id));
  const selected = (await cap(page, 'annotate', 'selected', id)) as string[];
  expect([...selected].sort()).toEqual(copies.map((o) => o.id).sort());
  const copyOf = (o: Obj) => copies.find((c) => c.type === o.type && c.contents === o.contents)!;
  // The group moves together: 10 pt right, unless one would leave the page (then all go left).
  const moved = copies.map((c) => {
    const o = [...before.values()].find(
      (b) =>
        b.type === c.type &&
        b.contents === c.contents &&
        Math.abs(b.rect.origin.y + 10 - c.rect.origin.y) < 0.01,
    )!;
    return [c.rect.origin.x - o.rect.origin.x, c.rect.origin.y - o.rect.origin.y];
  });
  expect(new Set(moved.map((m) => m.join(',')))).toEqual(new Set(['-10,10']));
  expect(copyOf(before.get(note)!).contents).toBe('Check the weld');
  expect(copies.filter((o) => o.type === STAMP)).toHaveLength(1);
  await shot(page, '05-duplicate-ctrl-d');

  // One undo step.
  await cap(page, 'annotate', 'undo', id);
  await expect.poll(async () => (await objects(page, id)).length).toBe(before.size);

  // From the menu, below Copy: the text box alone (10 pt right and down).
  await cap(page, 'annotate', 'select', id, 0, note);
  await rightClick(page, 210, 62);
  const items = await menu(page).getByRole('menuitem').allTextContents();
  expect(items.findIndex((s) => s.startsWith('Duplicate'))).toBe(
    items.findIndex((s) => s.startsWith('Copy')) + 1,
  );
  await shot(page, '06-duplicate-menu');
  await menu(page)
    .getByRole('menuitem', { name: /^Duplicate/ })
    .click();
  await expect.poll(async () => (await objects(page, id)).length).toBe(before.size + 1);
  const dup = (await objects(page, id)).find((o) => !before.has(o.id))!;
  expect(dup.rect.origin).toEqual({ x: 210, y: 70 });
  // A link: same target.
  await cap(page, 'annotate', 'select', id, 0, link);
  await view(page).focus();
  await page.keyboard.press('Control+d');
  await expect
    .poll(async () => (await objects(page, id)).filter((o) => o.type === LINK).length)
    .toBe(2);
  const links = (await objects(page, id)).filter((o) => o.type === LINK);
  expect(links.map((l) => l.target?.action?.uri)).toEqual([
    'https://example.com/specs',
    'https://example.com/specs',
  ]);

  // A Count: the copy is the group's next number.
  await page.getByRole('tab', { name: 'Measure', exact: true }).click();
  const countTool = page
    .getByRole('toolbar', { name: 'Measure commands' })
    .getByRole('button', { name: 'Count', exact: true });
  await countTool.click();
  await expect(countTool).toHaveAttribute('aria-pressed', 'true');
  const p = await at(page, 300, 280);
  await page.mouse.move(p.x, p.y, { steps: 3 });
  await page.mouse.click(p.x, p.y);
  const counts = async () =>
    (await objects(page, id)).filter((o) => o.type === STAMP && o.measure?.tool === 'count');
  await expect.poll(async () => (await counts()).length).toBe(1);
  await page.keyboard.press('Escape');
  const count = (await counts())[0]!;
  await cap(page, 'annotate', 'select', id, 0, count.id);
  await view(page).focus();
  await page.keyboard.press('Control+d');
  await expect.poll(async () => (await counts()).length).toBe(2);
  await expect.poll(async () => (await counts()).map((o) => o.measure?.n).sort()).toEqual([1, 2]);

  // Form fields, in the design tools: the next name; a radio button joins its group.
  await page.getByRole('tab', { name: 'Form', exact: true }).click();
  const form = page.getByRole('toolbar', { name: 'Form commands' });
  await form.getByRole('button', { name: 'Text Field', exact: true }).click();
  await view(page).focus();
  await page.keyboard.press('Enter');
  await form.getByRole('button', { name: 'Radio Button', exact: true }).click();
  await view(page).focus();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await widgets(page, id)).length).toBe(2);
  await settled(page, id);
  await form.getByRole('button', { name: 'Select Fields', exact: true }).click();
  const fields = await widgets(page, id);
  await cap(
    page,
    'annotate',
    'selectMany',
    id,
    fields.map((f) => f.id),
  );
  await view(page).focus();
  await page.keyboard.press('Control+d');
  await expect.poll(async () => (await widgets(page, id)).length).toBe(4);
  await expect
    .poll(async () =>
      (await widgets(page, id)).map((f) => [f.name, f.type, f.exportValue ?? null]).sort(),
    )
    .toEqual(
      [
        ['Text1', TEXT, null],
        ['Text2', TEXT, null],
        ['Group1', RADIO, 'Choice1'],
        ['Group1', RADIO, 'Choice2'],
      ].sort(),
    );

  // Saved and reopened.
  const { back } = await saveAndReopen(page, id, bytes, 'duplicated.pdf');
  const read = await objects(page, back);
  expect(read.filter((o) => o.type === SQUARE)).toHaveLength(2);
  expect(read.filter((o) => o.contents === 'Check the weld')).toHaveLength(2);
  expect(read.filter((o) => o.type === LINK)).toHaveLength(2);
  await expect
    .poll(async () =>
      (await widgets(page, back)).map((f) => [f.name, f.exportValue ?? null]).sort(),
    )
    .toEqual(
      [
        ['Text1', null],
        ['Text2', null],
        ['Group1', 'Choice1'],
        ['Group1', 'Choice2'],
      ].sort(),
    );
  expect(await cap(page, 'annotate', 'errors', 'annotate.')).toEqual([]);
});

test('Arrange: Bring to Front, Send to Back, Forward and Backward reorder the page, one undo step each; by mouse and keyboard; saved and reopened', async ({
  page,
}) => {
  test.setTimeout(150_000);
  const { id, bytes } = await open(page);
  // Three squares overlapping, drawn bottom to top: a, b, c.
  const a = (await cap(page, 'annotate', 'createSquare', id, 0, 100, 100)) as string;
  const b = (await cap(page, 'annotate', 'createSquare', id, 0, 130, 120)) as string;
  const c = (await cap(page, 'annotate', 'createSquare', id, 0, 160, 140)) as string;
  for (const [k, color] of [
    [a, '#E44234'],
    [b, '#2E7D32'],
    [c, '#1F3A93'],
  ] as const)
    await cap(page, 'annotate', 'update', id, 0, k, { color, strokeColor: color });
  await settled(page, id);
  const order = () => cap(page, 'annotate', 'annotOrder', id, 0) as Promise<string[]>;
  const listed = () => cap(page, 'annotate', 'pageOrder', id, 0) as Promise<string[]>;
  await expect.poll(order).toEqual([a, b, c]);

  // By mouse: a to the front.
  await cap(page, 'annotate', 'select', id, 0, a);
  await rightClick(page, 101, 120);
  await menu(page).getByRole('menuitem', { name: 'Arrange' }).click();
  const sub = page.getByRole('menu').last();
  await expect(sub.getByRole('menuitem', { name: 'Bring to Front' })).toBeVisible();
  await shot(page, '07-arrange-submenu');
  expect(await axe(page)).toEqual([]);
  await sub.getByRole('menuitem', { name: 'Bring to Front' }).click();
  await expect.poll(order).toEqual([b, c, a]);
  // The plugin draws and picks them in the same order.
  await expect.poll(listed).toEqual([b, c, a]);
  await shot(page, '08-arrange-front');

  // By keyboard: Send Backward, then Send to Back.
  await byKeys(page, 'Arrange', 'Send Backward');
  await expect.poll(order).toEqual([b, a, c]);
  await byKeys(page, 'Arrange', 'Send to Back');
  await expect.poll(order).toEqual([a, b, c]);
  await byKeys(page, 'Arrange', 'Bring Forward');
  await expect.poll(order).toEqual([b, a, c]);

  // One undo step each.
  await cap(page, 'annotate', 'undo', id);
  await expect.poll(order).toEqual([a, b, c]);
  await expect.poll(listed).toEqual([a, b, c]);
  await cap(page, 'annotate', 'redo', id);
  await expect.poll(order).toEqual([b, a, c]);

  // Saved and reopened: the same order, by /NM.
  const { back } = await saveAndReopen(page, id, bytes, 'arranged.pdf');
  await expect
    .poll(() => cap(page, 'annotate', 'pageOrder', back, 0) as Promise<string[]>)
    .toEqual([b, a, c]);
  expect(await cap(page, 'annotate', 'errors', 'annotate.')).toEqual([]);
});
