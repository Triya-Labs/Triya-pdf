// Speed checks on GitHub's runners (M16-01, D-93, ADR-039): the runners are slower than the
// reference machine of §12, and their speed varies from run to run. On CI a number over its target
// but within CI_SPEED_FACTOR times the target is a warning (an annotation on the run and a row in
// the job summary); only a number past that ceiling fails. Off CI the factor is 1: `npm run perf`
// on a developer machine and the owner's reference machine keep the §12 targets as they are.
// Rule 1 does not change: a main-thread task over 100 ms is still a bug, and a warning that
// repeats is logged on issue #59 and fixed.
//
// Used by the e2e guard and time checks (e2e/support/fixtures.ts, e2e/support/speed.ts), the perf
// report and the acceptance table (scripts/perf-report.ts, scripts/acceptance.ts).

/** The one named factor (D-93): `.github/workflows/ci.yml` sets it to 3; nothing else sets it. */
export const SPEED_FACTOR_ENV = 'CI_SPEED_FACTOR';

/** The factor in effect: the value of CI_SPEED_FACTOR when it is a number over 1, else 1. */
export function speedFactor(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env[SPEED_FACTOR_ENV]);
  return Number.isFinite(n) && n > 1 ? n : 1;
}

export type SpeedVerdict = 'met' | 'warning' | 'missed';

/**
 * A time (lower is better) against its target: `met` within the target, `warning` within
 * `factor` times the target, `missed` past that. `atMost`: the target itself still counts as
 * within it (a "≤ 16 ms" target); otherwise the value must stay under it (a "< 1 s" target).
 */
export function speedVerdict(
  value: number,
  target: number,
  factor: number,
  atMost = false,
): SpeedVerdict {
  const within = (limit: number): boolean => (atMost ? value <= limit : value < limit);
  if (within(target)) return 'met';
  return within(target * factor) ? 'warning' : 'missed';
}

/** The Playwright annotation a test records for each value over its target within the ceiling. */
export const SPEED_WARNING = 'speed-warning';

/** Rule 1: no main-thread task over this after boot (ms). */
export const LONG_TASK_MS = 100;

export interface TimedTask {
  start: number;
  duration: number;
}

/**
 * Long tasks already over the 100 ms limit, sorted by the ceiling: `failures` past
 * `factor` × 100 ms (every one of them off CI), `warnings` the rest.
 */
export function sortLongTasks<T extends TimedTask>(
  tasks: readonly T[],
  factor: number,
): { warnings: T[]; failures: T[] } {
  const ceiling = LONG_TASK_MS * factor;
  return {
    warnings: tasks.filter((t) => t.duration <= ceiling),
    failures: tasks.filter((t) => t.duration > ceiling),
  };
}

const LONG_TASK_PREFIX = 'main-thread task of';

/** The warning text of a long task within the ceiling. */
export function longTaskWarning(task: TimedTask, factor: number): string {
  return `${LONG_TASK_PREFIX} ${String(Math.round(task.duration))} ms at ${String(Math.round(task.start))} ms (limit ${String(LONG_TASK_MS)} ms, CI ceiling ${String(LONG_TASK_MS * factor)} ms)`;
}

/** True for a warning about a main-thread task (rule 1), not about a time target. */
export const isLongTaskWarning = (warning: string): boolean => warning.startsWith(LONG_TASK_PREFIX);

/** The warning text of a time over its target. */
export function targetWarning(
  label: string,
  value: number,
  target: number,
  factor: number,
  unit = 'ms',
): string {
  const n = (x: number): string => `${String(Math.round(x * 100) / 100)} ${unit}`;
  return `${label}: ${n(value)} (target ${n(target)}, CI ceiling ${n(target * factor)})`;
}

/** A GitHub Actions workflow command, its text escaped as the runner expects. */
export function githubWarning(title: string, message: string): string {
  const esc = (s: string): string =>
    s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  const prop = (s: string): string => esc(s).replace(/:/g, '%3A').replace(/,/g, '%2C');
  return `::warning title=${prop(title)}::${esc(message)}`;
}
