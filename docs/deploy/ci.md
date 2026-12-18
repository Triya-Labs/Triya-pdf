# CI (GitHub Actions)

`.github/workflows/ci.yml` is the gate for every pull request. The Cloudflare
"Workers Builds" check only builds the preview and does not gate merges.

## What runs when

| Event                                                   | Jobs                                                                                         | Wall time |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------- | --------- |
| Pull request (code)                                     | Checks · smoke flows + perf smoke · axe on two runners (offline on the second), side by side | ~9 min    |
| Pull request, every file Markdown or under `docs/`      | Checks only                                                                                  | ~7 min    |
| Pull request with the `full-e2e` label                  | Checks · full e2e in 3 shards · accessibility · offline + perf + acceptance                  | ~13 min   |
| Push to `main`, weekly (Monday 02:23 UTC), Run workflow | Same as `full-e2e`                                                                           | ~13 min   |

"CI result" runs last on every event and fails when any other job failed or was
cancelled (a job the event skips counts as passed). It is the one check to read.

Shared set-up for the Playwright jobs is in `.github/actions/setup-e2e`
(Node, `npm ci`, Chromium with its files cached per `package-lock.json`, qpdf).

The checks job (Node, `npm ci`, qpdf, typecheck, lint, format, unit tests, licenses, build,
the built-file checks) is the shared action `.github/actions/checks`. The Release workflow
runs the same action, so the two cannot drift apart (M16-01, D-93: the release of
2026-12-18 failed because its lint step lacked the heap CI gives it). Change a check there,
once.

The scheduled run is weekly since 1.3.0 (D-93), early on Monday. Run it by hand any time:
Actions → CI → **Run workflow** on `main`.

## Speed checks on GitHub's runners (D-93)

GitHub's runners are slower than the reference machine of §12, and their speed varies from
run to run. So CI sets one named factor, `CI_SPEED_FACTOR: '3'` (top of `ci.yml`), and the
speed checks read it through `scripts/speed.ts`:

| Check                                                                               | Within the target | Over it, within 3× | Past 3×   |
| ----------------------------------------------------------------------------------- | ----------------- | ------------------ | --------- |
| Long-task guard (`e2e/support/fixtures.ts`): main-thread tasks after boot, ≤ 100 ms | passes            | passes, warning    | fails     |
| Time targets inside tests (`expectWithinTarget`, `e2e/support/speed.ts`)            | passes            | passes, warning    | fails     |
| The acceptance table (`scripts/acceptance.ts`)                                      | ✅ met            | ⚠️ warning         | ❌ missed |

Every value is reported: a warning is a run annotation ("Speed warning (D-93)" or
"Acceptance warning (D-93)") and a row in the job summary, with the number, the target and
the ceiling. Off CI the factor is 1, so `npm run perf` on a developer machine and the
owner's reference machine keep the §12 targets exactly. Rule 1 does not change: a
main-thread task over 100 ms is still a bug. A warning that repeats goes on issue #59 and
gets fixed.

Relative checks (a value against a baseline measured in the same run) and limits that are
already wide hard ceilings (tile p95 < 400 ms while indexing) stay plain `expect`s.

## Two pull requests at once

- Each PR has its own concurrency group: a new commit cancels only that PR's older
  run. Runs on `main` are never cancelled; a second merge waits for the first
  merge's run.
- A PR run tests the PR merged onto `main` **as it was when the run started**. When
  another PR merges first, that green result is stale. Before squash merging,
  compare the run's base with `main`: if `main` has moved, update the branch from
  `main` (rebase, or GitHub's "Update branch"), fix any conflict, and wait for a new
  green run.
- A PR with a merge conflict gets **no** CI run at all (GitHub has no merge commit to test), so
  a push that shows no new run usually means `main` moved and conflicts: merge `main` in first.
  `docs/PROGRESS.md` conflicts often; keep both entries.
- Add `full-e2e` to a PR that changes risky shared code (engine, workers, save
  path, viewer).
- Perf flakes on `main` are logged on issue #59 and do not block PRs. Since D-93 a slow runner
  gives warnings, not failures; a failure past the 3× ceiling is a real slowdown to look at.
