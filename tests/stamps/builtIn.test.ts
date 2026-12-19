// M16-14 (D-98, plan §14 and "Built-in stamps"): the 85 built-in stamps in
// eight sets, the review status stamp made from a scheme's code (what the CRS
// reads from it is what M3-14 wrote), and the gallery's model (recent,
// favourites, filter). Every built-in stamp is drawn with the shipped fonts
// in every UI language and stays inside its border.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  builtInKey,
  cleanKeys,
  filterStamps,
  keyKind,
  RECENT_MAX,
  statusKey,
  toggledFavourite,
  withRecent,
} from '../../src/features/stamps/gallery/galleryModel';
import { t, type MessageKey } from '../../src/i18n';
import { pseudoLocalize } from '../../src/i18n/pseudo';
import { stampText } from '../../src/model/stamp';
import {
  BUILT_IN_SETS,
  BUILT_IN_STAMPS,
  builtInDesign,
  MEANING,
  SET_NAMES,
  statusDesign,
  withStatusLine,
  type Translate,
} from '../../src/model/stamps/builtIn';
import {
  borderWidths,
  contentsOf,
  designFrom,
  MAX_WIDTH,
  subjectOf,
} from '../../src/model/stamps/design';
import { stampEntryFromPdf, stampEntryToPdf } from '../../src/model/stamps/triyaData';
import { blanksOf, fill, tokensOf, type Values } from '../../src/model/stamps/values';
import { FaceStore } from '../../src/workers/render/commentFonts/faces';
import { drawStamp } from '../../src/workers/render/stamps/stampDraw';

const en: Translate = (k) => t(k);
/** The UI languages: English, and the pseudo-locale that stands for a longer one (§8.2). */
const LANGUAGES: [string, Translate][] = [
  ['en', en],
  ['pseudo', (k: MessageKey) => pseudoLocalize(t(k))],
];

describe('built-in stamps', () => {
  it('has 85 stamps in eight sets, each with its own id and words', () => {
    expect(BUILT_IN_STAMPS).toHaveLength(85);
    expect(BUILT_IN_SETS.map((s) => BUILT_IN_STAMPS.filter((b) => b.set === s).length)).toEqual([
      18, 21, 7, 5, 10, 8, 8, 8,
    ]);
    expect(new Set(BUILT_IN_STAMPS.map((b) => b.id)).size).toBe(85);
    for (const set of BUILT_IN_SETS) expect(en(SET_NAMES[set])).not.toBe('');
    for (const b of BUILT_IN_STAMPS) expect(b.id.startsWith(`${b.set}.`)).toBe(true);
  });

  it('gives every stamp one look and a colour by its meaning, as a design the file can keep', () => {
    for (const b of BUILT_IN_STAMPS) {
      const d = builtInDesign(b, en);
      expect(d.shape).toBe('rounded');
      expect(d.color).toBe(MEANING[b.meaning]);
      expect(designFrom(d), b.id).toEqual(d);
    }
    const by = (id: string) => {
      const b = BUILT_IN_STAMPS.find((x) => x.id === id);
      if (!b) throw new Error(id);
      return builtInDesign(b, en);
    };
    expect(by('standard.approved')).toMatchObject({ title: 'Approved', symbol: 'tick' });
    expect(by('standard.rejected').color).toBe(MEANING.refuse);
    expect(by('engineering.hold').color).toBe(MEANING.caution);
    // Values and blanks as the plan lists them.
    expect(tokensOf(by('signoff.preparedBy'))).toEqual(['name', 'date']);
    expect(tokensOf(by('signoff.receivedBy'))).toEqual(['name', 'date', 'time']);
    expect(blanksOf(by('signoff.three'))).toEqual(['Prepared by', 'Checked by', 'Approved by']);
    expect(blanksOf(by('qaqc.ncrRaised'))).toEqual(['NCR no.']);
    expect(blanksOf(by('piping.tieIn'))).toEqual(['Tie-in no.']);
    expect(tokensOf(by('dated.revised'))).toEqual(['date', 'rev']);
    expect(tokensOf(by('piping.hydrotest'))).toEqual(['date']);
    expect(by('dated.date').title).toBe('');
    expect(subjectOf(by('dated.date'), 'Date')).toBe('Date');
  });
});

describe('review status stamp (D-23)', () => {
  const code = { code: 'RR', label: 'Revise & Resubmit', color: '#a15c07' };
  const values: Values = { name: 'Ana de Vries', date: '28 Sep 2026', docNo: 'P-1001', rev: 'C' };

  it('writes the words the CRS has read since M3-14', () => {
    const was = stampText({
      code: code.code,
      label: code.label,
      reviewer: 'Ana de Vries',
      date: '28 Sep 2026',
      docNo: 'P-1001',
      rev: 'C',
    });
    const d = statusDesign(code);
    expect(contentsOf(fill(d, values))).toBe(was.contents);
    expect(subjectOf(d, 'Stamp')).toBe(was.subject);
    expect(d.color).toBe(code.color);
  });

  it('leaves out a number or revision the document does not have', () => {
    const noRev = withStatusLine(statusDesign(code), { docNo: true, rev: false });
    expect(contentsOf(fill(noRev, values))).toBe(
      stampText({
        ...code,
        reviewer: 'Ana de Vries',
        date: '28 Sep 2026',
        docNo: 'P-1001',
        rev: '',
      }).contents,
    );
    const none = withStatusLine(statusDesign(code), { docNo: false, rev: false });
    expect(none.values).toBeUndefined();
    expect(contentsOf(fill(none, values))).toBe('RR Revise & Resubmit\nAna de Vries · 28 Sep 2026');
  });

  it('is still a status stamp after a save and reopen', () => {
    const entry = {
      template: statusDesign(code),
      values,
      rect: [0, 0, 10, 10] as [number, number, number, number],
    };
    expect(stampEntryFromPdf(stampEntryToPdf(entry))?.template.status).toBe(true);
  });
});

describe('gallery model', () => {
  it('keeps the last eight stamps used, newest first, once each', () => {
    let r: string[] = [];
    for (let i = 0; i < 10; i++) r = withRecent(r, `k${String(i)}`);
    expect(r).toHaveLength(RECENT_MAX);
    expect(r[0]).toBe('k9');
    expect(withRecent(r, 'k5').slice(0, 2)).toEqual(['k5', 'k9']);
    expect(withRecent(r, 'k5')).toHaveLength(RECENT_MAX);
  });

  it('adds and removes a favourite, and reads stored keys safely', () => {
    expect(toggledFavourite(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggledFavourite(['a', 'b'], 'a')).toEqual(['b']);
    expect(cleanKeys(['a', 3, 'a', '', 'b'], 8)).toEqual(['a', 'b']);
    expect(cleanKeys('nope', 8)).toEqual([]);
  });

  it('tells a built-in, a status code and a My stamp apart by key', () => {
    expect(keyKind(builtInKey('standard.approved'))).toEqual({
      kind: 'builtIn',
      id: 'standard.approved',
    });
    expect(keyKind(statusKey('AP'))).toEqual({ kind: 'status', code: 'AP' });
    expect(keyKind('stamp-abc-1')).toEqual({ kind: 'my', id: 'stamp-abc-1' });
  });

  it('filters by the words of a stamp name or its set, as Tell Me does', () => {
    const stamps = BUILT_IN_STAMPS.map((b) => ({
      key: builtInKey(b.id),
      name: en(b.words),
      setName: en(SET_NAMES[b.set]),
    }));
    expect(filterStamps(stamps, '')).toHaveLength(85);
    expect(filterStamps(stamps, 'issued constr').map((s) => s.name)).toEqual([
      'Issued for Construction',
    ]);
    // The whole name first, then names that start with it, then the rest.
    expect(
      filterStamps(stamps, 'approved')
        .map((s) => s.name)
        .slice(0, 3),
    ).toEqual(['Approved', 'Approved as Noted', 'Approved by']);
    expect(filterStamps(stamps, 'qa').map((s) => s.name)).toHaveLength(10);
    expect(filterStamps(stamps, 'zzz')).toEqual([]);
  });
});

describe('every built-in stamp, drawn with the shipped fonts', () => {
  const require = createRequire(import.meta.url);
  const VENDOR = fileURLToPath(new URL('../../vendor/fonts/files/', import.meta.url));
  let faces: FaceStore;
  beforeAll(() => {
    faces = new FaceStore({
      harfbuzz: () => import('harfbuzzjs'),
      subsetWasm: () =>
        Promise.resolve(readFileSync(require.resolve('harfbuzzjs/dist/harfbuzz-subset.wasm'))),
      fontFile: (file) => Promise.resolve(new Uint8Array(readFileSync(join(VENDOR, file)))),
    });
  });

  /** Values as long as real ones, so a line of values is as wide as it gets. */
  const SAMPLE: Values = {
    date: '28 Sep 2026',
    time: '14:05',
    name: 'Alexandra van der Merwe',
    rev: 'C2',
  };

  it.each(LANGUAGES)('stays inside its border in %s', async (_lang, tr) => {
    for (const b of BUILT_IN_STAMPS) {
      const d = builtInDesign(b, tr);
      const v: Values = { ...SAMPLE };
      for (const blank of blanksOf(d)) v[blank] = 'TP-2026-0147';
      const { laid } = await drawStamp(faces, fill(d, v));
      const room = borderWidths(d.border).outer;
      const [x0, y0, x1, y1] = laid.frame;
      for (const text of laid.texts) {
        expect(text.x, `${b.id}: ${text.text}`).toBeGreaterThanOrEqual(x0 + room);
        expect(text.x + text.width, `${b.id}: ${text.text}`).toBeLessThanOrEqual(x1 - room);
        expect(text.y, b.id).toBeGreaterThan(y0 + room);
        expect(text.y + text.size * 0.7, b.id).toBeLessThan(y1 - room);
      }
      if (laid.symbol) {
        expect(laid.symbol.x, b.id).toBeGreaterThanOrEqual(x0 + room);
        expect(laid.symbol.y, b.id).toBeGreaterThanOrEqual(y0 + room);
      }
      // Words shrink before a stamp grows past its widest (a sign-off table is as wide as its header).
      if (d.layout !== 'signoff') expect(laid.width, b.id).toBeLessThanOrEqual(MAX_WIDTH + 1);
    }
  });
});
