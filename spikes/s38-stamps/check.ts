/* eslint-disable @typescript-eslint/no-non-null-assertion -- spike code: pack entries known to exist */
// Spike S38 (M16-03): the checks behind RESULTS.md, on the owner pack as built.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PdfAnnotationSubtype } from '@embedpdf/models';
import { isDict, nameOf, PdfRef, PdfStream, type PdfValue } from '../../src/model/pdf/objects.ts';
import { PdfReader, inflateStream } from '../../src/model/pdf/reader.ts';
import { parseTailObjects } from '../../src/workers/render/save/narrowTail.ts';
import { Doc } from '../../e2e/fixtures/comparison-corpus/pdf.ts';
import { open, type Engine } from '../s34-measure-markups/engine.ts';
import { changedIn, hasPoppler, popplerRaster } from '../s35-layers/viewers.ts';
import { Session } from '../s36-page-content/session.ts';
import { pdfiumPage } from '../s37-form-fields/raster.ts';
import { mm, type Box } from './geometry.ts';
import { DESIGNS, INFO, ORDER_SET, sheetKind, VALUES, type Pack } from './pack.ts';
import {
  pageAnnots,
  placeOnPages,
  placeStamp,
  stagePageData,
  writeIconNames,
  type Placed,
} from './place.ts';
import { iconName } from './design.ts';
import { readBack } from './readback.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const r1 = (n: number): number => Math.round(n * 10) / 10;

// ------------------------------------------------------------------ files

export function qpdfCheck(bytes: Uint8Array, name: string): string {
  const path = join(ROOT, 'test-results', `s38-${name}`);
  mkdirSync(join(ROOT, 'test-results'), { recursive: true });
  writeFileSync(path, bytes);
  try {
    execFileSync('qpdf', ['--check', path], { stdio: 'pipe' });
    return 'ok';
  } catch (err) {
    if ((err as { code?: string }).code === 'ENOENT') return 'qpdf not installed';
    return `ERRORS: ${String((err as { stdout?: Buffer }).stdout ?? err).slice(0, 300)}`;
  }
}

/** What kind of object a tail object is, from its dictionary text. */
function kindOf(dict: string): string {
  const type = /\/Type\s*\/(\w+)/u.exec(dict)?.[1];
  const sub = /\/Subtype\s*\/(\w+)/u.exec(dict)?.[1];
  if (type === 'Annot' || (sub && /\/Rect\b/u.test(dict))) return `annot ${sub ?? '?'}`;
  if (/\/Type\s*\/Page\b/u.test(dict)) return 'page';
  if (sub === 'Form') return 'form';
  if (sub === 'Image') return 'image';
  if (type === 'FontDescriptor') return 'font';
  if (type === 'Font' || /\/Length1\b/u.test(dict) || /\/CIDToGIDMap\b/u.test(dict)) return 'font';
  if (/\/(CMapName|CIDSystemInfo)\b/u.test(dict) || /beginbfchar|begincmap/u.test(dict))
    return 'font';
  if (type === 'ExtGState') return 'graphics state';
  if (type === 'Catalog') return 'catalog';
  if (/^\s*\[/u.test(dict.replace(/^\d+\s+\d+\s+obj\s*/u, ''))) return 'array';
  if (/stream\s*$/u.test(dict)) return 'stream';
  return 'other';
}

export interface SaveFacts {
  name: string;
  tail: number;
  objects: number;
  /** Objects and bytes written, by kind. */
  kinds: Record<string, { n: number; size: number }>;
  /** Written by this save but referenced from nowhere in the file it made. */
  unreachable: { n: number; size: number };
}

/** Object numbers reachable from the trailer's /Root and /Info. */
async function reachable(bytes: Uint8Array): Promise<Set<number>> {
  const r = await PdfReader.open(bytes, inflateStream);
  const seen = new Set<number>();
  const walk = async (v: PdfValue | undefined): Promise<void> => {
    if (v instanceof PdfRef) {
      if (seen.has(v.num)) return;
      seen.add(v.num);
      await walk(await r.get(v));
    } else if (Array.isArray(v)) for (const x of v) await walk(x);
    else if (v instanceof PdfStream) await walk(v.dict);
    else if (isDict(v)) for (const x of v.values()) await walk(x);
  };
  await walk(r.trailer.get('Root'));
  await walk(r.trailer.get('Info'));
  return seen;
}

/** Each Ctrl+S of a pack: how big and what it wrote. */
export async function saveFacts(p: Pack): Promise<SaveFacts[]> {
  const out: SaveFacts[] = [];
  for (const s of p.saves) {
    const from = s.bytes.length - s.tail;
    const kinds: Record<string, { n: number; size: number }> = {};
    const used = await reachable(s.bytes);
    const unreachable = { n: 0, size: 0 };
    for (const o of parseTailObjects(s.bytes, from)) {
      const k = kindOf(o.dict);
      const x = (kinds[k] ??= { n: 0, size: 0 });
      x.n++;
      x.size += o.end - o.start;
      if (!used.has(o.num)) {
        unreachable.n++;
        unreachable.size += o.end - o.start;
      }
    }
    out.push({ name: s.name, tail: s.tail, objects: s.written.length, kinds, unreachable });
  }
  return out;
}

// ------------------------------------------------------------------ 1 stamps

export async function stampFacts(
  e: Engine,
  p: Pack & { placed: Placed[] },
): Promise<Record<string, unknown>> {
  const first = await readBack(p.saves[0]!.bytes);
  const last = await readBack(p.bytes);
  // Reopened in the engine: what the Comments pane would list (subtype, words, icon name).
  const doc = await open(e, p.bytes);
  const listed: { id: string; type: number; contents: string | undefined }[] = [];
  for (const pg of doc.pages) {
    for (const a of await pageAnnots(e, doc, pg))
      listed.push({ id: a.id, type: a.type, contents: (a as { contents?: string }).contents });
  }
  await e.native.closeDocument(doc).toPromise();
  return {
    stamps: last.stamps.length,
    namesWritten: last.stamps.every((s) => s.name && s.name !== 'Custom'),
    subjectAndWords: last.stamps.every((s) => s.subj && s.contents),
    triyaDataForEvery: last.stamps.every((s) => s.triya?.rectMatches === true),
    fontsAfterFirstSave: first.fontFiles,
    fontsAfterValueChange: last.fontFiles,
    pageTwoValues: last.stamps
      .filter((s) => s.page === 1)
      .map((s) => ({ id: s.nm, values: s.triya?.values.reviewer, date: s.triya?.values.date })),
    engineLists: listed.length,
    notes: p.notes,
  };
}

// ------------------------------------------------------------------ 2 pictures

export async function pictureFacts(p: Pack): Promise<Record<string, unknown>> {
  const f = await readBack(p.bytes);
  return {
    stamps: f.stamps.map((s) => ({
      id: s.nm,
      picture: s.picture,
      softMask: s.softMask,
      contents: s.contents,
    })),
    notes: p.notes,
  };
}

// ------------------------------------------------------------------ 3 sheets

/** The appearance form object every wrapper draws (route B's shared drawing), per stamp. */
async function sharedDrawings(bytes: Uint8Array): Promise<Map<number, number>> {
  const r = await PdfReader.open(bytes, inflateStream);
  const count = new Map<number, number>();
  for (const p of await r.pages()) {
    const annots = await r.resolve(p.dict.get('Annots'));
    if (!Array.isArray(annots)) continue;
    for (const a of annots) {
      const d = await r.resolve(a);
      if (!isDict(d) || nameOf(d.get('Subtype')) !== 'Stamp') continue;
      const ap = await r.resolve(d.get('AP'));
      const n = isDict(ap) ? await r.resolve(ap.get('N')) : undefined;
      if (!(n instanceof PdfStream)) continue;
      const res = await r.resolve(n.dict.get('Resources'));
      const xo = isDict(res) ? await r.resolve(res.get('XObject')) : undefined;
      if (!isDict(xo)) continue;
      for (const v of xo.values() as Iterable<PdfValue>)
        if (v && typeof v === 'object' && 'num' in v) count.set(v.num, (count.get(v.num) ?? 0) + 1);
    }
  }
  return count;
}

/** The stamp's displayed box on a sheet (sheets 1 and 31 show the same place). */
function viewBox(n: number): Box {
  const k = sheetKind(n);
  const turned = k.rotate === 90;
  const w = turned ? k.h : k.w;
  const [x1, y0] = [w - mm(12), mm(66)];
  return [x1 - 300, y0, x1, y0 + 48];
}

export async function sheetFacts(
  e: Engine,
  p: Pack & { changed: number[] },
): Promise<Record<string, unknown>> {
  const f = await readBack(p.bytes);
  const drawings = await sharedDrawings(p.bytes);
  const most = Math.max(...drawings.values());
  const viewH = (n: number) => (sheetKind(n).rotate === 90 ? sheetKind(n).w : sheetKind(n).h);
  // Upright and in the same place: sheet 31 (portrait media turned 90 degrees) against
  // sheet 1 (landscape), in the stamp's box, drawn by each engine.
  const engines: { pdfium: Record<string, number>; poppler?: Record<string, number> } = {
    pdfium: {},
  };
  const pairs: [string, number, number][] = [
    ['turned (31 vs 1)', 31, 1],
    ['turned, value changed (33 vs 7)', 33, 7],
  ];
  for (const [label, a, b] of pairs) {
    const box = viewBox(b);
    const pa = await pdfiumPage(e, p.bytes, a - 1, 1);
    const pb = await pdfiumPage(e, p.bytes, b - 1, 1);
    engines.pdfium[label] = changedIn(pa, pb, box, viewH(b));
    if (hasPoppler()) {
      const qa = popplerRaster(p.bytes, a - 1, 1, true);
      const qb = popplerRaster(p.bytes, b - 1, 1, true);
      (engines.poppler ??= {})[label] = changedIn(qa, qb, box, viewH(b));
    }
  }
  const moved = f.stamps.find((s) => s.page === 4)!;
  const byPage = (i: number) => f.stamps.find((s) => s.page === i)!;
  return {
    stamps: f.stamps.length,
    sharedDrawingUsedBy: most,
    turnedMatrix: byPage(30).matrix,
    turnedAfterChange: { matrix: byPage(32).matrix, rect: byPage(32).rect.map(r1) },
    moved: { rect: moved.rect.map(r1), triyaRectMatches: moved.triya?.rectMatches },
    changed: p.changed.map((i) => ({ sheet: i + 1, values: byPage(i).contents })),
    names: [...new Set(f.stamps.map((s) => s.name))],
    fontFiles: f.fontFiles,
    pixelsDifferent: engines,
    notes: p.notes,
  };
}

/** The 60 sheets saved three ways: every stamp drawn alone (route A), and route B shared two ways. */
export async function routeSizes(e: Engine): Promise<Record<string, unknown>> {
  const sheets = (): Uint8Array => {
    const d = new Doc();
    for (let n = 1; n <= 60; n++) {
      const k = sheetKind(n);
      d.addPage({
        width: k.w,
        height: k.h,
        content: '0 G 1 w 20 20 100 100 re S',
        ...(k.rotate ? { rotate: k.rotate } : {}),
      });
    }
    return d.finish({ title: 'S38 route sizes', ...INFO }, 's38-routes');
  };
  const out: Record<string, unknown> = {};
  // Route A: one click per sheet (shared fonts at Ctrl+S), as placing them one by one does.
  {
    const s = await Session.open(e, sheets());
    const t0 = performance.now();
    const placed: Placed[] = [];
    for (let i = 0; i < 60; i++) {
      const k = sheetKind(i + 1);
      // Sizes only: on a turned sheet the app would also turn the drawing upright.
      const x = Math.max(20, k.w - mm(12) - 300);
      placed.push(await placeStamp(s, i, `a-${String(i)}`, DESIGNS.ifc, VALUES, { x, y: mm(66) }));
    }
    for (const p of placed) await stagePageData(s, p.page, [p]);
    writeIconNames(
      s,
      placed.map((p) => ({ id: p.id, page: p.page, name: iconName(p.design) })),
    );
    const ms = performance.now() - t0;
    const saved = await s.save();
    out.routeA = { tail: saved.tail, objects: saved.written.length, ms: Math.round(ms) };
    await s.close();
  }
  for (const share of ['wrapped', 'direct'] as const) {
    const s = await Session.open(e, sheets());
    const pages = Array.from({ length: 60 }, (_, i) => i);
    const sp = await placeOnPages(
      s,
      pages,
      DESIGNS.ifc,
      VALUES,
      'bottom-right',
      { x: mm(12), y: mm(66) },
      share,
      `b-${share}`,
    );
    const saved = await s.save();
    out[`routeB_${share}`] = {
      tail: saved.tail,
      objects: saved.written.length,
      ms: Object.fromEntries(Object.entries(sp.ms).map(([k, v]) => [k, Math.round(v)])),
    };
    await s.close();
  }
  return out;
}

// ------------------------------------------------------------------ 4 order

export async function orderFacts(
  e: Engine,
  p: Pack & { before: string[]; after: string[] },
): Promise<Record<string, unknown>> {
  const f = await readBack(p.bytes);
  const short = (m: { nm: string | null; subtype: string; parent?: string | null }) =>
    m.subtype === 'Popup'
      ? `popup(${(m.parent ?? '?').replace(/^s38-4-\d-/u, '')})`
      : (m.nm ?? '?').replace(/^s38-4-\d-/u, '');
  const saved = [0, 1].map((pg) => f.markups.filter((m) => m.page === pg).map(short));
  // Reopened: the engine's list order (what the annotation plugin gets).
  const doc = await open(e, p.bytes);
  const reopened: string[][] = [];
  for (const pg of doc.pages) {
    const anns = await pageAnnots(e, doc, pg);
    reopened.push(
      anns.map((a) =>
        a.type === PdfAnnotationSubtype.POPUP ? 'popup' : a.id.replace(/^s38-4-\d-/u, ''),
      ),
    );
  }
  await e.native.closeDocument(doc).toPromise();
  const popupsFollow = saved.every((l) => {
    const i = l.indexOf('popup(note)');
    return i > 0 && l[i - 1] === 'note';
  });
  return {
    set: ORDER_SET.map(([k]) => k),
    beforeArrange: p.before,
    afterArrange: p.after,
    savedPage1: saved[0],
    savedPage2: saved[1],
    reopenedPage2: reopened[1],
    popupsFollowParents: popupsFollow,
  };
}

// ------------------------------------------------------------------ on screen

/**
 * The plugin's per-markup picture (renderPageAnnotationRaw, one per stamp) against one
 * render of the page with its markups (what Triya's annotation tiles draw).
 */
export async function annotCost(
  e: Engine,
  ...files: Uint8Array[]
): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const [i, bytes] of files.entries()) {
    const doc = await open(e, bytes);
    const pg = doc.pages[0]!;
    const anns = await pageAnnots(e, doc, pg);
    const opts = { scaleFactor: 1.5, dpr: 2 };
    const t0 = performance.now();
    for (const a of anns) await e.native.renderPageAnnotationRaw(doc, pg, a, opts).toPromise();
    const t1 = performance.now();
    await e.native.renderPageRaw(doc, pg, { ...opts, withAnnotations: true }).toPromise();
    const t2 = performance.now();
    out[`file${String(i + 1)}`] = {
      stamps: anns.length,
      perStampPictures: { ms: Math.round(t1 - t0), each: r1((t1 - t0) / Math.max(1, anns.length)) },
      onePageRender: { ms: Math.round(t2 - t1) },
    };
    await e.native.closeDocument(doc).toPromise();
  }
  return out;
}
