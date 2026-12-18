// Perf report (M1-27, §11, §12, ADR-002): turns a Playwright JSON report of
// the `perf` project into a table of each scenario's outcome and the numbers
// it recorded as annotations (open time, scroll frames, sharp-tile latency,
// save time, …). The long-task gate itself is the tests' pass/fail; the
// numbers are reported, not gated (heavy-file targets are report-only).
// Speed warnings (D-93, scripts/speed.ts): a value over its target but within
// the CI ceiling passes; the table lists it and the run gets a warning
// annotation per scenario.
//
// Usage: node scripts/perf-report.ts [results.json] [--markdown <file>] [--json <file>]
// In GitHub Actions the table is also appended to the job summary.

import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { githubWarning, LONG_TASK_MS, SPEED_WARNING, speedFactor } from './speed.ts';

interface Annotation {
  type: string;
  description?: string;
}
interface PwResult {
  status?: string;
  duration?: number;
  annotations?: Annotation[];
}
interface PwTest {
  projectName?: string;
  annotations?: Annotation[];
  results?: PwResult[];
}
interface PwSpec {
  title: string;
  file?: string;
  tests?: PwTest[];
}
interface PwSuite {
  title?: string;
  file?: string;
  specs?: PwSpec[];
  suites?: PwSuite[];
}
export interface PwReport {
  suites?: PwSuite[];
}

export interface PerfRow {
  file: string;
  title: string;
  status: string;
  durationMs: number;
  metrics: Record<string, string>;
  /** Values over their target within the CI ceiling (D-93); absent when there are none. */
  warnings?: string[];
}

const IGNORED = new Set(['tag', 'skip', 'fixme', 'fail', 'slow', SPEED_WARNING]);

export function perfRows(report: PwReport): PerfRow[] {
  const rows: PerfRow[] = [];
  const visit = (suite: PwSuite, file: string): void => {
    const f = suite.file ?? file;
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) {
        const last = t.results?.at(-1);
        const metrics: Record<string, string> = {};
        const warnings = new Set<string>();
        for (const a of [...(t.annotations ?? []), ...(last?.annotations ?? [])]) {
          if (a.type === SPEED_WARNING) warnings.add(a.description ?? '');
          else if (!IGNORED.has(a.type)) metrics[a.type] = a.description ?? '';
        }
        rows.push({
          file: spec.file ?? f,
          title: spec.title,
          status: last?.status ?? 'skipped',
          durationMs: Math.round(last?.duration ?? 0),
          metrics,
          ...(warnings.size ? { warnings: [...warnings] } : {}),
        });
      }
    }
    for (const s of suite.suites ?? []) visit(s, f);
  };
  for (const s of report.suites ?? []) visit(s, s.file ?? '');
  return rows;
}

const MAX_CELL = 300;
/** Table-safe, and long JSON shortened (the full values are in the --json output). */
const cell = (s: string): string => {
  const flat = s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
  return flat.length > MAX_CELL ? `${flat.slice(0, MAX_CELL)}…` : flat;
};

/** Shown with the table when the CI allowance is on (D-93). */
const allowance = (factor: number): string[] =>
  factor > 1
    ? [
        `On CI a value over its target but within ${String(factor)}× it passes with a speed warning (⚠️); only a value past ${String(factor)}× fails (D-93). A warning that repeats is logged on issue #59 and fixed.`,
        '',
      ]
    : [];

const MAX_WARNINGS_IN_CELL = 5;

export function renderPerfMarkdown(rows: readonly PerfRow[], factor = 1): string {
  const failed = rows.filter((r) => r.status !== 'passed' && r.status !== 'skipped');
  const warned = rows.filter((r) => r.status === 'passed' && r.warnings?.length);
  const lines = [
    `### Perf gate (M1-27): no main-thread task > ${String(LONG_TASK_MS)} ms after boot`,
    '',
    ...allowance(factor),
    '| Scenario | Result | Time | Recorded numbers (report-only) |',
    '| --- | --- | ---: | --- |',
    ...rows.map((r) => {
      const ws = r.warnings ?? [];
      const nums = [
        ...ws
          .slice(0, MAX_WARNINGS_IN_CELL)
          .map((w) => `⚠️ ${cell(w)}`)
          .concat(
            ws.length > MAX_WARNINGS_IN_CELL
              ? [`⚠️ … and ${String(ws.length - MAX_WARNINGS_IN_CELL)} more`]
              : [],
          ),
        ...Object.entries(r.metrics).map(([k, v]) => `\`${k}\` ${cell(v)}`),
      ].join('<br>');
      const mark =
        r.status === 'passed'
          ? ws.length
            ? `⚠️ passed, ${String(ws.length)} speed warning(s)`
            : '✅ passed'
          : r.status === 'skipped'
            ? '⏭️ skipped'
            : `❌ ${r.status}`;
      return `| ${cell(`${r.file}: ${r.title}`)} | ${mark} | ${(r.durationMs / 1000).toFixed(1)} s | ${nums || '—'} |`;
    }),
    '',
    failed.length ? `❌ ${String(failed.length)} scenario(s) failed.` : '✅ All scenarios passed.',
    ...(warned.length
      ? [`⚠️ ${String(warned.length)} scenario(s) passed with speed warnings (D-93).`]
      : []),
    '',
  ];
  return lines.join('\n');
}

/** One GitHub warning annotation per scenario with speed warnings (D-93). */
export function perfWarnings(rows: readonly PerfRow[]): string[] {
  return rows
    .filter((r) => r.status === 'passed' && r.warnings?.length)
    .map((r) => {
      const ws = r.warnings ?? [];
      const more = ws.length > 3 ? `; … and ${String(ws.length - 3)} more (job summary)` : '';
      return githubWarning(
        'Speed warning (D-93)',
        `${r.file}: ${r.title}: ${ws.slice(0, 3).join('; ')}${more}`,
      );
    });
}

function main(argv: string[]): void {
  const flag = (name: string): string | undefined => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const input =
    argv.find((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--')) ??
    'test-results/perf.json';
  if (!existsSync(input)) {
    console.error(`No Playwright JSON report at ${input}.`);
    process.exit(1);
  }
  const rows = perfRows(JSON.parse(readFileSync(input, 'utf8')) as PwReport);
  const md = renderPerfMarkdown(rows, speedFactor());
  console.log(md);
  if (process.env.GITHUB_ACTIONS) for (const w of perfWarnings(rows)) console.log(w);
  const json = flag('--json');
  if (json) writeFileSync(json, `${JSON.stringify(rows, null, 2)}\n`);
  const markdown = flag('--markdown');
  if (markdown) writeFileSync(markdown, md);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) appendFileSync(summary, md);
}

if (import.meta.url === `file://${process.argv[1] ?? ''}`) main(process.argv.slice(2));
