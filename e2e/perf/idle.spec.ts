import { LONG_TASK_MS, speedFactor } from '../../scripts/speed.ts';
import { expect, longTaskProblem, test } from '../support/fixtures.ts';

// Perf gate smoke (M1-02): after boot, an idle app has no long tasks. Real
// §12 scenarios (open, scroll, zoom, save) are added by M1-14, M1-15, M1-22.
test('idle app shell has no main-thread long tasks after boot @smoke', async ({ page, guard }) => {
  await page.goto('/');
  await expect(page.getByTestId('app-shell')).toBeVisible();
  await guard.startMeasuring();
  await page.waitForTimeout(1000);
});

// Negative control: a deliberate busy loop past the limit must trip the perf gate. Off CI the
// limit is 100 ms; on CI it is the D-93 ceiling (CI_SPEED_FACTOR × 100 ms), and a 150 ms task
// there is a speed warning instead.
test('a main-thread task past the limit trips the perf gate; on CI 150 ms only warns @smoke', async ({
  page,
  guard,
}) => {
  await page.goto('/');
  await guard.startMeasuring();
  // Run the loop as a real page task: work done inside Playwright's own
  // evaluate call is not reported by the longtask observer.
  const busy = (ms: number) =>
    page.evaluate((ms) => {
      setTimeout(() => {
        const end = performance.now() + ms;
        while (performance.now() < end) {
          // busy
        }
      }, 0);
    }, ms);
  const factor = speedFactor();
  if (factor > 1) {
    await busy(150);
    await expect.poll(() => guard.longTaskWarnings()).toHaveLength(1);
    expect(await guard.problems(true)).toEqual({});
    await guard.acknowledge();
  }
  await busy(factor > 1 ? LONG_TASK_MS * factor + 50 : 150);
  await expect
    .poll(async () => Object.keys(await guard.problems(true)))
    .toEqual([longTaskProblem(factor)]);
  await guard.acknowledge();
});
