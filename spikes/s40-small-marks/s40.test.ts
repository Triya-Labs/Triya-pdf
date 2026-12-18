// Spike S40 (M16-07, D-99): small marks in the overlay. Sections:
//   baseline  today's detector (1.2.0) on pairs 20 and 21: which seeds it finds
//   preview   PNG pictures of the sheets with the entries outlined
// Usage (skipped unless S40 names the sections, or "all"):
//   S40=baseline,preview npx vitest run spikes/s40-small-marks/s40.test.ts
// Results: spikes/s40-small-marks/out/ (git-ignored) and a summary on stdout.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'vitest';
import {
  onNewScan,
  smallMarkNote,
  smallMarkSeeds,
  type Seed,
} from '../../e2e/fixtures/comparison-corpus/smallMarks.ts';
import type { DiffEntry, SheetDiff } from '../../src/model/compare/detect/entries.ts';
import { png } from '../s33-crs-templates/png.ts';
import {
  MANIFEST_PAIRS,
  OVERLAY_PAIRS,
  pipeline,
  sheetRaster,
  type PairResult,
} from './harness.ts';

const OUT = join(import.meta.dirname, 'out');

const EMPTY: SheetDiff = { entries: [], percent: 0, scan: false };
/** A sheet's differences, or none when the pair has fewer sheets. */
const sheetOf = (d: SheetDiff | undefined): SheetDiff => d ?? EMPTY;

type Box = [number, number, number, number];
const meets = (p: Box, q: Box): boolean =>
  p[0] <= q[2] && q[0] <= p[2] && p[1] <= q[3] && q[1] <= p[3];

export interface SeedScore {
  found: number;
  missed: Seed[];
  /** Entries that meet no seed and not the note. */
  stray: DiffEntry[];
  noteEntries: number;
}

export function score(
  d: SheetDiff,
  seeds: Seed[],
  note: Box | null,
  map = (b: Box): Box => b,
): SeedScore {
  const missed: Seed[] = [];
  let found = 0;
  for (const s of seeds) {
    if (d.entries.some((e) => meets(e.box, map(s.box)))) found++;
    else missed.push(s);
  }
  const stray = d.entries.filter(
    (e) => !seeds.some((s) => meets(e.box, map(s.box))) && !(note && meets(e.box, map(note))),
  );
  const noteEntries = note ? d.entries.filter((e) => meets(e.box, map(note))).length : 0;
  return { found, missed, stray, noteEntries };
}

const scanMap = (b: Box): Box => {
  const pts = [
    onNewScan(b[0], b[1]),
    onNewScan(b[2], b[1]),
    onNewScan(b[0], b[3]),
    onNewScan(b[2], b[3]),
  ];
  return [
    Math.min(...pts.map((p) => p[0])),
    Math.min(...pts.map((p) => p[1])),
    Math.max(...pts.map((p) => p[0])),
    Math.max(...pts.map((p) => p[1])),
  ];
};

function report(label: string, s: SeedScore, total: number): string {
  const miss = s.missed.map((m) => `${m.kind} ${m.old}→${m.new} @${String(m.height)}`).join('; ');
  return `${label}: found ${String(s.found)}/${String(total)}, stray ${String(s.stray.length)}, note entries ${String(s.noteEntries)}${miss ? `\n    missed: ${miss}` : ''}`;
}

async function baseline(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const seeds = smallMarkSeeds();
  const note = smallMarkNote();
  const out: Record<string, unknown> = {};
  for (const sensitivity of ['normal', 'high'] as const) {
    const r20 = await pipeline('20', { sensitivity });
    const r21 = await pipeline('21', { sensitivity });
    const lines = [
      report('pair 20 sheet 1 (text)', score(sheetOf(r20.diffs[0]), seeds[0] ?? [], note), 24),
      report('pair 20 sheet 2 (curves)', score(sheetOf(r20.diffs[1]), seeds[1] ?? [], note), 24),
      `pair 20 sheet 3 (dense control): ${String(r20.diffs[2]?.entries.length)} entries`,
      `pair 20 sheet 4 (framing control): ${String(r20.diffs[3]?.entries.length)} entries`,
      report('pair 21 (scan)', score(sheetOf(r21.diffs[0]), seeds[1] ?? [], note, scanMap), 24),
      `times: pair 20 ${r20.ms.toFixed(0)} ms (4 sheets), pair 21 ${r21.ms.toFixed(0)} ms; scan ${String(r21.scans[0])}; place ${JSON.stringify(r21.places[0]?.map((v) => +v.toFixed(4)))}`,
    ];
    console.log(`--- baseline, ${sensitivity}\n${lines.join('\n')}`);
    out[sensitivity] = lines;
  }
  writeFileSync(join(OUT, 's40-baseline.json'), JSON.stringify(out, null, 2));
}

/** The B sheet at 100 dpi with entries outlined: red removed, green added, blue changed. */
async function preview(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const group = (process.env.S40_GROUP ?? 'normal') as 'none' | 'tight' | 'normal' | 'wide';
  for (const pair of (process.env.S40_PAIRS ?? '20,21').split(',')) {
    const pairs = MANIFEST_PAIRS[pair];
    const r = await pipeline(pair, { group, ...(pairs ? { pairs } : {}) });
    for (let sheet = 0; sheet < r.diffs.length; sheet++) {
      const frame = r.frames[sheet];
      const d = r.diffs[sheet];
      if (!frame || !d) continue;
      const dpi = 100;
      const b = await sheetRaster(pair, 'new', sheet, frame, dpi);
      const k = dpi / 72;
      const edge = new Uint8Array(b.width * b.height);
      const colour: Record<string, number> = { removed: 1, added: 2, changed: 3 };
      for (const e of d.entries) {
        const [x0, y0, x1, y1] = e.box.map((v) => Math.round(v * k)) as Box;
        for (let x = x0; x <= x1; x++)
          for (const y of [y0, y1])
            if (x >= 0 && y >= 0 && x < b.width && y < b.height)
              edge[y * b.width + x] = colour[e.kind] ?? 3;
        for (let y = y0; y <= y1; y++)
          for (const x of [x0, x1])
            if (x >= 0 && y >= 0 && x < b.width && y < b.height)
              edge[y * b.width + x] = colour[e.kind] ?? 3;
      }
      const bytes = png(b.width, b.height, (x, y) => {
        const e = edge[y * b.width + x];
        if (e === 1) return [220, 0, 0, 255];
        if (e === 2) return [0, 160, 0, 255];
        if (e === 3) return [0, 0, 230, 255];
        const v = 255 - (b.data[y * b.width + x] ?? 0);
        return [v, v, v, 255];
      });
      writeFileSync(join(OUT, `pair${pair}-sheet${String(sheet + 1)}-${group}.png`), bytes);
    }
  }
}

const grow = (b: Box, g: number): Box => [b[0] - g, b[1] - g, b[2] + g, b[3] + g];

/** Entries of `r` that meet no entry of `base` (grown 6 pt): what a setting adds. */
function added(r: PairResult, base: PairResult): DiffEntry[][] {
  return r.diffs.map((d, i) =>
    d.entries.filter(
      (e) => !(base.diffs[i]?.entries ?? []).some((b) => meets(grow(b.box, 6), e.box)),
    ),
  );
}

/** Today's tolerance at a finer resolution, on the whole corpus: found seeds, new entries, time. */
async function resolution(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const seeds = smallMarkSeeds();
  const note = smallMarkNote();
  const configs = [
    { name: '150 normal', dpi: 150, sensitivity: 'normal' as const },
    { name: '150 high', dpi: 150, sensitivity: 'high' as const },
    { name: '300 normal', dpi: 300, sensitivity: 'normal' as const },
    { name: '300 high', dpi: 300, sensitivity: 'high' as const },
  ];
  const rows: string[] = [];
  const json: Record<string, unknown> = {};
  for (const pair of OVERLAY_PAIRS) {
    const pairs = MANIFEST_PAIRS[pair];
    let base: PairResult | null = null;
    const cells: string[] = [];
    for (const c of configs) {
      const r = await pipeline(pair, {
        dpi: c.dpi,
        sensitivity: c.sensitivity,
        ...(pairs ? { pairs } : {}),
      });
      base ??= r;
      const n = r.diffs.reduce((m, d) => m + d.entries.length, 0);
      const extra = added(r, base);
      let seedNote = '';
      if (pair === '20') {
        const s1 = score(sheetOf(r.diffs[0]), seeds[0] ?? [], note);
        const s2 = score(sheetOf(r.diffs[1]), seeds[1] ?? [], note);
        seedNote = ` seeds ${String(s1.found + s2.found)}/48 stray ${String(s1.stray.length + s2.stray.length)} ctrl ${String((r.diffs[2]?.entries.length ?? 0) + (r.diffs[3]?.entries.length ?? 0))}`;
      }
      if (pair === '21') {
        const s = score(sheetOf(r.diffs[0]), seeds[1] ?? [], note, scanMap);
        seedNote = ` seeds ${String(s.found)}/24 stray ${String(s.stray.length)}`;
      }
      cells.push(
        `${c.name}: ${String(n)} (+${String(extra.flat().length)}) ${r.ms.toFixed(0)} ms${seedNote}`,
      );
      json[`${pair} ${c.name}`] = {
        entries: n,
        ms: Math.round(r.ms),
        added: extra.map((es) =>
          es.map((e) => ({
            box: e.box.map((v) => Math.round(v)),
            kind: e.kind,
            px: e.added + e.removed,
            words: `${e.old} → ${e.new}`,
          })),
        ),
      };
    }
    const line = `pair ${pair}: ${cells.join(' | ')}`;
    console.log(line);
    rows.push(line);
  }
  writeFileSync(join(OUT, 's40-resolution.json'), JSON.stringify(json, null, 1));
  writeFileSync(join(OUT, 's40-resolution.txt'), rows.join('\n'));
}

/** Every entry of every corpus pair at 150 dpi, Normal, no grouping: kept to compare routes against. */
async function dump(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const out: Record<string, { entries: DiffEntry[]; ms: number }> = {};
  for (const pair of OVERLAY_PAIRS) {
    const pairs = MANIFEST_PAIRS[pair];
    const r = await pipeline(pair, { group: 'none', ...(pairs ? { pairs } : {}) });
    r.diffs.forEach((d, i) => {
      out[`${pair}/${String(i)}`] = { entries: d.entries, ms: Math.round(r.ms) };
    });
  }
  writeFileSync(join(OUT, process.env.S40_DUMP ?? 's40-dump.json'), JSON.stringify(out));
}

/**
 * The route built (a second look at 300 dpi where ink differs) against
 * 1.2.0's entries (out/old-dump.json, made by "dump" on the 1.2.0 code): the
 * first look's entries must be unchanged, what is new is listed, with the
 * seeds of pairs 20 and 21 and the time.
 */
async function route(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const old = JSON.parse(readFileSync(join(OUT, 'old-dump.json'), 'utf8')) as Record<
    string,
    { entries: DiffEntry[]; ms: number }
  >;
  const seeds = smallMarkSeeds();
  const note = smallMarkNote();
  const lines: string[] = [];
  const json: Record<string, unknown> = {};
  for (const pair of OVERLAY_PAIRS) {
    const pairs = MANIFEST_PAIRS[pair];
    const r = await pipeline(pair, { group: 'none', ...(pairs ? { pairs } : {}) });
    const grouped = await pipeline(pair, { group: 'normal', ...(pairs ? { pairs } : {}) });
    let kept = 0;
    let lost = 0;
    let added = 0;
    let oldMs = 0;
    const fresh: DiffEntry[][] = [];
    r.diffs.forEach((d, i) => {
      const was = old[`${pair}/${String(i)}`];
      oldMs = was?.ms ?? 0;
      const before = new Map((was?.entries ?? []).map((e) => [e.key, JSON.stringify(e)]));
      const now = new Map(d.entries.map((e) => [e.key, JSON.stringify(e)]));
      for (const [k, v] of before)
        if (now.get(k) === v) kept++;
        else lost++;
      const extra = d.entries.filter((e) => !before.has(e.key));
      added += extra.length;
      fresh.push(extra);
    });
    let seedNote = '';
    const sc = (i: number, map?: (b: Box) => Box) => {
      const d = sheetOf(r.diffs[i]);
      const g = sheetOf(grouped.diffs[i]);
      const pairSeeds = pair === '21' ? (seeds[1] ?? []) : (seeds[i] ?? []);
      const a = score(d, pairSeeds, note, map);
      const b = score(g, pairSeeds, note, map);
      return `s${String(i + 1)} ${String(a.found)}/${String(pairSeeds.length)} stray ${String(a.stray.length)} (grouped ${String(b.found)}, note ${String(b.noteEntries)}, entries ${String(g.entries.length)})`;
    };
    if (pair === '20') seedNote = ` | ${[0, 1, 2, 3, 4].map((i) => sc(i)).join('; ')}`;
    if (pair === '21') seedNote = ` | ${sc(0, scanMap)}`;
    const nGrouped = grouped.diffs.reduce((m, d) => m + d.entries.length, 0);
    const line = `pair ${pair}: kept ${String(kept)} lost ${String(lost)} new ${String(added)} grouped ${String(nGrouped)}; ${String(oldMs)} → ${r.ms.toFixed(0)} ms${seedNote}`;
    console.log(line);
    lines.push(line);
    json[pair] = fresh.map((es) =>
      es.map((e) => ({
        key: e.key,
        box: e.box.map((v) => Math.round(v)),
        kind: e.kind,
        px: +(e.added + e.removed).toFixed(1),
      })),
    );
  }
  writeFileSync(join(OUT, 's40-route.txt'), lines.join('\n'));
  writeFileSync(join(OUT, 's40-route.json'), JSON.stringify(json, null, 1));
}

interface Blob {
  box: Box;
  px: number[];
}

/** 8-connected pieces of ink (whole sheet; spike only). */
function blobsOf(r: { width: number; height: number; data: Uint8Array }, level = 96): Blob[] {
  const { width: w, height: h, data } = r;
  const label = new Int32Array(w * h);
  const up: number[] = [0];
  const find = (i: number): number => {
    while (up[i] !== i) i = up[i] = up[up[i] ?? i] ?? i;
    return i;
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if ((data[i] ?? 0) <= level) continue;
      let l = 0;
      for (const j of [
        x > 0 ? i - 1 : -1,
        y > 0 && x > 0 ? i - w - 1 : -1,
        y > 0 ? i - w : -1,
        y > 0 && x + 1 < w ? i - w + 1 : -1,
      ]) {
        if (j < 0) continue;
        const n = label[j] ?? 0;
        if (!n) continue;
        if (!l) l = find(n);
        else {
          const a = find(l);
          const b = find(n);
          if (a !== b) up[Math.max(a, b)] = Math.min(a, b);
          l = Math.min(a, b);
        }
      }
      if (!l) {
        l = up.length;
        up.push(l);
      }
      label[i] = l;
    }
  const by = new Map<number, Blob>();
  for (let i = 0; i < w * h; i++) {
    const l = label[i] ?? 0;
    if (!l) continue;
    const root = find(l);
    const x = i % w;
    const y = Math.floor(i / w);
    let b = by.get(root);
    if (!b) by.set(root, (b = { box: [x, y, x, y], px: [] }));
    b.box = [
      Math.min(b.box[0], x),
      Math.min(b.box[1], y),
      Math.max(b.box[2], x),
      Math.max(b.box[3], y),
    ];
    b.px.push(i);
  }
  return [...by.values()];
}

/** Blobs of one side with no blob of the other of the same box (±1 px) and shape (IoU, best of ±1 px shifts). */
function unmatched(p: Blob[], q: Blob[], w: number, iou: number): Blob[] {
  const grid = new Map<string, Blob[]>();
  const key = (x: number, y: number) =>
    `${String(Math.floor(x / 16))}:${String(Math.floor(y / 16))}`;
  for (const b of q) {
    const k = key(b.box[0], b.box[1]);
    const list = grid.get(k);
    if (list) list.push(b);
    else grid.set(k, [b]);
  }
  const out: Blob[] = [];
  for (const a of p) {
    let ok = false;
    for (let gy = -1; gy <= 1 && !ok; gy++)
      for (let gx = -1; gx <= 1 && !ok; gx++)
        for (const b of grid.get(
          `${String(Math.floor(a.box[0] / 16) + gx)}:${String(Math.floor(a.box[1] / 16) + gy)}`,
        ) ?? []) {
          if (a.box.some((v, i) => Math.abs(v - (b.box[i] ?? 0)) > 1)) continue;
          const set = new Set(b.px);
          for (let dy = -1; dy <= 1 && !ok; dy++)
            for (let dx = -1; dx <= 1 && !ok; dx++) {
              let both = 0;
              for (const i of a.px) if (set.has(i + dy * w + dx)) both++;
              if (both / (a.px.length + b.px.length - both) >= iou) ok = true;
            }
          if (ok) break;
        }
    if (!ok) out.push(a);
  }
  return out;
}

/**
 * The blob route (S40, compared, not built): whole sheets at 150 dpi, a mark
 * changed when no blob of the other side has its box and shape. Seeds of
 * pair 20, and what it reports beyond 1.2.0's entries on the other pairs.
 */
async function blobs(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const old = JSON.parse(readFileSync(join(OUT, 'old-dump.json'), 'utf8')) as Record<
    string,
    { entries: DiffEntry[] }
  >;
  const seeds = smallMarkSeeds();
  const note = smallMarkNote();
  const lines: string[] = [];
  for (const pair of (process.env.S40_PAIRS ?? '20,16,15,03,08,18,01,14').split(',')) {
    const pairs = MANIFEST_PAIRS[pair];
    const r = await pipeline(pair, { group: 'none', ...(pairs ? { pairs } : {}) });
    for (const iou of [0.6, 0.75, 0.9]) {
      const cells: string[] = [];
      for (let i = 0; i < r.diffs.length; i++) {
        const frame = r.frames[i] ?? { width: 0, height: 0 };
        const pa = pairs?.[i]?.a ?? i;
        const pb = pairs?.[i]?.b ?? i;
        const t0 = performance.now();
        const A = await sheetRaster(pair, 'old', pa, frame, 150, r.places[i]);
        const B = await sheetRaster(pair, 'new', pb, frame, 150);
        const ba = blobsOf(A);
        const bb = blobsOf(B);
        const k = 72 / 150;
        const boxes = [...unmatched(ba, bb, A.width, iou), ...unmatched(bb, ba, A.width, iou)].map(
          (b) => [b.box[0] * k, b.box[1] * k, (b.box[2] + 1) * k, (b.box[3] + 1) * k] as Box,
        );
        const ms = performance.now() - t0;
        const d: SheetDiff = {
          entries: boxes.map((box) => ({
            key: '',
            kind: 'changed',
            type: 'geometry',
            box,
            removed: 0,
            added: 0,
            old: '',
            new: '',
          })),
          percent: 0,
          scan: false,
        };
        if (pair === '20') {
          const sc = score(d, seeds[i] ?? [], note);
          cells.push(
            `s${String(i + 1)} ${String(sc.found)}/${String(seeds[i]?.length ?? 0)} stray ${String(sc.stray.length)} (${ms.toFixed(0)} ms)`,
          );
        } else {
          const was = old[`${pair}/${String(i)}`]?.entries ?? [];
          const near = (b: Box) =>
            was.some(
              (e) =>
                e.box[0] - 3 <= b[2] &&
                b[0] - 3 <= e.box[2] &&
                e.box[1] - 3 <= b[3] &&
                b[1] - 3 <= e.box[3],
            );
          cells.push(
            `s${String(i + 1)} blobs ${String(ba.length)}/${String(bb.length)} unmatched ${String(boxes.length)} beyond 1.2.0 ${String(boxes.filter((b) => !near(b)).length)} (${ms.toFixed(0)} ms)`,
          );
        }
      }
      const line = `pair ${pair} iou ${String(iou)}: ${cells.join('; ')}`;
      console.log(line);
      lines.push(line);
    }
  }
  writeFileSync(join(OUT, 's40-blobs.txt'), lines.join('\n'));
}

/** Where the time goes: first-look and second-look raster calls and time per pair. */
async function cost(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const lines: string[] = [];
  for (const pair of (process.env.S40_PAIRS ?? OVERLAY_PAIRS.join(',')).split(',')) {
    const pairs = MANIFEST_PAIRS[pair];
    const r = await pipeline(pair, { group: 'none', ...(pairs ? { pairs } : {}) });
    const c = r.cost;
    const line = `pair ${pair}: total ${r.ms.toFixed(0)} ms; first look ${String(c.coarse)} calls ${c.coarseMs.toFixed(0)} ms; second look ${String(c.fine)} calls ${c.fineMs.toFixed(0)} ms ${(c.finePx / 1e6).toFixed(1)} Mpx`;
    console.log(line);
    lines.push(line);
  }
  writeFileSync(join(OUT, 's40-cost.txt'), lines.join('\n'));
}

const SECTIONS: Record<string, () => Promise<void>> = {
  baseline,
  preview,
  resolution,
  dump,
  route,
  cost,
  blobs,
};
const want = (process.env.S40 ?? '').split(',').filter(Boolean);
describe.runIf(want.length > 0)('spike S40', () => {
  for (const [name, fn] of Object.entries(SECTIONS))
    it.runIf(want.includes('all') || want.includes(name))(name, fn, 1_800_000);
});
