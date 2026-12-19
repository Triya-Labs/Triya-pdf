import { PdfAnnotationSubtype as S, type PdfAnnotationObject } from '@embedpdf/models';
import { describe, expect, it } from 'vitest';
import { jsonPieces } from '../../src/features/annotate/export/annotationData';
import { parseAnnotationJson } from '../../src/features/annotate/transfer/jsonImport';
import {
  layerPath,
  layersForExport,
  placeEntry,
  scalesToAdd,
  type V3Triya,
} from '../../src/features/annotate/transfer/jsonV3';
import {
  addLayer,
  placeByPath,
  setLocked,
  type MarkupLayerTree,
} from '../../src/model/markupLayers';
import type { PdfJson } from '../../src/model/pdf/wire';
import { viewportToPdf } from '../../src/model/scale';
import { newDesign } from '../../src/model/stamps/design';
import { stampEntryFromPdf, stampEntryToPdf } from '../../src/model/stamps/triyaData';

// M15-15 (ADR-036 Amendment 3): JSON v3 carries what Triya PDF keeps beside
// the markups — Triya data, original authors, layers, page scales — and reads
// it back strictly; the import's plan finds or makes layers by name, moves an
// entry with a markup placed on another page box, and adds only the scales a
// page lacks.

const rect = { origin: { x: 10, y: 20 }, size: { width: 30, height: 40 } };
const a = (o: Partial<PdfAnnotationObject> & { id: string; type: S }) =>
  ({ pageIndex: 0, rect, author: 'Ana', ...o }) as PdfAnnotationObject;

// A Volume (polygon) with a reply, a Count (stamp) from a file without /NM,
// and a Triya stamp (M16-13) with its design and values.
const doc = [
  a({ id: 'vol', type: S.POLYGON, contents: '17.69 m³' }),
  a({ id: 'r1', type: S.TEXT, inReplyToId: 'vol', author: 'Bo', contents: 'Check depth' }),
  a({ id: 'obj-7', type: S.STAMP, pageIndex: 1, author: 'Cy' }),
  a({ id: 'st', type: S.STAMP, contents: 'CHECKED\nAna · 18 Dec 2026' }),
];
const checked = newDesign('word', {
  title: 'CHECKED',
  dateCaption: 'RECEIVED',
  name: 'Name',
  date: 'Date',
});
const stampEntry = stampEntryToPdf({
  template: checked,
  values: { name: 'Ana', date: '2026-12-18' },
  rect: [10, 732, 40, 772],
});

const volume: PdfJson = {
  dict: {
    T: { name: 'Volume' },
    Dp: [250, { text: 'mm' }],
    Ho: [[1, 1, 5, 1, 5, 5]],
    F: { text: 'fp-vol' },
  },
};
const count: PdfJson = {
  dict: {
    T: { name: 'Count' },
    G: { text: 'Door' },
    N: 7,
    P: [100, 200],
    Rc: [90, 190, 110, 210],
    F: { text: 'fp-count' },
  },
};
const scale = { paper: 1, real: 100, unit: 'mm' as const, precision: 0 };
const pageVp = viewportToPdf({ name: 'Page', bbox: [0, 0, 612, 792], scale });

function tree(): MarkupLayerTree {
  let t: MarkupLayerTree = { layers: [], removed: [] };
  const site = addLayer(t, 'Site');
  t = site.tree;
  const doors = addLayer(t, 'Doors', { parent: site.key });
  t = setLocked(doors.tree, doors.key, true);
  t = addLayer(t, 'Unused').tree;
  return t;
}

describe('JSON v3 writer and reader', () => {
  it('round-trips Triya data, authors, layers, scales and the ids the copies carry', () => {
    const t = tree();
    const { layers, index } = layersForExport(t, ['new2']);
    // The layer used and the one it sits under, in panel order; "Unused" is left out.
    expect(layers).toEqual([
      { name: 'Site', parent: null, on: true, locked: false },
      { name: 'Doors', parent: 0, on: true, locked: true },
    ]);
    const triya: Record<string, V3Triya> = {
      vol: { author: 'Ana', data: volume, layer: index.get('new2') ?? -1 },
      r1: { author: 'Bo' },
      'obj-7': { author: 'Cy (original)', data: count },
      st: { author: 'Ana', stamp: stampEntry },
    };
    const json = [
      ...jsonPieces(
        doc,
        { name: 'plan.pdf', pages: 2, exported: new Date('2026-11-30T00:00:00Z') },
        {},
        () => null,
        { base64: 'JVBERi0xLjcK', pages: [0, 1] },
        1,
        {
          layers,
          scales: [{ page: 1, vp: [pageVp] }],
          // A markup without /NM got one in the comments PDF.
          idOf: (id) => (id === 'obj-7' ? '6f1c0f52-0d4a-4c1b-9c7e-111111111111' : id),
          triyaOf: (x) => triya[x.id] ?? null,
        },
      ),
    ].join('');
    const raw = JSON.parse(json) as { version: number; scales: { page: number }[] };
    expect(raw.version).toBe(3);
    expect(raw.scales[0]?.page).toBe(2);

    const r = parseAnnotationJson(json);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const byId = (id: string) => r.doc.records.find((x) => x.annotation.id === id);
    const [v, c, st] = [byId('vol'), byId('6f1c0f52-0d4a-4c1b-9c7e-111111111111'), byId('st')];
    expect(v?.triya).toEqual(triya.vol);
    expect(v?.replies[0]?.triya).toEqual({ author: 'Bo' });
    expect(c?.id).toBe('6f1c0f52-0d4a-4c1b-9c7e-111111111111');
    expect(c?.annotation.id).toBe(c?.id);
    expect(c?.triya).toEqual(triya['obj-7']);
    expect(st?.triya).toEqual(triya.st);
    expect(stampEntryFromPdf(st?.triya?.stamp)?.template).toEqual(checked);
    expect(r.doc.v3).toEqual({ layers, scales: [{ page: 1, vp: [pageVp] }] });
    expect(r.doc.pdf?.pages).toEqual([0, 1]);
  });

  it('refuses damaged v3 parts; v2 files carry none', () => {
    const base = {
      format: 'pdftools-annotations',
      version: 3,
      exported: '2026-11-30T00:00:00.000Z',
      document: { name: 'a.pdf', pages: 1 },
    };
    const rec = (triya: unknown) => ({
      page: 1,
      id: 'c1',
      type: 'square',
      author: 'Ana',
      replies: [],
      states: [],
      annotation: { type: 5, rect },
      triya,
    });
    const layers = [{ name: 'Site', parent: null, on: true, locked: false }];
    const bad = [
      { layers: [{ name: 'A', parent: 0, on: true, locked: false }] }, // its own parent
      { layers: [{ name: ' ', parent: null, on: true, locked: false }] },
      { layers, annotations: [rec({ layer: 1 })] }, // no such layer
      { layers, annotations: [rec({ data: { dict: { P: { ref: [4, 0] } } } })] }, // a reference
      { layers, annotations: [rec({ author: 7 })] },
      { layers, annotations: [rec({ stamp: 'CHECKED' })] },
      { scales: [{ page: 0, vp: [] }] },
      { scales: [{ page: 1, vp: [[1, 2]] }] },
    ];
    for (const b of bad)
      expect(parseAnnotationJson(JSON.stringify({ annotations: [], ...base, ...b })).ok).toBe(
        false,
      );
    const v2 = parseAnnotationJson(
      JSON.stringify({ ...base, version: 2, annotations: [rec({ layer: 9 })] }),
    );
    expect(v2.ok && v2.doc.v3 === null && v2.doc.records[0]?.triya === undefined).toBe(true);
  });
});

describe('JSON v3 import plan', () => {
  it('finds layers by name and makes the missing ones with the file state', () => {
    const file = [
      { name: 'Site', parent: null, on: false, locked: false },
      { name: 'Doors', parent: 0, on: true, locked: true, print: 'never' as const },
    ];
    // The target has "site" already (shown): it is found and keeps its own state.
    const target = addLayer({ layers: [], removed: [] }, 'site');
    const r = placeByPath(target.tree, layerPath(file, 1));
    const doors = r?.tree.layers.find((l) => l.key === r.key);
    expect(doors).toMatchObject({
      name: 'Doors',
      parent: target.key,
      locked: true,
      print: 'never',
    });
    expect(r?.tree.layers.find((l) => l.key === target.key)?.on).toBe(true);
    // The same path again finds both.
    expect(r && placeByPath(r.tree, layerPath(file, 1))?.key).toBe(r?.key);
  });

  it('moves a measurement entry with its markup onto another page box', () => {
    const placed = placeEntry(count, [1, 0, 0, 1, 20, -10], 'fp-new') as {
      dict: Record<string, PdfJson>;
    };
    expect(placed.dict.P).toEqual([120, 190]);
    expect(placed.dict.Rc).toEqual([110, 180, 130, 200]);
    expect(placed.dict.F).toEqual({ text: 'fp-new' });
    expect(placed.dict.G).toEqual({ text: 'Door' });
    const holes = placeEntry(volume, [1, 0, 0, 1, 2, 3], 'fp') as { dict: Record<string, PdfJson> };
    expect(holes.dict.Ho).toEqual([[3, 4, 7, 4, 7, 8]]);
  });

  it('adds the scales a page lacks and never changes one it has', () => {
    const box: [number, number, number, number] = [0, 0, 612, 792];
    const detail = viewportToPdf({ name: 'Detail A', bbox: [50, 50, 200, 200], scale });
    // A page without scales gets both.
    expect(scalesToAdd([], [pageVp, detail], box)).toEqual({ list: [pageVp, detail], kept: 0 });
    // The same scale already there: nothing to add.
    expect(scalesToAdd([pageVp], [pageVp], box)).toEqual({ list: null, kept: 0 });
    // Another scale on the page: kept, and counted; the missing detail is still added.
    const other = viewportToPdf({ name: 'Page', bbox: box, scale: { ...scale, real: 50 } });
    expect(scalesToAdd([other], [pageVp, detail], box)).toEqual({
      list: [other, detail],
      kept: 1,
    });
  });
});
