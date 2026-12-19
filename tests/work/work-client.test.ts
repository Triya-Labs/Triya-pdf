import { afterEach, describe, expect, it } from 'vitest';
import type { WorkApi } from '../../src/engine/workApi';
import { WorkClient } from '../../src/engine/workClient';
import { serve } from '../../src/workers/rpc-host';

interface FakeWorld {
  memory: number;
  spawned: number;
  opened: { docId: string; original: number; tail: number; owner?: string }[];
  terminated: number;
  jobsSeen: string[];
  openDelayMs?: number;
}

const ports: MessagePort[] = [];
afterEach(() => {
  for (const p of ports.splice(0)) p.close();
});

/** A Worker stand-in backed by a MessageChannel and a fake WorkApi. */
function fakeSpawn(world: FakeWorld) {
  return (): Worker => {
    world.spawned++;
    const ch = new MessageChannel();
    ports.push(ch.port1, ch.port2);
    serve<WorkApi>(ch.port1, {
      init: () => ({ ms: 1, wasmBytes: 1 }),
      open: async ({ docId, original, tail, ownerPassword }) => {
        await new Promise((r) => setTimeout(r, world.openDelayMs ?? 0));
        world.jobsSeen.push(`open:${docId}`);
        world.opened.push({
          docId,
          original: original.byteLength,
          tail: tail?.byteLength ?? 0,
          ...(ownerPassword === undefined ? {} : { owner: ownerPassword }),
        });
        return { pageCount: 3, wasmBytes: world.memory };
      },
      unlock: ({ ownerPassword }) => ({ unlocked: ownerPassword === 'owner' }),
      ocrRaster: () => ({ hasText: true, width: 0, height: 0, data: new ArrayBuffer(0) }),
      ocrLayer: () => ({ objects: [], firstNew: 0, words: 0, skipped: 0, pages: [], replaced: 0 }),
      pageGeometry: ({ docId }) => {
        world.jobsSeen.push(`geometry:${docId}`);
        return { runs: [] };
      },
      textSlices: ({ slices }) => slices.map(() => 'text'),
      // Three batches, 10 ms apart; stops at a cancel like the real one (between pages).
      search: async (req, ctx) => {
        for (let page = 0; page < 3; page++) {
          await new Promise((r) => setTimeout(r, 10));
          ctx.throwIfAborted();
          ctx.stream({
            searchId: req.searchId,
            hits: [
              { page, start: 0, length: req.query.length, before: '', match: req.query, after: '' },
            ],
            counts: [],
            pagesDone: page + 1,
            pageCount: 3,
          });
        }
        return {
          searchId: req.searchId,
          totalHits: 3,
          detailedHits: 3,
          pageCount: 3,
          ms: 30,
          firstHitMs: 10,
        };
      },
      searchContext: () => [],
      searchExtras: () => [],
      listAttachments: () => [],
      listLayers: () => ({ encrypted: false, layers: [] }),
      printPrepare: () => ({ printId: 'p' }),
      printPreview: () => {
        throw new Error('not used');
      },
      printBuild: () => ({ bytes: null }),
      printSummary: () => ({ listId: 'list1', sheets: 0 }),
      printBand: () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 }),
      printRelease: () => null,
      formFacts: () => ({ tabs: [], annotated: [], defaults: {}, encrypted: false }),
      ownFields: () => ({ fields: [], dates: [] }),
      ownFieldEdit: () => ({ objects: [], firstNew: 0, page: 0 }),
      stampPages: () => ({ objects: [], firstNew: 0, placed: [] }),
      stampSource: () => ({ source: null, pages: 0, problem: 'pdfBroken' as const }),
      stampCollectionBuild: () => ({ data: new ArrayBuffer(0) }),
      stampCollectionRead: () => ({ collection: null, problem: 'empty' as const }),
      checkSignatures: () => [],
      pageViewports: () => [],
      crs: () => {
        throw new Error('not used');
      },
      measureExport: () => {
        throw new Error('not used');
      },
      crsTemplate: () => {
        throw new Error('not used');
      },
      crsTemplateInspect: () => {
        throw new Error('not used');
      },
      crsTemplatePreview: () => {
        throw new Error('not used');
      },
      crsTemplateFileWrite: () => {
        throw new Error('not used');
      },
      crsTemplateFileRead: () => {
        throw new Error('not used');
      },
      pageLabels: () => {
        throw new Error('not used');
      },
      readSheetNames: () => {
        throw new Error('not used');
      },
      writeSheetNames: () => {
        throw new Error('not used');
      },
      readSheetBoxes: () => {
        throw new Error('not used');
      },
      readPageMarks: () => {
        throw new Error('not used');
      },
      writePageMarks: () => {
        throw new Error('not used');
      },
      importPreview: () => {
        throw new Error('not used');
      },
      importLayer: () => {
        throw new Error('not used');
      },
      importRead: () => {
        throw new Error('not used');
      },
      importMove: () => {
        throw new Error('not used');
      },
      importDelete: () => {
        throw new Error('not used');
      },
      snapGeometry: () => {
        throw new Error('not used');
      },
      docProperties: () => {
        throw new Error('unused');
      },
      readAttachment: () => ({ blob: new Blob([]) }),
      indexText: () => ({ pages: 3, extracted: 3, pausedMs: 0, ms: 1 }),
      oxideWarm: () => ({ warmUpMs: 1, oxideBytes: 0 }),
      exportImages: () => {
        throw new Error('not used');
      },
      extract: () => {
        throw new Error('not used');
      },
      activity: () => {
        world.jobsSeen.push('activity');
        return null;
      },
      hitRects: ({ hits }) => hits.map(() => []),
      refresh: () => ({ pending: true }),
      append: ({ piece }) => ({ tailBytes: piece.byteLength }),
      setLive: () => null,
      assemble: () => ({ bytes: new ArrayBuffer(0) }),
      combineSource: () => ({ pageCount: 0, fullAccess: true, fields: [] }),
      combineFields: () => ({ fields: [] }),
      combineThumbs: () => ({ thumbs: [] }),
      combineRelease: () => null,
      combine: () => ({ bytes: new ArrayBuffer(0), renamed: [] }),
      createBlank: () => ({ bytes: new ArrayBuffer(0) }),
      split: () => ({ files: [] }),
      imagesToPdf: () => ({ bytes: new ArrayBuffer(0) }),
      commentSource: () => ({ pages: 0, comments: [], copyAllowed: true, encrypted: false }),
      transferComments: () => ({
        objects: [],
        firstNew: 1,
        counts: {
          selected: 0,
          roots: 0,
          skipped: {
            duplicate: 0,
            missingPage: 0,
            filtered: 0,
            nonMarkup: 0,
            orphanReply: 0,
            offPage: 0,
          },
        },
        names: [],
      }),
      copyComments: () => ({ bytes: new ArrayBuffer(0), pages: [], count: 0, names: {} }),
      readOutline: () => ({ items: [] }),
      checkLinks: () => ({ links: 0, problems: [], outside: 0 }),
      linkAddresses: () => ({ pages: [] }),
      popupStates: () => ({ open: [] }),
      pageImage: () => null,
      copyOutline: () => ({ items: [] }),
      editOutline: () => ({ objects: [], firstNew: 0 }),
      verifySecurity: () => ({ ok: true }),
      detectTables: () => ({ pages: [] }),
      tableCells: () => ({ tables: [] }),
      exportTables: () => ({ tables: 0, ocrPages: [] }),
      redact: () => ({
        bytes: new ArrayBuffer(0),
        marks: 0,
        pages: [],
        removedAnnotations: 0,
        recut: {
          replaced: 0,
          newObjects: 0,
          clipApproximated: 0,
          styleApproximated: 0,
          marksLost: 0,
        },
        removed: [],
        outlineItemsRemoved: 0,
        fieldsRemoved: 0,
        leaks: [],
      }),
      verify: () => ({ ok: true }),
      digest: () => ({ pageCount: 3, pages: [] }),
      close: () => ({ wasmBytes: world.memory }),
      memory: () => ({ wasmBytes: world.memory, peakWasmBytes: world.memory }),
      docState: () => ({ pageCount: 3, appliedTailBytes: 0 }),
      annotations: () => ({ pages: 0 }),
      textStats: async (_a, ctx) => {
        await new Promise((r) => setTimeout(r, 5));
        ctx.throwIfAborted();
        return { pages: 3, chars: 10, ms: 5 };
      },
      compareSignature: () => {
        throw new Error('not used');
      },
      compareGeometry: () => {
        throw new Error('not used');
      },
      compareText: () => {
        throw new Error('not used');
      },
      compareOcrRaster: () => {
        throw new Error('not used');
      },
      compareRaster: () => {
        throw new Error('not used');
      },
      compareLayerCopy: () => {
        throw new Error('not used');
      },
      compareLayersRelease: () => null,
      compareVectorOverlay: () => ({ bytes: new ArrayBuffer(0), stats: {} as never }),
      compareFileSave: () => ({ bytes: new ArrayBuffer(0), route: null, notes: 0 }),
      compareFileProbe: () => null,
      compareFileRead: () => ({}) as never,
      compareNotesSeed: () => ({ bytes: new ArrayBuffer(0) }),
      compareFileInput: () => ({ bytes: new ArrayBuffer(0) }),
    });
    const port = ch.port2;
    port.start();
    return Object.assign(port, {
      terminate: () => {
        world.terminated++;
        port.close();
      },
    }) as unknown as Worker;
  };
}

const MB = 1024 * 1024;
const until = async (cond: () => boolean) => {
  for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(cond()).toBe(true);
};

describe('WorkClient lifecycle (ADR-004 decision 4)', () => {
  it('respawns when idle after a job above the threshold and reloads original + tail', async () => {
    const world: FakeWorld = {
      memory: 10 * MB,
      spawned: 0,
      opened: [],
      terminated: 0,
      jobsSeen: [],
    };
    let reloads = 0;
    const c = new WorkClient({
      wasmUrl: 'http://x/pdfium.wasm',
      respawnAboveBytes: 64 * MB,
      spawn: fakeSpawn(world),
    });
    await c.open('doc', new ArrayBuffer(100), {
      reload: () => {
        reloads++;
        return Promise.resolve(new ArrayBuffer(100));
      },
    });
    await c.refresh('doc', new ArrayBuffer(7));

    await c.run('textStats', { docId: 'doc' }).promise;
    expect(c.respawns).toBe(0); // below threshold

    world.memory = 300 * MB;
    await c.run('textStats', { docId: 'doc' }).promise;
    await until(() => c.respawns === 1);
    await until(() => world.opened.length === 2);
    expect(world.terminated).toBe(1);
    expect(reloads).toBe(1);
    expect(world.opened[1]).toEqual({ docId: 'doc', original: 100, tail: 7 });
    // still usable afterwards
    world.memory = 10 * MB;
    expect((await c.run('docState', { docId: 'doc' }).promise).pageCount).toBe(3);
    c.terminate();
  });

  it('never respawns while jobs are still running', async () => {
    const world: FakeWorld = {
      memory: 300 * MB,
      spawned: 0,
      opened: [],
      terminated: 0,
      jobsSeen: [],
    };
    const c = new WorkClient({ wasmUrl: 'x', respawnAboveBytes: 64 * MB, spawn: fakeSpawn(world) });
    const a = c.run('textStats', { docId: 'none' });
    const b = c.run('textStats', { docId: 'none' });
    await Promise.all([a.promise, b.promise]);
    await until(() => c.respawns === 1); // once, after both finished
    await new Promise((r) => setTimeout(r, 30));
    expect(c.respawns).toBe(1);
    c.terminate();
  });

  it('respawns after evicting a document, reloading only the remaining ones', async () => {
    const world: FakeWorld = {
      memory: 10 * MB,
      spawned: 0,
      opened: [],
      terminated: 0,
      jobsSeen: [],
    };
    const c = new WorkClient({ wasmUrl: 'x', spawn: fakeSpawn(world) });
    const src = { reload: () => Promise.resolve(new ArrayBuffer(5)) };
    await c.open('keep', new ArrayBuffer(5), src);
    await c.open('drop', new ArrayBuffer(5), src);
    await c.evict('drop');
    expect(c.respawns).toBe(1);
    expect(world.opened.map((o) => o.docId)).toEqual(['keep', 'drop', 'keep']);
    c.terminate();
  });

  it('cancels a job through its handle', async () => {
    const world: FakeWorld = { memory: 1, spawned: 0, opened: [], terminated: 0, jobsSeen: [] };
    const c = new WorkClient({ wasmUrl: 'x', spawn: fakeSpawn(world) });
    const job = c.run('textStats', { docId: 'd' });
    job.cancel();
    await expect(job.promise).rejects.toThrow(/cancelled/);
    c.terminate();
  });

  it('an owner unlock survives a respawn: the reload unlocks again (§7.12, ADR-013 d3)', async () => {
    const world: FakeWorld = {
      memory: 300 * MB,
      spawned: 0,
      opened: [],
      terminated: 0,
      jobsSeen: [],
    };
    const c = new WorkClient({
      wasmUrl: 'http://x/pdfium.wasm',
      respawnAboveBytes: 64 * MB,
      spawn: fakeSpawn(world),
    });
    await c.open('doc', new ArrayBuffer(10), {
      reload: () => Promise.resolve(new ArrayBuffer(10)),
      password: 'user',
    });
    expect(await c.unlock('doc', 'wrong')).toBe(false);
    expect(await c.unlock('doc', 'owner')).toBe(true);
    expect(await c.unlock('missing', 'owner')).toBe(false);
    await c.run('textStats', { docId: 'doc' }).promise;
    await until(() => c.respawns === 1 && world.opened.length === 2);
    expect(world.opened[0]?.owner).toBeUndefined();
    expect(world.opened[1]?.owner).toBe('owner');
    c.terminate();
  });

  it('a job on a document waits for its open in flight (M2-04 text geometry)', async () => {
    const world: FakeWorld = {
      memory: MB,
      spawned: 0,
      opened: [],
      terminated: 0,
      jobsSeen: [],
      openDelayMs: 30,
    };
    const c = new WorkClient({ wasmUrl: 'http://x/pdfium.wasm', spawn: fakeSpawn(world) });
    const opened = c.open('doc', new ArrayBuffer(10), {
      reload: () => Promise.resolve(new ArrayBuffer(10)),
    });
    expect(c.has('doc')).toBe(true); // known at once, so callers route here
    const geo = await c.run('pageGeometry', { docId: 'doc', pageIndex: 0 }).promise;
    await opened;
    expect(geo).toEqual({ runs: [] });
    expect(world.jobsSeen).toEqual(['open:doc', 'geometry:doc']);
    expect(await c.run('textSlices', { docId: 'doc', slices: [] }).promise).toEqual([]);
    c.terminate();
  });
});
