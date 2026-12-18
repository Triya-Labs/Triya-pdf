import AxeBuilder from '@axe-core/playwright';
import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { darkTheme } from './support/app.ts';
import { openFilters, overlayDrawn, overlayOf } from './support/compare.ts';
import { expect, test } from './support/fixtures.ts';
import { skipReviewerPrompt } from './support/shots.ts';

// M16-07 (D-99, Q24, Q25; S40): small changes in the overlay. Corpus pair 20
// is a pipe support schedule with single changed digits, decimal points and
// minus signs at 1.8, 2.5 and 3.5 mm: sheet 1 as text, sheet 2 as curves,
// sheets 3 and 4 unchanged, sheet 5 re-plotted. Every change is outlined at
// Normal; Group nearby (Tight, Normal, Wide) collates nearby ones live, and a
// tick on a collated entry holds when the grouping changes.

const SHOTS = '/mnt/project-files/M16-07';

test.use({ deviceScaleFactor: 2 });

const pane = (page: Page) => page.getByTestId('diff-pane');
const count = (page: Page) => page.getByTestId('diff-count');
const rows = (page: Page) => page.getByTestId('diff-list').getByRole('option');
const group = (page: Page) => page.getByTestId('diff-group');
const listed = async (page: Page): Promise<number> =>
  Number(await count(page).getAttribute('data-count'));
const shown = async (page: Page): Promise<number> =>
  Number(await count(page).getAttribute('data-shown'));

async function detected(page: Page): Promise<number> {
  await expect(count(page)).toHaveAttribute('data-detected', '5', { timeout: 90_000 });
  return listed(page);
}

/** Picks a grouping and waits for the list to change from `was`. */
async function groupBy(page: Page, value: string, was: number): Promise<number> {
  await group(page).selectOption(value);
  await expect.poll(() => listed(page)).not.toBe(was);
  return listed(page);
}

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(400);
  try {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
  } catch {
    await page.screenshot({ path: `test-results/M16-07/${name}.png` });
  }
}

test.describe('small changes in the overlay', () => {
  test('pair 20: Group nearby collates the changes live; a grouped tick holds', async ({
    page,
  }) => {
    await overlayOf(page, '20');
    await skipReviewerPrompt(page);
    const normal = await detected(page);
    const sheets = page.getByTestId('overlay-sheets').getByRole('option');
    await expect(sheets).toHaveCount(5);
    // The dense table and the framing plan did not change.
    for (const i of [2, 3])
      await expect(sheets.nth(i).getByTestId('sheet-diff')).toHaveText('Unchanged');
    for (const i of [0, 1, 4])
      await expect(sheets.nth(i).getByTestId('sheet-diff')).toHaveAttribute(
        'data-status',
        'changed',
      );

    // Group nearby sits under Filters, beside Sensitivity and Minimum size: Normal by default,
    // three choices (Off is only for a comparison file saved before 1.3.0).
    await openFilters(page);
    await expect(page.getByRole('combobox', { name: 'Group nearby' })).toHaveValue('normal');
    await expect(group(page).getByRole('option')).toHaveText([
      'Tight (half a text height)',
      'Normal (one text height)',
      'Wide (two text heights)',
    ]);
    const tight = await groupBy(page, 'tight', normal);
    const wide = await groupBy(page, 'wide', tight);
    expect(tight).toBeGreaterThan(normal);
    expect(wide).toBeLessThan(normal);
    await expect(page.getByTestId('diff-filters-summary')).toHaveCount(0);

    // Tick the first entry at Wide (a collated one), then look at Tight: each of its parts is
    // ticked, so Hide checked hides more than one; back at Wide it is one ticked entry again.
    await rows(page).first().click();
    await page.getByTestId('diff-list').press('Space');
    await expect(rows(page).first()).toHaveAttribute('data-checked', 'true');
    await pane(page).getByRole('checkbox', { name: 'Hide checked' }).check();
    await expect.poll(() => shown(page)).toBe(wide - 1);
    await group(page).selectOption('tight');
    await expect.poll(() => listed(page)).toBe(tight);
    expect(tight - (await shown(page))).toBeGreaterThan(1);
    await group(page).selectOption('wide');
    await expect.poll(() => shown(page)).toBe(wide - 1);
    await pane(page).getByRole('checkbox', { name: 'Hide checked' }).uncheck();
    await group(page).selectOption('normal');
    await expect.poll(() => listed(page)).toBe(normal);
  });

  for (const theme of ['light', 'dark'] as const)
    test(`screenshots and axe, ${theme} @a11y`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width: 1600, height: 900 });
      if (theme === 'dark') await darkTheme(page);
      await overlayOf(page, '20');
      await skipReviewerPrompt(page);
      await detected(page);
      await openFilters(page);
      const r = await new AxeBuilder({ page })
        .include('[data-testid="diff-pane"]')
        .include('[data-testid="overlay-sheets"]')
        .analyze();
      expect(r.violations).toEqual([]);
      // Sheet 2, the schedules drawn as curves: the 1.8 mm block's changed digits.
      const sheets = page.getByTestId('overlay-sheets').getByRole('option');
      await sheets.nth(1).click();
      await page.getByTestId('diff-scope').selectOption('sheet');
      await overlayDrawn(page);
      await shot(page, `${theme}-sheet2-normal`);
      await rows(page).last().click();
      await overlayDrawn(page);
      await shot(page, `${theme}-sheet2-small-digit`);
      await group(page).selectOption('wide');
      await overlayDrawn(page);
      await shot(page, `${theme}-sheet2-wide`);
    });
});
