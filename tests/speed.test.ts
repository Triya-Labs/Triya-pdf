import { describe, expect, it } from 'vitest';
import {
  githubWarning,
  isLongTaskWarning,
  longTaskWarning,
  sortLongTasks,
  speedFactor,
  speedVerdict,
} from '../scripts/speed.ts';

describe('speed checks on CI (M16-01, D-93)', () => {
  it('the factor is on only where CI_SPEED_FACTOR names a number over 1', () => {
    expect(speedFactor({})).toBe(1);
    expect(speedFactor({ CI_SPEED_FACTOR: '3' })).toBe(3);
    expect(speedFactor({ CI_SPEED_FACTOR: 'yes' })).toBe(1);
    expect(speedFactor({ CI_SPEED_FACTOR: '0.5' })).toBe(1);
  });

  it('a time within its target is met, within 3× a warning, past 3× missed', () => {
    expect(speedVerdict(900, 1000, 3)).toBe('met');
    expect(speedVerdict(1000, 1000, 3)).toBe('warning'); // "< 1 s": 1 s itself is over
    expect(speedVerdict(2900, 1000, 3)).toBe('warning');
    expect(speedVerdict(3000, 1000, 3)).toBe('missed');
    expect(speedVerdict(1200, 1000, 1)).toBe('missed'); // off CI: the target as it is
    expect(speedVerdict(16, 16, 3, true)).toBe('met'); // "≤ 16 ms"
    expect(speedVerdict(48, 16, 3, true)).toBe('warning');
  });

  it('long tasks over 100 ms: within the ceiling are warnings, past it failures', () => {
    const tasks = [
      { start: 10, duration: 156 },
      { start: 20, duration: 300 },
      { start: 30, duration: 451 },
    ];
    const ci = sortLongTasks(tasks, 3);
    expect(ci.warnings.map((t) => t.duration)).toEqual([156, 300]);
    expect(ci.failures.map((t) => t.duration)).toEqual([451]);
    expect(sortLongTasks(tasks, 1).failures).toHaveLength(3);
    const text = longTaskWarning({ start: 4636.6, duration: 156 }, 3);
    expect(text).toBe('main-thread task of 156 ms at 4637 ms (limit 100 ms, CI ceiling 300 ms)');
    expect(isLongTaskWarning(text)).toBe(true);
    expect(
      isLongTaskWarning('save of 100 markups: 1200 ms (target 1000 ms, CI ceiling 3000 ms)'),
    ).toBe(false);
  });

  it('a run annotation escapes what the runner reads as commands', () => {
    expect(githubWarning('Speed warning (D-93)', 'a: 50%\nnext')).toBe(
      '::warning title=Speed warning (D-93)::a: 50%25%0Anext',
    );
    expect(githubWarning('a, b: c', 'x')).toBe('::warning title=a%2C b%3A c::x');
  });
});
