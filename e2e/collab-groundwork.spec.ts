import { writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { encryptedVariants, hasQpdf, OWNER_PW, qpdfEncrypt } from './fixtures/encrypted.ts';
import { buildPdf, fullFormPdf } from './fixtures/generate.ts';
import { cap, drop } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';

// M15-04 (D-88, ADR-036): the collaboration groundwork, invisible to people.
// Stable /NM on every markup, the original author in Triya data apart from /T,
// one typed markup event stream (Undo and Redo too), and one set of capability
// switches that greys out the same commands for a protected file as before.

interface Ev {
  type: string;
  docId: string;
  page: number;
  nm: string;
}

const list = (page: Page, id: string) =>
  cap(page, 'annotate', 'list', id) as Promise<{ id: string }[] | null>;
const events = (page: Page) => cap(page, 'collab', 'events') as Promise<Ev[]>;
const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64');

/** One page, a red square without /NM (object 4) by "Old viewer", as older viewers write them. */
function noNmPdf(): Buffer {
  return Buffer.from(
    buildPdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Annots [4 0 R] >>',
      '<< /Type /Annot /Subtype /Square /Rect [100 600 300 700] /T (Old viewer) /Contents (No NM) /C [1 0 0] /BS << /W 4 >> /AP << /N 5 0 R >> >>',
      {
        dict: '<< /Type /XObject /Subtype /Form /BBox [0 0 200 100] >>',
        stream: '1 0 0 RG 4 w 2 2 196 96 re S',
      },
    ]),
  );
}

async function openFile(page: Page, name: string, bytes: Uint8Array): Promise<string> {
  await page.goto('/');
  await drop(page, [{ name, b64: b64(bytes) }]);
  await page.locator('[data-page="0"] img.page-preview').waitFor();
  return (await cap(page, 'view', 'activeDocId')) as string;
}

/** Waits until the object layer holds staged page data (the original authors). */
async function staged(page: Page, id: string): Promise<void> {
  await expect
    .poll(async () => ((await cap(page, 'save', 'state', id)) as { staged: number }).staged)
    .toBeGreaterThan(0);
}

async function savedTail(page: Page, id: string): Promise<string> {
  const saved = (await cap(page, 'save', 'verifiedSave', id)) as {
    mode: string;
    fellBack: boolean;
    tail: string;
  };
  expect(saved).toMatchObject({ mode: 'narrow', fellBack: false });
  return Buffer.from(saved.tail, 'base64').toString('latin1');
}

test('another editor’s markup: its first change records its author; Undo and Redo announce the same events', async ({
  page,
}) => {
  const id = await openFile(page, 'old.pdf', noNmPdf());
  await expect.poll(async () => (await list(page, id))?.map((a) => a.id)).toEqual(['obj-4']);
  await cap(page, 'collab', 'start');
  // Opening announces nothing.
  expect(await events(page)).toEqual([]);

  await page.getByTestId('document-view').focus();
  await page.keyboard.press('Tab');
  await expect.poll(() => cap(page, 'annotate', 'selected', id)).toEqual(['obj-4']);
  await page.keyboard.press('Shift+ArrowRight');
  await expect
    .poll(() => events(page))
    .toEqual([{ type: 'annotation:updated', docId: id, page: 0, nm: 'obj-4', subtype: 5 }]);
  await staged(page, id);
  expect(await cap(page, 'collab', 'author', id, 'obj-4')).toBe('Old viewer');

  // The edit wrote the stable id as /NM and the original author in the page's Triya data.
  const tail = await savedTail(page, id);
  expect(tail).toMatch(/4 0 obj[\s\S]*\/NM\s*\(obj-4\)/);
  expect(tail).toMatch(/\/Authors\s*<<\s*\/obj-4\s*\(Old viewer\)\s*>>/);

  // Delete, Undo, Redo: the same typed events.
  await cap(page, 'collab', 'start');
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await list(page, id))?.length).toBe(0);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await list(page, id))?.length).toBe(1);
  await page.keyboard.press('Control+y');
  await expect.poll(async () => (await list(page, id))?.length).toBe(0);
  await expect
    .poll(async () => (await events(page)).map((e) => `${e.type} ${e.nm} p${String(e.page)}`))
    .toEqual([
      'annotation:deleted obj-4 p0',
      'annotation:created obj-4 p0',
      'annotation:deleted obj-4 p0',
    ]);
});

test('a markup made here: announced with its /NM; its author stays when /T is changed; a pasted copy gets a new /NM', async ({
  page,
}) => {
  const id = await openFile(page, 'old.pdf', noNmPdf());
  await cap(page, 'annotate', 'setProfile', 'Asha Rao');
  await cap(page, 'collab', 'start');
  const nm = (await cap(page, 'annotate', 'createSquare', id, 0, 120, 200)) as string;
  await expect
    .poll(() => events(page))
    .toEqual([{ type: 'annotation:created', docId: id, page: 0, nm, subtype: 5 }]);
  await staged(page, id);
  expect(await cap(page, 'collab', 'author', id, nm)).toBe('Asha Rao');

  // /T is the editable author; the original author never changes with it.
  await cap(page, 'annotate', 'update', id, 0, nm, { author: 'Someone else' });
  await expect.poll(async () => (await events(page)).length).toBe(2);
  expect(await cap(page, 'collab', 'author', id, nm)).toBe('Asha Rao');
  const tail = await savedTail(page, id);
  expect(tail).toMatch(new RegExp(`/NM\\s*\\(${nm}\\)`));
  expect(tail).toMatch(new RegExp(`/Authors\\s*<<[^>]*/${nm}\\s*\\(Asha Rao\\)`));

  // Copy and paste: a new markup with its own /NM, announced as created.
  await cap(page, 'annotate', 'select', id, 0, nm);
  await cap(page, 'collab', 'start');
  await page.getByTestId('document-view').focus();
  await page.keyboard.press('ControlOrMeta+c');
  await expect(page.getByRole('status').filter({ hasText: '1 comment copied.' })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(async () => (await list(page, id))?.length).toBe(3);
  // The other editor's markup keeps its stable id through the paste's reload.
  expect((await list(page, id))?.map((a) => a.id)).toContain('obj-4');
  const all = await events(page);
  expect(all.filter((e) => e.type !== 'annotation:created')).toEqual([]);
  const created = all.filter((e) => e.type === 'annotation:created');
  expect(created).toHaveLength(1);
  expect(created[0]?.nm).not.toBe(nm);
  expect(created[0]?.nm).toMatch(/^[0-9a-f-]{36}$/);
});

test.describe('capability switches on protected files', () => {
  test.skip(!hasQpdf(), 'qpdf is needed to make the encrypted fixtures');

  type States = Record<string, { enabled: boolean; reason?: string }>;
  const states = (page: Page) => cap(page, 'commands', 'states') as Promise<States>;
  const RESTRICTED = 'protect.restricted';
  const restrictedIds = (s: States) =>
    Object.entries(s)
      .filter(([, v]) => !v.enabled && v.reason === RESTRICTED)
      .map(([k]) => k)
      .sort();

  test('everything denied: the same commands greyed out as the flags deny, all back after Unlock', async ({
    page,
  }) => {
    const owner = encryptedVariants(fullFormPdf()).find((x) => x.name === 'R6-owner-only');
    if (!owner) throw new Error('fixture');
    await openFile(page, 'restricted.pdf', owner.bytes);
    await expect.poll(async () => restrictedIds(await states(page)).length).toBeGreaterThan(0);
    const before = restrictedIds(await states(page));
    if (process.env.DUMP_RESTRICTED)
      writeFileSync(process.env.DUMP_RESTRICTED, JSON.stringify(before));
    // One of each need: pages, comments, measuring, forms, printing, copying.
    for (const cmd of [
      'organize.rotateCw',
      'organize.delete',
      'organize.insertBlank',
      'comment.rectangle',
      'comment.stickyNote',
      'measure.length',
      'form.textField',
      'file.print',
      'edit.copy',
    ])
      expect(before, cmd).toContain(cmd);
    // Viewing is never restricted.
    for (const cmd of ['view.zoomIn', 'view.nextPage', 'home.hand', 'protect.securityInfo'])
      expect(before, cmd).not.toContain(cmd);

    await page
      .getByRole('region', { name: 'Document restrictions' })
      .getByRole('button', { name: 'Unlock…' })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Unlock with owner password' });
    await dialog.getByLabel('Owner password').fill(OWNER_PW);
    await dialog.getByLabel('Owner password').press('Enter');
    await expect(dialog).toBeHidden();
    await expect.poll(async () => restrictedIds(await states(page))).toEqual([]);
  });

  test('only annotating and forms allowed: page commands greyed out, comments allowed (organize pages switch)', async ({
    page,
  }) => {
    // Bits 6 and 9 only: no assembling (bit 11) and no other change (bit 4).
    const bytes = qpdfEncrypt(fullFormPdf(), '', OWNER_PW, [
      '256',
      '--assemble=n',
      '--modify-other=n',
    ]);
    const id = await openFile(page, 'no-assembly.pdf', bytes);
    await expect.poll(async () => restrictedIds(await states(page))).toContain('organize.rotateCw');
    const s = await states(page);
    for (const cmd of ['organize.rotateCw', 'organize.move', 'organize.insertBlank'])
      expect(s[cmd], cmd).toMatchObject({ enabled: false, reason: RESTRICTED });
    for (const cmd of ['comment.rectangle', 'measure.length', 'file.print', 'edit.copy'])
      expect(restrictedIds(s), cmd).not.toContain(cmd);
    // A markup can still be drawn, once the document's markups are read (a square made before
    // that read lands is dropped with the stale list; seen on slow runners).
    await expect.poll(() => list(page, id)).not.toBeNull();
    await cap(page, 'annotate', 'setProfile', 'Asha Rao');
    const nm = (await cap(page, 'annotate', 'createSquare', id, 0, 100, 100)) as string;
    await expect.poll(async () => (await list(page, id))?.some((a) => a.id === nm)).toBe(true);
  });
});
