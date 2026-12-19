import type { Page } from '@playwright/test';
import { hasQpdf, qpdfEncrypt } from './fixtures/encrypted.ts';
import { simplePdf } from './fixtures/generate.ts';
import { cap, drop } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';

// M3-14 (§7.3, M3-Q4): image stamps from PNG, JPG or a PDF page (whose
// permissions are honoured). Image Stamp left the ribbon in M16-14 (Tell Me
// opens it; e2e/stamp-gallery.spec.ts), so it is started by its command here.
// The review status stamp of M3-14 is tested in e2e/stamp-gallery.spec.ts.

interface Listed {
  id: string;
  type: number;
  author: string | null;
  contents: string | null;
}

const list = async (page: Page, id: string) =>
  ((await cap(page, 'annotate', 'list', id)) as Listed[] | null) ?? [];
const imageStamp = (page: Page) =>
  page.evaluate(() =>
    (
      window as unknown as {
        __pdftoolsTest: { capabilities: { commands: { run(id: string): Promise<boolean> } } };
      }
    ).__pdftoolsTest.capabilities.commands.run('comment.imageStamp'),
  );

async function open(page: Page, bytes: Uint8Array = simplePdf(1)): Promise<string> {
  await page.goto('/');
  await cap(page, 'annotate', 'setProfile', 'Ana de Vries');
  await drop(page, [{ name: 'sheet.pdf', b64: Buffer.from(bytes).toString('base64') }]);
  await expect(page.locator('[data-page="0"] img.page-preview')).toBeVisible();
  const id = (await cap(page, 'view', 'activeDocId')) as string;
  await expect.poll(() => cap(page, 'annotate', 'list', id)).not.toBeNull();
  await page.getByRole('tab', { name: 'Comment' }).click();
  return id;
}

async function clickPage(page: Page, x: number, y: number) {
  const box = await page.locator('[data-page="0"] .page-content').boundingBox();
  if (!box) throw new Error('page not laid out');
  const s = box.width / 595;
  await page.mouse.click(box.x + x * s, box.y + y * s);
}

async function savedTail(page: Page, id: string): Promise<string> {
  const saved = (await cap(page, 'save', 'verifiedSave', id)) as { mode: string; tail: string };
  expect(saved.mode).toBe('narrow');
  return Buffer.from(saved.tail, 'base64').toString('latin1');
}

test('image stamps: PNG, JPG and a PDF page; a PDF that forbids copying is refused', async ({
  page,
}) => {
  const id = await open(page, simplePdf(1));
  const png = await page.locator('[data-page="0"] .page-content').screenshot({ type: 'png' });
  const jpg = await page.locator('[data-page="0"] .page-content').screenshot({ type: 'jpeg' });
  const files = [
    { name: 'logo.png', mimeType: 'image/png', buffer: png },
    { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: jpg },
    { name: 'detail.pdf', mimeType: 'application/pdf', buffer: Buffer.from(simplePdf(1)) },
  ];
  for (const [i, f] of files.entries()) {
    await imageStamp(page);
    const dialog = page.getByRole('dialog', { name: 'Image stamp' });
    await dialog.getByLabel('Choose an image or PDF').setInputFiles(f);
    await expect(dialog).toBeHidden();
    await clickPage(page, 150 + i * 150, 200);
    await expect.poll(async () => (await list(page, id)).length).toBe(i + 1);
    await imageStamp(page); // tool off
  }
  expect((await list(page, id)).map((a) => a.contents)).toEqual([
    'logo.png',
    'photo.jpg',
    'detail.pdf',
  ]);
  const tail = await savedTail(page, id);
  expect(tail.match(/\/Subtype\s*\/Stamp/g)).toHaveLength(3);
  expect(tail).toMatch(/\/Filter\s*\/DCTDecode/); // the JPG kept as JPEG

  if (!hasQpdf()) return;
  await imageStamp(page);
  const dialog = page.getByRole('dialog', { name: 'Image stamp' });
  await dialog.getByLabel('Choose an image or PDF').setInputFiles({
    name: 'nocopy.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(qpdfEncrypt(simplePdf(1), '', 'owner', ['256', '--extract=n'])),
  });
  await expect(dialog.getByRole('alert')).toHaveText("That PDF doesn't allow copying its content.");
});
