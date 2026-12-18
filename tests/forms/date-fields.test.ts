// Date fields (M16-10, D-96, ADR-039 Amendment 1 decisions 4 and 6, owner Q7):
// the four formats, a typed date read against its field's format, the pattern
// reader for fields made elsewhere, and the calendar's month grid and keys.
// Pure: no engine, no DOM.
import { describe, expect, it } from 'vitest';
import {
  dateFormatOf,
  formatDate,
  formatTokens,
  parseDate,
  readDateMarker,
} from '../../src/model/formFields/markers';
import { daysInMonth, monthGrid, moveDate } from '../../src/model/formFields/calendar';

describe('the four date formats', () => {
  it('write a date as the field stores it', () => {
    expect(formatDate(2026, 12, 18, 'yyyy-mm-dd')).toBe('2026-12-18');
    expect(formatDate(2026, 3, 5, 'dd/mm/yyyy')).toBe('05/03/2026');
    expect(formatDate(2026, 3, 5, 'mm/dd/yyyy')).toBe('03/05/2026');
    expect(formatDate(2026, 3, 5, 'dd mmm yyyy')).toBe('05 Mar 2026');
  });

  it('name the four ids, and nothing else', () => {
    expect(dateFormatOf('dd/mm/yyyy')).toBe('dmy');
    expect(dateFormatOf('dd mmm yyyy')).toBe('dmony');
    expect(dateFormatOf('mmmm d, yyyy')).toBeNull();
  });
});

describe('a typed date', () => {
  it('is read in its field’s format, with or without leading zeros and with any separator', () => {
    expect(parseDate('18/12/2026', 'dd/mm/yyyy')).toEqual({ y: 2026, m: 12, d: 18 });
    expect(parseDate('5/3/2026', 'dd/mm/yyyy')).toEqual({ y: 2026, m: 3, d: 5 });
    expect(parseDate('5-3-2026', 'dd/mm/yyyy')).toEqual({ y: 2026, m: 3, d: 5 });
    expect(parseDate(' 12/18/2026 ', 'mm/dd/yyyy')).toEqual({ y: 2026, m: 12, d: 18 });
    expect(parseDate('2026-12-18', 'yyyy-mm-dd')).toEqual({ y: 2026, m: 12, d: 18 });
    expect(parseDate('20261218', 'yyyy-mm-dd')).toEqual({ y: 2026, m: 12, d: 18 });
  });

  it('takes month names in English, short or long, in any case', () => {
    expect(parseDate('18 Dec 2026', 'dd mmm yyyy')).toEqual({ y: 2026, m: 12, d: 18 });
    expect(parseDate('18 december 2026', 'dd mmm yyyy')).toEqual({ y: 2026, m: 12, d: 18 });
    expect(parseDate('1 SEPT 2026', 'dd mmm yyyy')).toEqual({ y: 2026, m: 9, d: 1 });
    // A month number in a month-name format is still a month.
    expect(parseDate('18 12 2026', 'dd mmm yyyy')).toEqual({ y: 2026, m: 12, d: 18 });
  });

  it('reads a two-digit year in the window other readers use', () => {
    expect(parseDate('18/12/26', 'dd/mm/yyyy')).toEqual({ y: 2026, m: 12, d: 18 });
    expect(parseDate('18/12/87', 'dd/mm/yyyy')).toEqual({ y: 1987, m: 12, d: 18 });
  });

  it('refuses what is not a date in the format', () => {
    expect(parseDate('31/02/2026', 'dd/mm/yyyy')).toBeNull(); // no 31 February
    expect(parseDate('29/02/2027', 'dd/mm/yyyy')).toBeNull();
    expect(parseDate('29/02/2028', 'dd/mm/yyyy')).toEqual({ y: 2028, m: 2, d: 29 });
    expect(parseDate('12/18/2026', 'dd/mm/yyyy')).toBeNull(); // month 18
    expect(parseDate('18/12', 'dd/mm/yyyy')).toBeNull();
    expect(parseDate('18/12/2026/1', 'dd/mm/yyyy')).toBeNull();
    expect(parseDate('next Friday', 'dd/mm/yyyy')).toBeNull();
    expect(parseDate('18 Dex 2026', 'dd mmm yyyy')).toBeNull();
    expect(parseDate('', 'dd/mm/yyyy')).toBeNull();
    expect(parseDate('18/12/2026', 'm/d/yy h:MM tt')).toBeNull(); // a time: not a date field
  });

  it('is written back in the format (the stored value)', () => {
    const d = parseDate('5-3-26', 'dd/mm/yyyy');
    expect(d && formatDate(d.y, d.m, d.d, 'dd/mm/yyyy')).toBe('05/03/2026');
  });
});

describe('date fields made elsewhere', () => {
  it('are read by the pattern their scripts name', () => {
    expect(readDateMarker('AFDate_FormatEx("dd mmm yyyy");')).toBe('dd mmm yyyy');
    expect(readDateMarker('AFDate_KeystrokeEx("mmmm d, yyyy")')).toBe('mmmm d, yyyy');
    expect(readDateMarker('AFDate_Format(10);')).toBe('mmm d, yyyy');
    expect(readDateMarker('app.alert("hi");')).toBeNull();
    // A readable pattern works the same way; one with a time stays a text field.
    expect(formatTokens('mmmm d, yyyy')).not.toBeNull();
    expect(parseDate('December 18, 2026', 'mmmm d, yyyy')).toEqual({ y: 2026, m: 12, d: 18 });
    expect(formatDate(2026, 12, 18, 'mmmm d, yyyy')).toBe('December 18, 2026');
    expect(formatTokens('m/d/yy h:MM tt')).toBeNull();
  });
});

describe('the calendar', () => {
  it('lays a month out in weeks from the locale’s first day', () => {
    // December 2026 starts on a Tuesday.
    const monday = monthGrid(2026, 12, 1);
    expect(monday[0]?.[0]).toEqual({ y: 2026, m: 11, d: 30 });
    expect(monday[0]?.[1]).toEqual({ y: 2026, m: 12, d: 1 });
    const sunday = monthGrid(2026, 12, 0);
    expect(sunday[0]?.[2]).toEqual({ y: 2026, m: 12, d: 1 });
    // Whole weeks, and every day of the month once.
    for (const grid of [monday, sunday]) {
      expect(grid.every((w) => w.length === 7)).toBe(true);
      const inMonth = grid.flat().filter((c) => c.m === 12);
      expect(inMonth.map((c) => c.d)).toEqual(Array.from({ length: 31 }, (_, i) => i + 1));
    }
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(daysInMonth(2100, 2)).toBe(28);
  });

  it('moves by day, week, month and year as the keys do', () => {
    const d = { y: 2026, m: 1, d: 31 };
    expect(moveDate(d, 'ArrowRight', 1)).toEqual({ y: 2026, m: 2, d: 1 });
    expect(moveDate(d, 'ArrowUp', 1)).toEqual({ y: 2026, m: 1, d: 24 });
    // A month on from 31 January is the last day of February.
    expect(moveDate(d, 'PageDown', 1)).toEqual({ y: 2026, m: 2, d: 28 });
    expect(moveDate(d, 'PageDown', 1, true)).toEqual({ y: 2027, m: 1, d: 31 });
    expect(moveDate({ y: 2026, m: 3, d: 1 }, 'ArrowLeft', 1)).toEqual({ y: 2026, m: 2, d: 28 });
    // Home and End: the start and end of the week (Wednesday 16 December 2026).
    expect(moveDate({ y: 2026, m: 12, d: 16 }, 'Home', 1)).toEqual({ y: 2026, m: 12, d: 14 });
    expect(moveDate({ y: 2026, m: 12, d: 16 }, 'End', 0)).toEqual({ y: 2026, m: 12, d: 19 });
    expect(moveDate(d, 'Enter', 1)).toBeNull();
  });
});
