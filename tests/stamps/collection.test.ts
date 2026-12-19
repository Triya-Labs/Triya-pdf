// Stamp collection files and picture stamps (M16-15, D-98;
// docs/formats/triya-stamps-v1.md): written, read back as data and checked.
import { describe, expect, it } from 'vitest';
import type { StampDesign } from '../../src/model/stamps/design';
import {
  collectionFrom,
  collectionText,
  myStampFrom,
  type CollectionStamp,
} from '../../src/model/stamps/myStamps';
import { fromBase64, pictureFrom, sniffPicture, toBase64 } from '../../src/model/stamps/picture';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const JPG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 9, 9]);
const design: StampDesign = {
  layout: 'word',
  title: 'Checked',
  values: '{name} · {date}',
  shape: 'rounded',
  border: 'single',
  color: '#0000c0',
  titleFont: 'inter',
  bodyFont: 'barlowcondensed',
};

const stamps: CollectionStamp[] = [
  { name: 'Checked', design },
  { name: 'Site seal', picture: { type: 'png', data: PNG.buffer, width: 120, height: 120 } },
];

describe('picture stamps', () => {
  it('reads a picture by its own bytes, never by its claimed type', () => {
    expect(sniffPicture(PNG)).toBe('png');
    expect(sniffPicture(JPG)).toBe('jpeg');
    expect(sniffPicture(new TextEncoder().encode('%PDF-1.7\n'))).toBe('pdf');
    expect(sniffPicture(new TextEncoder().encode('<svg onload="x()">'))).toBeNull();
    expect(pictureFrom({ type: 'jpeg', data: PNG.buffer, width: 10, height: 10 })).toBeNull();
    expect(pictureFrom({ type: 'png', data: PNG.buffer, width: 0, height: 10 })).toBeNull();
    expect(pictureFrom({ type: 'png', data: PNG.buffer, width: 10, height: 10 })?.type).toBe('png');
  });

  it('keeps a picture stamp with its name as its words, and its set', () => {
    const s = myStampFrom({
      id: 'p1',
      name: 'Site {seal}',
      picture: { type: 'png', data: PNG.buffer, width: 90, height: 60 },
      set: 'Site office',
    });
    expect(s?.picture?.width).toBe(90);
    expect(s?.design.title).toBe('Site seal');
    expect(s?.set).toBe('Site office');
    // A record whose picture is not a picture is not a stamp.
    expect(
      myStampFrom({ id: 'p2', name: 'x', picture: { type: 'png', data: JPG.buffer } }),
    ).toBeNull();
  });
});

describe('collection files', () => {
  it('round-trips designs and pictures', () => {
    const text = collectionText('Site office', stamps, new Date('2026-12-19T08:00:00Z'));
    const r = collectionFrom(JSON.parse(text));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.collection.name).toBe('Site office');
    expect(r.collection.skipped).toBe(0);
    expect(r.collection.stamps[0]).toEqual({ name: 'Checked', design });
    const pic = r.collection.stamps[1]?.picture;
    expect(pic?.type).toBe('png');
    expect(new Uint8Array(pic?.data ?? new ArrayBuffer(0))).toEqual(PNG);
  });

  it('refuses what is not a collection or a version it does not know', () => {
    expect(collectionFrom({ stamps: [] })).toEqual({ ok: false, problem: 'notCollection' });
    expect(collectionFrom('triya-stamps')).toEqual({ ok: false, problem: 'notCollection' });
    expect(collectionFrom({ format: 'triya-stamps', version: 2, stamps: [] })).toEqual({
      ok: false,
      problem: 'version',
    });
    expect(collectionFrom({ format: 'triya-stamps', version: 1, stamps: [] })).toEqual({
      ok: false,
      problem: 'empty',
    });
  });

  it('leaves out entries that are not stamps, and drops what a design may not carry', () => {
    const r = collectionFrom({
      format: 'triya-stamps',
      version: 1,
      name: 'Mixed\u0007 set',
      stamps: [
        { name: 'Status', design: { ...design, status: true, script: 'x()' } },
        { name: 'No design' },
        { name: 'Not a picture', picture: { type: 'png', width: 5, height: 5, data: 'AAAA' } },
        { name: 'Wrong type', picture: { type: 'pdf', width: 5, height: 5, data: toBase64(PNG) } },
        { design },
      ],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.collection.stamps).toHaveLength(1);
    expect(r.collection.skipped).toBe(4);
    expect(r.collection.stamps[0]?.design).toEqual(design);
    expect(r.collection.stamps[0]?.design).not.toHaveProperty('status');
    expect(r.collection.stamps[0]?.design).not.toHaveProperty('script');
  });

  it('reads base64 within its limit only', () => {
    expect(fromBase64(toBase64(PNG), 100)).toEqual(PNG);
    expect(fromBase64(toBase64(PNG), 4)).toBeNull();
    expect(fromBase64('not base64!', 100)).toBeNull();
  });
});
