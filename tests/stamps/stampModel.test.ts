// M16-13 (D-98): the stamp model's pure parts: the three layouts, the live
// values and their formats, named blanks, the Triya data entry and My stamps
// records.
import { describe, expect, it } from 'vitest';
import {
  contentsOf,
  designFrom,
  iconName,
  layOut,
  MAX_WIDTH,
  MIN_TITLE,
  newDesign,
  SIZES,
  subjectOf,
  type Measure,
  type StampDesign,
} from '../../src/model/stamps/design';
import {
  collectionText,
  myStampFrom,
  uniqueStampName,
  type MyStamp,
} from '../../src/model/stamps/myStamps';
import { dragBox, onPage, redrawnBox } from '../../src/model/stamps/place';
import { readStamps, stampEntryFromPdf, stampEntryToPdf } from '../../src/model/stamps/triyaData';
import {
  blanksOf,
  fill,
  liveValues,
  needsDocValues,
  stampDate,
  stampTime,
  tokensOf,
  type LiveContext,
} from '../../src/model/stamps/values';

/** A stand-in for HarfBuzz: every glyph 0.6 em wide. */
const measure: Measure = (text, _role, size) => ({
  width: 0.6 * size * Array.from(text).length,
  ascent: 0.93 * size,
  descent: 0.24 * size,
  cap: 0.73 * size,
});

const base: StampDesign = {
  layout: 'word',
  title: 'Approved',
  shape: 'rounded',
  border: 'single',
  color: '#008000',
  titleFont: 'inter',
  bodyFont: 'barlowcondensed',
};

const inside = (l: ReturnType<typeof layOut>): void => {
  for (const t of l.texts) {
    expect(t.x).toBeGreaterThanOrEqual(l.frame[0]);
    expect(t.x + t.width).toBeLessThanOrEqual(l.frame[2] + 1e-6);
    expect(t.y).toBeGreaterThan(l.frame[1]);
    expect(t.y).toBeLessThan(l.frame[3]);
  }
};

describe('stamp layouts', () => {
  it('lays a word stamp out around its words, title first, symbol beside it', () => {
    const l = layOut({ ...base, symbol: 'tick', values: 'S. Patil · 18 Dec 2026' }, measure);
    expect(l.texts.map((t) => [t.role, t.text])).toEqual([
      ['title', 'APPROVED'],
      ['values', 'S. Patil · 18 Dec 2026'],
    ]);
    expect(l.texts[0]?.size).toBe(SIZES.title);
    expect(l.symbol?.name).toBe('tick');
    expect(l.symbol && l.symbol.x + l.symbol.size).toBeLessThanOrEqual(l.texts[0]?.x ?? 0);
    inside(l);
  });

  it('shrinks a long title before the stamp grows past its widest', () => {
    const l = layOut({ ...base, title: 'Issued for construction, phase two east' }, measure);
    expect(l.texts[0]?.size).toBeLessThan(SIZES.title);
    expect(l.texts[0]?.size).toBeGreaterThanOrEqual(MIN_TITLE);
    expect(l.width).toBeLessThanOrEqual(MAX_WIDTH + 1e-6);
    inside(l);
  });

  it('lays a sign-off out as a table: a row per label, filled values in dark ink, blanks empty', () => {
    const l = layOut(
      {
        ...base,
        layout: 'signoff',
        title: 'Checked by',
        rows: [
          { label: 'Name', cells: ['S. Patil'] },
          { label: 'Date', cells: ['18 Dec 2026'] },
          { label: 'Signature', cells: [''] },
        ],
      },
      measure,
    );
    expect(l.texts.filter((t) => t.role === 'label').map((t) => t.text)).toEqual([
      'Name',
      'Date',
      'Signature',
    ]);
    expect(l.texts.filter((t) => t.ink === 'dark').map((t) => t.text)).toEqual([
      'S. Patil',
      '18 Dec 2026',
    ]);
    // A hairline under the header, one between rows, and the label column's edge per row.
    expect(l.rules.length).toBe(1 + 2 + 3);
    inside(l);
  });

  it('keeps a sign-off to four rows', () => {
    const rows = Array.from({ length: 6 }, (_, i) => ({ label: `R${String(i)}`, cells: ['x'] }));
    const l = layOut({ ...base, layout: 'signoff', title: 'Sign', rows }, measure);
    expect(l.texts.filter((t) => t.role === 'label')).toHaveLength(4);
  });

  it('lays a date stamp out with its caption above and the time below', () => {
    const l = layOut(
      { ...base, layout: 'date', title: 'Received', date: '18 Dec 2026', time: '14:05' },
      measure,
    );
    expect(l.texts.map((t) => [t.role, t.text])).toEqual([
      ['caption', 'RECEIVED'],
      ['title', '18 DEC 2026'],
      ['values', '14:05'],
    ]);
    expect(l.texts[1]?.size).toBe(SIZES.date);
    inside(l);
  });

  it('draws an oval larger than a rectangle around the same words', () => {
    const rect = layOut({ ...base, shape: 'rectangle' }, measure);
    const oval = layOut({ ...base, shape: 'oval' }, measure);
    expect(oval.width / rect.width).toBeCloseTo(Math.SQRT2, 5);
    expect(oval.height / rect.height).toBeCloseTo(Math.SQRT2, 5);
    inside(oval);
  });

  it('gives a heavy or double border more room than a single one', () => {
    const single = layOut(base, measure);
    expect(layOut({ ...base, border: 'heavy' }, measure).width).toBeGreaterThan(single.width);
    expect(layOut({ ...base, border: 'double' }, measure).width).toBeGreaterThan(single.width);
  });
});

describe('words for other readers', () => {
  it('lists the words line by line in /Contents, a sign-off as label: value', () => {
    expect(contentsOf({ ...base, values: 'S. Patil · 18 Dec 2026' })).toBe(
      'APPROVED\nS. Patil · 18 Dec 2026',
    );
    expect(
      contentsOf({
        ...base,
        layout: 'signoff',
        title: 'Checked by',
        rows: [
          { label: 'Name', cells: ['S. Patil'] },
          { label: 'Signature', cells: [''] },
        ],
      }),
    ).toBe('CHECKED BY\nName: S. Patil\nSignature');
  });

  it('takes /Subj from the template title and /Name as one ASCII name', () => {
    expect(subjectOf({ ...base, title: 'Issued for construction' }, 'Stamp')).toBe(
      'Issued for construction',
    );
    expect(subjectOf({ ...base, layout: 'date', title: '', date: '{date}' }, 'Date')).toBe('Date');
    expect(iconName('Issued for construction')).toBe('IssuedForConstruction');
    expect(iconName('Not approved')).toBe('NotApproved');
    expect(iconName('प्राप्त')).toBe('Stamp');
  });
});

describe('live values and blanks', () => {
  const ctx: LiveContext = {
    now: new Date(2026, 11, 8, 14, 5),
    profile: { name: 'S. Patil', initials: 'SP', company: 'Acme Engineering' },
    file: 'P-101 Ground floor.pdf',
    sheet: { number: 'P-101', title: 'Ground floor piping' },
    docNo: 'DOC-0042',
    rev: 'C',
  };

  it('writes the date and time in the formats a design chooses', () => {
    expect(stampDate(ctx.now)).toBe('08 Dec 2026');
    expect(stampDate(ctx.now, 'iso')).toBe('2026-12-08');
    expect(stampDate(ctx.now, 'dmy')).toBe('08/12/2026');
    expect(stampDate(ctx.now, 'mdy')).toBe('12/08/2026');
    expect(stampTime(ctx.now)).toBe('14:05');
    expect(stampTime(ctx.now, '12h')).toBe('2:05 PM');
    expect(stampTime(new Date(2026, 0, 1, 0, 30), '12h')).toBe('12:30 AM');
  });

  it('fills the live values a template uses, and asks for its named blanks', () => {
    const t: StampDesign = {
      ...base,
      title: 'Reviewed',
      subtitle: '{file} · sheet {sheet}',
      values: '{initials} · {date} · {Transmittal no.}',
    };
    expect(tokensOf(t)).toEqual(['file', 'sheet', 'initials', 'date', 'Transmittal no.']);
    expect(blanksOf(t)).toEqual(['Transmittal no.']);
    expect(needsDocValues(t)).toBe(false);
    expect(needsDocValues({ ...t, values: '{docNo} rev {rev}' })).toBe(true);
    const v = { ...liveValues(t, ctx), 'Transmittal no.': 'TR-118' };
    const f = fill(t, v);
    expect(f.subtitle).toBe('P-101 Ground floor · sheet P-101');
    expect(f.values).toBe('SP · 08 Dec 2026 · TR-118');
  });

  it('drops a line whose values were left blank, and dangling separators', () => {
    const t: StampDesign = { ...base, subtitle: '{Remarks}', values: '{name} · {Checked by}' };
    const f = fill(t, { name: 'S. Patil' });
    expect(f.subtitle).toBeUndefined();
    expect(f.values).toBe('S. Patil');
  });

  it('keeps a sign-off cell left blank as a space to write in', () => {
    const t = newDesign('signoff', {
      title: 'Checked by',
      dateCaption: 'Date',
      name: 'Name',
      date: 'Date',
    });
    const f = fill({ ...t, rows: [...(t.rows ?? []), { label: 'Signature', cells: [''] }] }, {});
    expect(f.rows?.map((r) => r.cells)).toEqual([[''], [''], ['']]);
  });
});

describe('Triya data and My stamps', () => {
  const template: StampDesign = {
    ...base,
    layout: 'signoff',
    title: 'Checked by',
    symbol: 'tick',
    rows: [
      { label: 'Name', cells: ['{name}'] },
      { label: 'Date', cells: ['{date}'] },
    ],
    dateFormat: 'iso',
  };

  it('writes an entry and reads it back the same, values in any script', () => {
    const values = { name: 'शुभम पाटिल', date: '2026-12-18' };
    const json = stampEntryToPdf({ template, values, rect: [10, 20, 160.12345, 80] });
    const back = stampEntryFromPdf(json);
    expect(back?.template).toEqual(template);
    expect(back?.values).toEqual(values);
    expect(back?.rect).toEqual([10, 20, 160.123, 80]);
    const pieceInfo = {
      dict: { TriyaPDF: { dict: { Private: { dict: { V: 1, Stamps: { dict: { s1: json } } } } } } },
    };
    expect([...readStamps(pieceInfo).keys()]).toEqual(['s1']);
  });

  it('refuses an entry it cannot draw', () => {
    expect(stampEntryFromPdf({ dict: { V: 2 } })).toBeNull();
    expect(
      stampEntryFromPdf({ dict: { V: 1, L: { name: 'Canvas' }, Tt: { text: 'x' } } }),
    ).toBeNull();
  });

  it('checks a stored record field by field', () => {
    const ok = myStampFrom({
      id: 'a',
      name: '  Checked\nby  ',
      design: { ...template, color: '#00FF00', titleFont: 'not-a-font', extra: 1 },
      blanks: { Unknown: 'x' },
      created: 1,
      modified: 2,
    });
    expect(ok?.name).toBe('Checked by');
    expect(ok?.design.color).toBe('#00ff00');
    expect(ok?.design.titleFont).toBe('inter');
    expect(ok?.blanks).toEqual({});
    expect(myStampFrom({ id: 'b', name: 'x', design: { layout: 'free' } })).toBeNull();
    expect(designFrom({ ...base, title: 'x'.repeat(200) })?.title).toHaveLength(80);
  });

  it('numbers a name already in use, and exports designs without the blanks', () => {
    expect(uniqueStampName('Checked', ['checked', 'Checked (2)'])).toBe('Checked (3)');
    const text = collectionText(
      'Site office',
      [
        {
          id: 'a',
          name: 'Checked',
          design: template,
          blanks: { 'NCR no.': '17' },
          created: 0,
          modified: 0,
        } as MyStamp,
      ],
      new Date('2026-12-18T10:00:00Z'),
    );
    const file = JSON.parse(text) as { format: string; version: number; stamps: unknown[] };
    expect(file.format).toBe('triya-stamps');
    expect(file.version).toBe(1);
    expect(file.stamps).toEqual([{ name: 'Checked', design: template }]);
    expect(text).not.toContain('NCR');
  });
});

describe('placing (M16-13)', () => {
  it('keeps a drag’s proportions, and a value change keeps the reader’s top-left corner and scale', () => {
    const page = { width: 595, height: 842 };
    // Dragged up and left from (300, 300): the box ends at the press, 3 : 1.
    const drag = dragBox({ x: 300, y: 300 }, { x: 150, y: 290 }, 3, page);
    expect(drag).toEqual({ origin: { x: 150, y: 250 }, size: { width: 150, height: 50 } });
    // Drawn at 1.5 × (150 × 50 of a 100 × 33.3 design); the words grow to 120 × 40.
    const now = { origin: { x: 100, y: 200 }, size: { width: 150, height: 50 } };
    expect(redrawnBox(now, { width: 100, height: 100 / 3 }, { width: 120, height: 40 }, 0)).toEqual(
      {
        origin: { x: 100, y: 200 },
        size: { width: 180, height: 60 },
      },
    );
    // On a page turned 90°: the box lies across and its bottom-left (shown top-left) stays.
    const across = { origin: { x: 100, y: 200 }, size: { width: 50, height: 150 } };
    const r = redrawnBox(across, { width: 100, height: 100 / 3 }, { width: 120, height: 40 }, 1);
    expect(r.size).toEqual({ width: 60, height: 180 });
    expect(r.origin.x).toBe(100);
    expect(r.origin.y + r.size.height).toBe(350);
    expect(onPage({ width: 120, height: 40 }, 3)).toEqual({ width: 40, height: 120 });
  });
});
