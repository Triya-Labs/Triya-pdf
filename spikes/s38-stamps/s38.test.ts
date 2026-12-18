// Spike S38 (M16-03, D-98): the pure parts M16-13…M16-15 build on (the stamp
// layouts, live values, icon names, placing on turned and cropped sheets,
// Arrange with pop-ups, the Triya data), and the owner pack read back after
// Triya PDF's own Ctrl+S.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { N, S, type PdfDict, type PdfValue } from '../../src/model/pdf/objects.ts';
import {
  fill,
  iconName,
  layOut,
  MAX_WIDTH,
  MIN_TITLE,
  SIZES,
  tokensOf,
  type Measure,
  type StampDesign,
} from './design.ts';
import { anchoredRect, mm, toUser, type Box } from './geometry.ts';
import { plan, type Entry } from './order.ts';
import { readBack } from './readback.ts';
import { readStamps, withStamps, type StampEntry } from './triyaData.ts';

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
  color: '#15803d',
  titleFont: 'inter',
  bodyFont: 'barlowcondensed',
};

describe('S38 stamp layouts', () => {
  it('sizes a word stamp around its words, the title at full size', () => {
    const l = layOut({ ...base, symbol: 'tick', values: 'S. Patil · 18 Dec 2026' }, measure);
    const title = l.texts.find((t) => t.role === 'title');
    expect(title?.size).toBe(SIZES.title);
    expect(l.texts.map((t) => t.role)).toEqual(['title', 'values']);
    expect(l.symbol?.name).toBe('tick');
    expect(l.width).toBeLessThan(MAX_WIDTH);
    // Every line inside the frame.
    for (const t of l.texts) {
      expect(t.x).toBeGreaterThanOrEqual(l.frame[0]);
      expect(t.x + t.width).toBeLessThanOrEqual(l.frame[2]);
    }
  });

  it('shrinks a long title to fit the widest stamp before it grows past it', () => {
    const l = layOut({ ...base, title: 'Issued for Construction Phase 2' }, measure);
    const title = l.texts[0];
    expect(title?.size).toBeLessThan(SIZES.title);
    expect(title?.size).toBeGreaterThanOrEqual(MIN_TITLE);
    expect(l.width).toBeLessThanOrEqual(MAX_WIDTH + 0.01);
  });

  it('draws an oval around the same words larger than a rectangle', () => {
    const rect = layOut({ ...base, shape: 'rectangle' }, measure);
    const oval = layOut({ ...base, shape: 'oval' }, measure);
    expect(oval.width / rect.width).toBeCloseTo(Math.SQRT2, 1);
    expect(oval.height / rect.height).toBeCloseTo(Math.SQRT2, 1);
  });

  it('lays a sign-off block out as a table, one row per name', () => {
    const rows = [
      { label: 'Name', cells: ['S. Patil'] },
      { label: 'Date', cells: ['18 Dec 2026'] },
      { label: 'Signature', cells: [''] },
    ];
    const two = layOut(
      { ...base, layout: 'signoff', title: 'Checked by', rows: rows.slice(0, 2) },
      measure,
    );
    const three = layOut({ ...base, layout: 'signoff', title: 'Checked by', rows }, measure);
    expect(three.height).toBeGreaterThan(two.height);
    expect(three.rules.length).toBeGreaterThan(two.rules.length);
    // The filled-in values in dark ink, the labels in the stamp's colour.
    expect(three.texts.find((t) => t.text === 'S. Patil')?.ink).toBe('dark');
    expect(three.texts.find((t) => t.text === 'Name')?.ink).toBe('stamp');
  });

  it('puts the date big in a date stamp, the caption and time small', () => {
    const l = layOut(
      { ...base, layout: 'date', title: 'Received', date: '18 Dec 2026', time: '15:00' },
      measure,
    );
    const big = l.texts.reduce((a, t) => (t.size > a.size ? t : a));
    expect(big.text.toUpperCase()).toBe('18 DEC 2026');
    expect(l.texts).toHaveLength(3);
  });
});

describe('S38 live values', () => {
  const ifc: StampDesign = {
    ...base,
    title: 'Issued for Construction',
    subtitle: 'Rev {revision} · {date}',
  };

  it('lists the tokens a stamp asks for when it is placed, blanks included', () => {
    expect(tokensOf(ifc)).toEqual(['revision', 'date']);
    const pca: StampDesign = {
      ...base,
      layout: 'signoff',
      rows: [{ label: 'Prepared', cells: ['{Prepared by}', '{date}'] }],
    };
    expect(tokensOf(pca)).toEqual(['Prepared by', 'date']);
  });

  it('fills the values in, and drops a line whose values were left empty', () => {
    expect(fill(ifc, { revision: 'C', date: '18 Dec 2026' }).subtitle).toBe('Rev C · 18 Dec 2026');
    const approved = { ...base, values: '{reviewer} · {date}' };
    expect(fill(approved, { reviewer: '', date: '18 Dec 2026' }).values).toBe('18 Dec 2026');
    expect(fill(approved, {}).values).toBeUndefined();
  });

  it('names the icon after the words, standard names kept', () => {
    expect(iconName(ifc)).toBe('IssuedForConstruction');
    expect(iconName({ ...base, title: 'For comment' })).toBe('ForComment');
    expect(iconName({ ...base, title: 'Not approved' })).toBe('NotApproved');
    expect(iconName({ ...base, layout: 'date', title: '' })).toBe('Date');
    expect(iconName({ ...base, title: 'निरीक्षण' })).toBe('Stamp');
  });
});

describe('S38 placing on pages', () => {
  const A3 = { w: 1190.55, h: 841.89 };
  const view = (r: Box) => r.map((v) => Math.round(v * 10) / 10);

  it('puts a stamp above the title block, the same place as shown on every sheet', () => {
    const flat = anchoredRect(
      { crop: [0, 0, A3.w, A3.h], rotate: 0 },
      300,
      48,
      'bottom-right',
      mm(12),
      mm(66),
    );
    expect(view(flat)).toEqual(view([A3.w - mm(12) - 300, mm(66), A3.w - mm(12), mm(66) + 48]));
    // Portrait media turned 90 degrees: shown like the landscape sheet, the box turned with it.
    const turned = anchoredRect(
      { crop: [0, 0, A3.h, A3.w], rotate: 90 },
      300,
      48,
      'bottom-right',
      mm(12),
      mm(66),
    );
    expect(turned[2] - turned[0]).toBeCloseTo(48);
    expect(turned[3] - turned[1]).toBeCloseTo(300);
    // Its displayed top left (x 12 mm + 300 from the right, y 66 mm + 48 from the bottom).
    const [ux, uy] = toUser(
      { crop: [0, 0, A3.h, A3.w], rotate: 90 },
      A3.w - mm(12) - 300,
      A3.h - mm(66) - 48,
    );
    expect(ux).toBeCloseTo(turned[0]);
    expect(uy).toBeCloseTo(turned[1]);
    // A crop box moves the stamp with the sheet's visible edge.
    const cropped = anchoredRect(
      { crop: [40, 30, A3.w - 25, A3.h - 40], rotate: 0 },
      300,
      48,
      'bottom-right',
      mm(12),
      mm(66),
    );
    expect(cropped[2]).toBeCloseTo(A3.w - 25 - mm(12));
    expect(cropped[1]).toBeCloseTo(30 + mm(66));
  });
});

describe('S38 Arrange', () => {
  // Bottom to top as drawn; the note's pop-up right after it.
  const page: Entry[] = [
    { id: 'sq', subtype: 5 },
    { id: 'st', subtype: 13 },
    { id: 'ink', subtype: 15 },
    { id: 'ft', subtype: 3 },
    { id: 'ci', subtype: 6 },
    { id: 'note', subtype: 1 },
    { id: 'pop', subtype: 16, parent: 'note' },
  ];
  const run = (order: Entry[], id: string, how: Parameters<typeof plan>[2]): string[] => {
    const p = plan(order, id, how);
    if (!p) return order.map((x) => x.id);
    const rest = order.filter((_, i) => !p.move.includes(i));
    const moved = p.move.flatMap((i) => order[i] ?? []);
    const next = [...rest.slice(0, p.to), ...moved, ...rest.slice(p.to)];
    order.splice(0, order.length, ...next);
    return next.map((x) => x.id);
  };

  it('brings to front, sends to back and steps one markup, the pop-up going with its note', () => {
    const o = [...page];
    expect(run(o, 'sq', 'front')).toEqual(['st', 'ink', 'ft', 'ci', 'note', 'pop', 'sq']);
    expect(plan(o, 'st', 'back')).toBeNull();
    expect(run(o, 'note', 'back')).toEqual(['note', 'pop', 'st', 'ink', 'ft', 'ci', 'sq']);
    expect(run(o, 'ci', 'backward')).toEqual(['note', 'pop', 'st', 'ink', 'ci', 'ft', 'sq']);
    expect(run(o, 'ink', 'forward')).toEqual(['note', 'pop', 'st', 'ci', 'ink', 'ft', 'sq']);
    // Forward past the note steps past its pop-up too.
    expect(run(o, 'note', 'forward')).toEqual(['st', 'note', 'pop', 'ci', 'ink', 'ft', 'sq']);
    expect(plan(o, 'sq', 'front')).toBeNull();
  });
});

describe('S38 Triya data', () => {
  const entry: StampEntry = {
    template: {
      ...base,
      layout: 'signoff',
      title: 'Checked by',
      rows: [{ label: 'नाम', cells: ['{Checked by}'] }],
    },
    values: { 'Checked by': 'S. Patil', date: '18 Dec 2026' },
    rect: [48, 600, 220, 680],
  };

  it('keeps the design and values by /NM in the page data, beside the measurements', () => {
    const items: PdfDict = new Map<string, PdfValue>([['m-1', S('measure entry')]]);
    const old: PdfDict = new Map<string, PdfValue>([
      [
        'TriyaPDF',
        new Map<string, PdfValue>([['Private', new Map<string, PdfValue>([['Items', items]])]]),
      ],
      ['OtherApp', new Map<string, PdfValue>([['Private', N('Kept')]])],
    ]);
    const pi = withStamps(old, new Map([['s-1', entry]]), 'D:20261218093000Z');
    const back = readStamps(pi).get('s-1');
    expect(back).toEqual(entry);
    const priv = (pi.get('TriyaPDF') as PdfDict).get('Private') as PdfDict;
    expect(priv.get('Items')).toBe(items);
    expect(pi.has('OtherApp')).toBe(true);
  });
});

describe('S38 owner pack, as Triya PDF saved it', () => {
  const file = (name: string) =>
    new Uint8Array(
      readFileSync(new URL(`../../Synthetic PDF Corpus/stamps/interop/${name}`, import.meta.url)),
    );

  it('S38_1: every stamp has its words, icon name and Triya data; one font object per face', async () => {
    const f = await readBack(file('S38_1_stamps.pdf'));
    expect(f.stamps).toHaveLength(16);
    for (const s of f.stamps) {
      expect(s.name).not.toBe('Custom');
      expect(s.subj).toBeTruthy();
      expect(s.contents).toBeTruthy();
      expect(s.triya?.rectMatches).toBe(true);
    }
    expect(Object.values(f.fontFiles).every((n) => n === 1)).toBe(true);
    const changed = f.stamps.filter((s) => s.page === 1);
    expect(changed.map((s) => s.triya?.values.reviewer)).toEqual([
      'R. Mehta',
      'R. Mehta',
      'R. Mehta',
    ]);
  });

  it('S38_2: the PNG keeps its soft mask; the PDF page and the vector area stay vector', async () => {
    const f = await readBack(file('S38_2_picture_stamps.pdf'));
    const by = (id: string) => f.stamps.find((s) => s.nm === id);
    expect(by('s38-2-png')?.softMask).toBe(true);
    expect(by('s38-2-jpg')?.picture).toBe(true);
    expect(by('s38-2-pdf')?.picture).toBe(false);
    expect(by('s38-2-area-pdf')?.picture).toBe(false);
  });

  it('S38_3: 60 sheets, upright on turned sheets, the moved and changed ones read back', async () => {
    const f = await readBack(file('S38_3_sixty_sheets.pdf'));
    expect(f.stamps).toHaveLength(60);
    expect(f.stamps.find((s) => s.page === 30)?.matrix).toEqual([0, 1, -1, 0, 0, 0]);
    expect(f.stamps.find((s) => s.page === 6)?.triya?.values.revision).toBe('D');
    expect(f.stamps.every((s) => s.triya?.rectMatches && s.name === 'IssuedForConstruction')).toBe(
      true,
    );
  });

  it('S38_4: page 2 saved in its Arrange order, the pop-up right after its note', async () => {
    const f = await readBack(file('S38_4_markup_order.pdf'));
    const order = f.markups
      .filter((m) => m.page === 1)
      .map((m) => (m.subtype === 'Popup' ? 'popup' : (m.nm ?? '').replace('s38-4-2-', '')));
    expect(order).toEqual(['note', 'popup', 'st', 'ci', 'ink', 'ft', 'sq']);
  });
});
