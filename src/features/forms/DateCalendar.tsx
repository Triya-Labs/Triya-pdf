// The date field's calendar (M16-10, D-96, owner Q7): Triya's own, not the
// browser's date input, so it looks and works the same everywhere and from
// the keyboard (rule 12). A month grid in the pattern of WAI-ARIA's date
// picker dialog: arrows move by day and week, Page Up / Page Down by month
// (with Shift by year), Home / End to the start and end of the week, Enter
// or Space picks, Esc closes. Month and weekday names and the first day of
// the week come from `Intl` for the user's locale (rule 11). Pure moves in
// model/formFields/calendar.ts.
import { ChevronLeft20Regular } from '@fluentui/react-icons/svg/chevron-left';
import { ChevronRight20Regular } from '@fluentui/react-icons/svg/chevron-right';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { format } from '../../i18n';
import {
  addMonths,
  monthGrid,
  moveDate,
  sameDay,
  today,
  type YMD,
} from '../../model/formFields/calendar';
import { Button, IconButton } from '../../ui/components';

/** The locale's first day of the week, 0 Sunday … 6 Saturday (Monday when unknown). */
function firstDayOf(locale: string): number {
  try {
    const l = new Intl.Locale(locale) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
      weekInfo?: { firstDay: number };
    };
    const day = l.getWeekInfo?.().firstDay ?? l.weekInfo?.firstDay ?? 1;
    return day % 7;
  } catch {
    return 1;
  }
}

/** The focused day (the grid's one tab stop). */
export const FOCUSED_DAY = '[role="gridcell"][tabindex="0"]'; // i18n-ignore: a CSS selector

const utc = (d: YMD): Date => new Date(Date.UTC(d.y, d.m - 1, d.d));
const keyOf = (d: YMD): string => `${String(d.y)}-${String(d.m)}-${String(d.d)}`;

interface Names {
  month: Intl.DateTimeFormat;
  full: Intl.DateTimeFormat;
  weekdayShort: Intl.DateTimeFormat;
  weekdayLong: Intl.DateTimeFormat;
}

function namesFor(locale: string): Names {
  const utcZone = { timeZone: 'UTC' } as const;
  return {
    month: new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', ...utcZone }),
    full: new Intl.DateTimeFormat(locale, { dateStyle: 'full', ...utcZone }),
    weekdayShort: new Intl.DateTimeFormat(locale, { weekday: 'short', ...utcZone }),
    weekdayLong: new Intl.DateTimeFormat(locale, { weekday: 'long', ...utcZone }),
  };
}

export function DateCalendar({
  value,
  onPick,
}: {
  /** The field's date (null: empty or unreadable; the calendar opens on today). */
  value: YMD | null;
  onPick: (d: YMD) => void;
}) {
  const { t } = useTranslation();
  const ids = useId();
  const locale = format.locale;
  const names = useMemo(() => namesFor(locale), [locale]);
  const firstDay = useMemo(() => firstDayOf(locale), [locale]);
  const now = today();
  const [focus, setFocus] = useState<YMD>(value ?? now);
  const grid = useRef<HTMLDivElement>(null);
  // Focus follows the focused day once it is drawn, when a key moved it.
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    grid.current?.querySelector<HTMLElement>(FOCUSED_DAY)?.focus();
  }, [focus]);

  const weeks = monthGrid(focus.y, focus.m, firstDay);
  const heading = names.month.format(utc({ y: focus.y, m: focus.m, d: 1 }));
  const days = weeks[0] ?? [];

  const onKey = (e: KeyboardEvent<HTMLDivElement>, d: YMD): void => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onPick(d);
      return;
    }
    const next = moveDate(focus, e.key, firstDay, e.shiftKey);
    if (!next) return;
    e.preventDefault();
    moved.current = true;
    setFocus(next);
  };

  const month = (n: number): void => {
    setFocus((f) => addMonths(f, n));
  };

  return (
    <div className="form-calendar-body" data-testid="date-calendar">
      <div className="form-calendar-head">
        <IconButton
          label={t('forms.date.previousMonth')}
          icon={<ChevronLeft20Regular />}
          size="small"
          onClick={() => {
            month(-1);
          }}
        />
        <p id={`${ids}-month`} className="form-calendar-month" aria-live="polite">
          {heading}
        </p>
        <IconButton
          label={t('forms.date.nextMonth')}
          icon={<ChevronRight20Regular />}
          size="small"
          onClick={() => {
            month(1);
          }}
        />
      </div>
      <div ref={grid} role="grid" className="form-calendar-grid" aria-labelledby={`${ids}-month`}>
        <div role="row" className="form-calendar-row">
          {days.map((d) => (
            <span
              key={keyOf(d)}
              role="columnheader"
              className="form-calendar-weekday"
              aria-label={names.weekdayLong.format(utc(d))}
            >
              {names.weekdayShort.format(utc(d))}
            </span>
          ))}
        </div>
        {weeks.map((week) => (
          <div role="row" key={keyOf(week[0] ?? focus)} className="form-calendar-row">
            {week.map((d) => {
              const focused = sameDay(d, focus);
              const outside = d.m !== focus.m;
              return (
                <div
                  key={keyOf(d)}
                  role="gridcell"
                  tabIndex={focused ? 0 : -1}
                  aria-selected={sameDay(d, value)}
                  aria-label={names.full.format(utc(d))}
                  aria-current={sameDay(d, now) ? 'date' : undefined}
                  data-date={keyOf(d)}
                  data-outside={outside || undefined}
                  className="form-calendar-day"
                  onClick={() => {
                    onPick(d);
                  }}
                  onKeyDown={(e) => {
                    onKey(e, d);
                  }}
                >
                  {format.number(d.d, 0)}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <div className="form-calendar-foot">
        <Button
          size="small"
          label={t('forms.date.today')}
          onClick={() => {
            onPick(now);
          }}
        />
      </div>
    </div>
  );
}
