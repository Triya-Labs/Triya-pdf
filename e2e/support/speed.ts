// A time checked against its §12 target (M16-01, D-93): within the target it passes; over the
// target but within the CI ceiling (scripts/speed.ts, CI_SPEED_FACTOR) it passes with a speed
// warning, which the perf report and the acceptance table list; past the ceiling it fails. Off CI
// the ceiling is the target. Relative checks (against a baseline measured in the same run) and
// hard ceilings that are already wide stay plain `expect`s.
import { SPEED_WARNING, speedFactor, speedVerdict, targetWarning } from '../../scripts/speed.ts';
import { expect, test } from './fixtures.ts';

export function expectWithinTarget(
  label: string,
  value: number,
  target: number,
  opts: { atMost?: boolean; unit?: string } = {},
): void {
  const factor = speedFactor();
  const verdict = speedVerdict(value, target, factor, opts.atMost);
  const text = targetWarning(label, value, target, factor, opts.unit);
  if (verdict === 'warning')
    test.info().annotations.push({ type: SPEED_WARNING, description: text });
  expect(verdict, text).not.toBe('missed');
}
