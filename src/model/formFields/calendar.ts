// The date field's calendar (M16-10, D-96, owner Q7), pure: a month laid out
// in whole weeks from the locale's first day of the week, and the moves its
// keys make (the grid pattern of WAI-ARIA's date picker dialog: arrows by day
// and week, Page Up / Page Down by month, with Shift by year, Home and End to
// the start and end of the week). Names and the first day come from `Intl` in
// the UI (rule 11).
import { daysInMonth, type YMD } from './markers';

export { daysInMonth, type YMD } from './markers';

/** The day of the week, 0 Sunday … 6 Saturday. */
const weekday = (d: YMD): number => new Date(Date.UTC(d.y, d.m - 1, d.d)).getUTCDay();

/** The date `n` days on (or back). */
export function addDays(d: YMD, n: number): YMD {
  const t = new Date(Date.UTC(d.y, d.m - 1, d.d + n));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

/** The same day `n` months on (or back), or the month's last day when it has fewer. */
export function addMonths(d: YMD, n: number): YMD {
  const index = d.y * 12 + (d.m - 1) + n;
  const y = Math.floor(index / 12);
  const m = index - y * 12 + 1;
  return { y, m, d: Math.min(d.d, daysInMonth(y, m)) };
}

export const sameDay = (a: YMD | null, b: YMD | null): boolean =>
  !!a && !!b && a.y === b.y && a.m === b.m && a.d === b.d;

/** Today in the user's time zone. */
export const today = (now = new Date()): YMD => ({
  y: now.getFullYear(),
  m: now.getMonth() + 1,
  d: now.getDate(),
});

/**
 * Month `m` of year `y` in whole weeks (rows of seven days) starting on
 * `firstDay` (0 Sunday … 6 Saturday), with the days of the months around it
 * filling the first and last week.
 */
export function monthGrid(y: number, m: number, firstDay: number): YMD[][] {
  const first = { y, m, d: 1 };
  const lead = (weekday(first) - firstDay + 7) % 7;
  const count = Math.ceil((lead + daysInMonth(y, m)) / 7) * 7;
  const start = addDays(first, -lead);
  const weeks: YMD[][] = [];
  for (let i = 0; i < count; i++) {
    if (i % 7 === 0) weeks.push([]);
    weeks[weeks.length - 1]?.push(addDays(start, i));
  }
  return weeks;
}

/** Where a key moves the focused day (null: the key doesn't move it). */
export function moveDate(d: YMD, key: string, firstDay: number, shift = false): YMD | null {
  switch (key) {
    case 'ArrowLeft':
      return addDays(d, -1);
    case 'ArrowRight':
      return addDays(d, 1);
    case 'ArrowUp':
      return addDays(d, -7);
    case 'ArrowDown':
      return addDays(d, 7);
    case 'PageUp':
      return addMonths(d, shift ? -12 : -1);
    case 'PageDown':
      return addMonths(d, shift ? 12 : 1);
    case 'Home':
      return addDays(d, -((weekday(d) - firstDay + 7) % 7));
    case 'End':
      return addDays(d, 6 - ((weekday(d) - firstDay + 7) % 7));
    default:
      return null;
  }
}
