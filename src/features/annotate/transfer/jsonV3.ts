// JSON v3 (M15-15, D-88, ADR-036 Amendment 3; docs/formats/pdftools-annotations-v3.md):
// what Triya PDF keeps beside the markups' own PDF objects, written per markup
// and read back strictly. A record (and each reply) may carry `triya`: its
// Triya data entry (the page's /PieceInfo /TriyaPDF /Private /Items entry as
// PDF values in their wire form), its original author and its layer (an
// index into the file's `layers`). The file lists the layers used (each with
// its parent, so the tree comes back) and the /VP scales and viewports of the
// pages the markups sit on. Here: building those lists, validating them,
// and the import's plan (layer paths, entries moved with a markup placed
// elsewhere on the page, scales the target page lacks). Pure.
import {
  cleanName,
  type LayerSpec,
  type MarkupLayerTree,
  type PrintUsage,
} from '../../../model/markupLayers';
import type { PdfJson } from '../../../model/pdf/wire';
import {
  PAGE_VIEWPORT_NAME,
  viewportsFromPdf,
  type PageViewport,
  type Scale,
} from '../../../model/scale';
import { coversPage, type Box } from '../../../model/scaleViewport';

/** A markup layer as written: its parent is an earlier entry's index (null: the top level). */
export interface V3Layer {
  name: string;
  parent: number | null;
  /** Shown in the file's default configuration. */
  on: boolean;
  locked: boolean;
  print?: PrintUsage;
}

/** What a record (or reply) carries beside its PDF object. */
export interface V3Triya {
  /** Its original author (M15-04), apart from the editable /T. */
  author?: string;
  /** Its Triya data entry (a measurement's or a summary's). */
  data?: PdfJson;
  /** A Triya stamp's entry (M16-13, D-98): its design and values (the page's /Stamps entry). */
  stamp?: PdfJson;
  /** Index into the file's `layers`. */
  layer?: number;
}

/** A page's /VP entries (0-based page here; 1-based in the file). */
export interface V3Scales {
  page: number;
  vp: PdfJson[];
}

/** What a v3 file adds, read. */
export interface V3Parts {
  layers: V3Layer[];
  scales: V3Scales[];
}

export type Mat = [number, number, number, number, number, number];

// ---- writing --------------------------------------------------------------------

/**
 * The layers to write for markups on `keys`: those layers and the layers
 * they are nested under, in the panel's order (a parent before its
 * sub-layers), and each key's index in the list.
 */
export function layersForExport(
  tree: MarkupLayerTree,
  keys: Iterable<string>,
): { layers: V3Layer[]; index: Map<string, number> } {
  const wanted = new Set<string>();
  const byKey = new Map(tree.layers.map((l) => [l.key, l]));
  for (const k of keys) {
    let l = byKey.get(k);
    while (l && !wanted.has(l.key) && wanted.size <= tree.layers.length) {
      wanted.add(l.key);
      l = l.parent ? byKey.get(l.parent) : undefined;
    }
  }
  const index = new Map<string, number>();
  const layers: V3Layer[] = [];
  for (const l of tree.layers) {
    if (!wanted.has(l.key)) continue;
    const parent = l.parent === undefined ? undefined : index.get(l.parent);
    index.set(l.key, layers.length);
    layers.push({
      name: l.name,
      parent: parent ?? null,
      on: l.on,
      locked: l.locked,
      ...(l.print ? { print: l.print } : {}),
    });
  }
  return { layers, index };
}

// ---- reading --------------------------------------------------------------------

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** More PDF values than this in one file's Triya data is not ours. */
const MAX_VALUES = 200_000;
const MAX_DEPTH = 12;

/**
 * A PDF value in its wire form with no references (Triya data and /VP are
 * plain values); `budget` counts values across one file.
 */
export function isPlainPdf(v: unknown, budget = { left: MAX_VALUES }, depth = 0): v is PdfJson {
  if (--budget.left < 0 || depth > MAX_DEPTH) return false;
  if (v === null || typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v);
  if (Array.isArray(v)) return v.every((x) => isPlainPdf(x, budget, depth + 1));
  if (!isObj(v)) return false;
  const keys = Object.keys(v);
  if (keys.length !== 1) return false;
  const k = keys[0] ?? '';
  const x = v[k];
  if (k === 'name' || k === 'text') return typeof x === 'string';
  if (k === 'hex') return typeof x === 'string' && /^(?:[0-9a-f]{2})*$/iu.test(x);
  if (k === 'dict')
    return isObj(x) && Object.values(x).every((y) => isPlainPdf(y, budget, depth + 1));
  return false;
}

const isDictValue = (v: unknown): boolean => isObj(v) && 'dict' in v;

/** The file's `layers`; null when they are not valid (absent: none). */
export function parseLayers(v: unknown): V3Layer[] | null {
  if (v === undefined) return [];
  if (!Array.isArray(v)) return null;
  const out: V3Layer[] = [];
  for (const [i, l] of v.entries()) {
    if (!isObj(l) || typeof l['name'] !== 'string' || !cleanName(l['name'])) return null;
    const parent = l['parent'] ?? null;
    if (
      parent !== null &&
      (!Number.isInteger(parent) || (parent as number) < 0 || (parent as number) >= i)
    )
      return null;
    if (typeof l['on'] !== 'boolean' || typeof l['locked'] !== 'boolean') return null;
    const print = l['print'];
    if (print !== undefined && print !== 'never' && print !== 'only') return null;
    out.push({
      name: l['name'],
      parent: parent as number | null,
      on: l['on'],
      locked: l['locked'],
      ...(print ? { print } : {}),
    });
  }
  return out;
}

/** The file's `scales` (1-based pages in the file, 0-based here); null when not valid. */
export function parseScales(v: unknown, budget = { left: MAX_VALUES }): V3Scales[] | null {
  if (v === undefined) return [];
  if (!Array.isArray(v)) return null;
  const out: V3Scales[] = [];
  for (const s of v) {
    if (!isObj(s) || !Number.isInteger(s['page']) || (s['page'] as number) < 1) return null;
    const vp = s['vp'];
    if (!Array.isArray(vp) || !vp.every((e) => isDictValue(e) && isPlainPdf(e, budget)))
      return null;
    out.push({ page: (s['page'] as number) - 1, vp: vp as PdfJson[] });
  }
  return out;
}

/** A record's `triya` (undefined: none); null when it is not valid. */
export function parseTriya(
  v: unknown,
  layerCount: number,
  budget = { left: MAX_VALUES },
): V3Triya | null | undefined {
  if (v === undefined) return undefined;
  if (!isObj(v)) return null;
  const out: V3Triya = {};
  const { author, data, layer, stamp } = v;
  if (author !== undefined) {
    if (typeof author !== 'string') return null;
    out.author = author;
  }
  if (data !== undefined) {
    if (!isDictValue(data) || !isPlainPdf(data, budget)) return null;
    out.data = data;
  }
  if (stamp !== undefined) {
    if (!isDictValue(stamp) || !isPlainPdf(stamp, budget)) return null;
    out.stamp = stamp;
  }
  if (layer !== undefined) {
    if (!Number.isInteger(layer) || (layer as number) < 0 || (layer as number) >= layerCount)
      return null;
    out.layer = layer as number;
  }
  return out;
}

/** A layer's path from the top level down, as the store finds or makes it. */
export function layerPath(layers: readonly V3Layer[], index: number): LayerSpec[] {
  const out: LayerSpec[] = [];
  let i: number | null = index;
  while (i !== null && out.length <= layers.length) {
    const l: V3Layer | undefined = layers[i];
    if (!l) break;
    out.unshift({
      name: l.name,
      on: l.on,
      locked: l.locked,
      ...(l.print ? { print: l.print } : {}),
    });
    i = l.parent;
  }
  return out;
}

// ---- placement --------------------------------------------------------------------

/** A placement that leaves a markup where it was (the same page box). */
export const isIdentity = (m: readonly number[]): boolean =>
  Math.abs((m[0] ?? 0) - 1) < 1e-6 &&
  Math.abs(m[1] ?? 0) < 1e-6 &&
  Math.abs(m[2] ?? 0) < 1e-6 &&
  Math.abs((m[3] ?? 0) - 1) < 1e-6 &&
  // Page boxes are read as 32-bit floats: a shift of a hundred-thousandth of a point is none.
  Math.abs(m[4] ?? 0) < 1e-3 &&
  Math.abs(m[5] ?? 0) < 1e-3;

const r3 = (n: number): number => Math.round(n * 1000) / 1000;

function mapXY(m: Mat, x: number, y: number): [number, number] {
  return [r3(m[0] * x + m[2] * y + m[4]), r3(m[1] * x + m[3] * y + m[5])];
}

/** A flat list of x y numbers placed by `m`; anything else as it is. */
function mapPairs(v: PdfJson | undefined, m: Mat): PdfJson | undefined {
  if (!Array.isArray(v) || v.length % 2 !== 0 || !v.every((n) => typeof n === 'number')) return v;
  const out: number[] = [];
  for (let i = 0; i < v.length; i += 2) out.push(...mapXY(m, v[i] ?? 0, v[i + 1] ?? 0));
  return out;
}

/** A [x0 y0 x1 y1] box placed by `m` (the box around its corners). */
function mapBox(v: PdfJson | undefined, m: Mat): PdfJson | undefined {
  if (!Array.isArray(v) || v.length !== 4 || !v.every((n) => typeof n === 'number')) return v;
  const [x0, y0, x1, y1] = v;
  const pts = [
    mapXY(m, x0 ?? 0, y0 ?? 0),
    mapXY(m, x1 ?? 0, y0 ?? 0),
    mapXY(m, x0 ?? 0, y1 ?? 0),
    mapXY(m, x1 ?? 0, y1 ?? 0),
  ];
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/**
 * A Triya data entry for its markup placed by `m` (another page box than
 * the source's): its user-space points (an Angle's, Radius's, Diameter's or
 * Count's /P and /Rc, an area's cutouts /Ho) follow the markup, and its
 * fingerprint is the markup's geometry now (`fp`).
 */
export function placeEntry(entry: PdfJson, m: Mat, fp: string): PdfJson {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !('dict' in entry))
    return entry;
  const d: Record<string, PdfJson> = { ...entry.dict };
  if (!isIdentity(m)) {
    if (d['P'] !== undefined) d['P'] = mapPairs(d['P'], m) ?? null;
    if (d['Rc'] !== undefined) d['Rc'] = mapBox(d['Rc'], m) ?? null;
    const ho = d['Ho'];
    if (Array.isArray(ho)) d['Ho'] = ho.map((h) => mapPairs(h, m) ?? null);
  }
  // A summary has no fingerprint (nothing to measure).
  if (d['F'] !== undefined) d['F'] = { text: fp };
  return { dict: d };
}

/** A /VP entry placed by `m` (its /BBox). */
export function placeViewport(entry: PdfJson, m: Mat): PdfJson {
  if (
    isIdentity(m) ||
    !entry ||
    typeof entry !== 'object' ||
    Array.isArray(entry) ||
    !('dict' in entry)
  )
    return entry;
  const d = { ...entry.dict };
  if (d['BBox'] !== undefined) d['BBox'] = mapBox(d['BBox'], m) ?? null;
  return { dict: d };
}

const sameScale = (a: Scale | null, b: Scale | null): boolean =>
  a === b ||
  (!!a &&
    !!b &&
    a.unit === b.unit &&
    a.precision === b.precision &&
    (a.ftIn ?? 0) === (b.ftIn ?? 0) &&
    Math.abs(a.real / a.paper - b.real / b.paper) <= 1e-6 * (b.real / b.paper));

const sameBox = (a: Box, b: Box): boolean => a.every((v, i) => Math.abs(v - (b[i] ?? 0)) <= 0.5);

/**
 * The page's /VP list with the file's scales and viewports it lacks added
 * (null: none to add), and how many of the file's it has with another scale
 * or place (kept as they are: never changed without asking). The whole-page
 * viewport is the page's scale; a detail viewport is matched by name.
 */
export function scalesToAdd(
  existing: readonly PdfJson[],
  incoming: readonly PdfJson[],
  mediaBox: Box,
): { list: PdfJson[] | null; kept: number } {
  const read = (e: PdfJson): PageViewport | null => viewportsFromPdf([e])[0] ?? null;
  const whole = (v: PageViewport): boolean =>
    v.name === PAGE_VIEWPORT_NAME || coversPage(v.bbox, mediaBox);
  const have = existing.map(read).filter((v): v is PageViewport => v !== null);
  const list = [...existing];
  let kept = 0;
  let added = 0;
  for (const e of incoming) {
    const v = read(e);
    if (!v?.scale) continue;
    const match = whole(v)
      ? have.find(whole)
      : have.find((h) => !whole(h) && h.name.toLocaleLowerCase() === v.name.toLocaleLowerCase());
    if (match) {
      if (!sameScale(match.scale, v.scale) || (!whole(v) && !sameBox(match.bbox, v.bbox))) kept++;
      continue;
    }
    list.push(e);
    have.push(v);
    added++;
  }
  return { list: added ? list : null, kept };
}
