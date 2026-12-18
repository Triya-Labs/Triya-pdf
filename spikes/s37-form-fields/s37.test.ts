// Spike S37 (M16-02, D-96): the pure parts M16-09 and M16-10 build on (the
// fixed script table and its readers, the button actions, the picture fit),
// and the owner pack read back after Triya PDF's own Ctrl+S.
import { describe, expect, it } from 'vitest';
import { D, N, PdfRef, S, type PdfValue } from '../../src/model/pdf/objects.ts';
import { actionDict, readAction, type ButtonAction } from './actions.ts';
import { fit } from './appearance.ts';
import {
  DATE_FORMATS,
  IMAGE_PICK,
  classify,
  dateScripts,
  formatDate,
  formatTokens,
  isImageMarker,
  readDateMarker,
} from './markers.ts';

const resolve = (v: PdfValue | undefined) => Promise.resolve(v);
const page = (i: number) => ({ ref: new PdfRef(10 + i), top: 841.89 });
const pageIndex = (r: PdfRef) => r.num - 10;

describe('S37 date markers', () => {
  it('writes the two fixed scripts for each of the four formats and reads them back', () => {
    for (const f of DATE_FORMATS) {
      const s = dateScripts(f.id);
      expect(s.format).toBe(`AFDate_FormatEx("${f.pattern}");`);
      expect(readDateMarker(s.format)).toBe(f.pattern);
      expect(readDateMarker(s.keystroke)).toBe(f.pattern);
      expect(formatDate(2026, 12, 18, f.pattern)).toBe(f.sample);
    }
  });

  it('reads date fields made elsewhere, and leaves formats with a time as text fields', () => {
    expect(readDateMarker('AFDate_FormatEx("m/d/yy");')).toBe('m/d/yy');
    expect(readDateMarker('AFDate_Format(10);')).toBe('mmm d, yyyy');
    expect(formatTokens('mmm d, yyyy')).not.toBeNull();
    expect(formatTokens('m/d/yy h:MM tt')).toBeNull();
    expect(readDateMarker('AFNumber_Format(2, 0, 0, 0, "", true);')).toBeNull();
  });

  it('counts only the exact fixed strings as ours', () => {
    expect(classify(dateScripts('iso').format, 'F')).toBe('date-format');
    expect(classify(dateScripts('iso').format, 'K')).toBe('other');
    expect(classify('AFDate_FormatEx("yy");', 'F')).toBe('other');
    expect(classify(IMAGE_PICK, 'A')).toBe('image-pick');
    expect(classify('app.alert(1); event.target.buttonImportIcon();', 'A')).toBe('other');
    expect(isImageMarker('event.target.buttonImportIcon( )')).toBe(true);
  });
});

describe('S37 button actions', () => {
  it('writes and reads back the four actions', async () => {
    const all: ButtonAction[] = [
      { kind: 'reset' },
      { kind: 'goto', page: 1 },
      { kind: 'uri', uri: 'https://example.com/' },
      { kind: 'print' },
    ];
    for (const a of all) {
      const d = actionDict(a, page);
      const read = await readAction(D({ A: d }), resolve, pageIndex);
      expect(read.action).toEqual(a);
      expect(read.from).toBe('A');
    }
  });

  it('reads a mouse-up action, ignores a chained one, and does nothing for scripts', async () => {
    const up = D({
      AA: D({ U: D({ S: N('Named'), N: N('Print'), Next: D({ S: N('JavaScript') }) }) }),
    });
    expect(await readAction(up, resolve, pageIndex)).toEqual({
      action: { kind: 'print' },
      from: 'AA/U',
      ignored: ['Next'],
    });
    const js = D({ A: D({ S: N('JavaScript'), JS: S('this.print();') }) });
    expect((await readAction(js, resolve, pageIndex)).action).toEqual({ kind: 'none' });
    const named = D({ A: D({ S: N('Named'), N: N('NextPage') }) });
    expect((await readAction(named, resolve, pageIndex)).action).toEqual({ kind: 'none' });
  });

  it('opens web links only', () => {
    expect(() => actionDict({ kind: 'uri', uri: 'file:///etc/passwd' }, page)).toThrow();
  });
});

describe('S37 picture fit', () => {
  it('keeps proportions, centres, and fills the box on one side', () => {
    const wide = fit(160, 160, 480, 320);
    expect(wide.x).toBe(0);
    expect(wide.w).toBe(160);
    expect(wide.h).toBeCloseTo(320 / 3, 9);
    expect(wide.y).toBeCloseTo(160 / 6, 9);
    const tall = fit(100, 200, 240, 240);
    expect(tall).toEqual({ x: 0, y: 50, w: 100, h: 100 });
  });
});

describe('S37 owner pack, written and saved by Triya PDF', () => {
  it('reads back every new kind and holds no script but the fixed ones', async () => {
    const { engine } = await import('../s34-measure-markups/engine.ts');
    const pack = await import('./pack.ts');
    const { readFields } = await import('./readback.ts');
    const e = await engine();
    const kinds: Record<string, string> = {};
    for (const build of [pack.packButtons, pack.packImages, pack.packDates, pack.packSignatures]) {
      const p = await build(e);
      const r = await readFields(p.bytes);
      for (const f of r.fields) kinds[f.name] = f.kind;
      expect(r.scripts.filter((s) => s.kind === 'other')).toEqual([]);
    }
    expect(kinds).toMatchObject({
      ResetForm: 'button',
      Photo2: 'image',
      Date4: 'date',
      Signature3: 'signature',
    });
  }, 60_000);
});
