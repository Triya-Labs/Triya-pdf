// Page Marks in the Work worker (M15-12, D-86, ADR-036 Amendment 2 decisions
// 1, 4 and 5; spike S36): headers and footers, page numbers and watermarks
// drawn as page content in each page's Front stream (pageContent/), one layer
// per kind under one "Page marks" heading, the settings in the catalog's Triya
// data so Update, Remove and the update after a page operation work later.
//
//  - Text is shaped with HarfBuzz in a font that ships with the app and
//    embedded as a Type0 subset by the comment-font pipeline (D-52). One font
//    object per face serves every page; its subset holds every glyph the
//    marks use plus the digits, so the usual update after a page operation
//    (new numbers) writes no font. It is rewritten in place, with a larger
//    subset, only when new text needs a glyph it lacks.
//  - Each mark is drawn upright as the page is displayed (/Rotate and an
//    offset /CropBox followed), inside `/OC /<its layer> BDC … EMC`.
//  - Images are image XObjects (RGB, a soft mask for transparency), written
//    once and drawn on every page.
//  - Built on the document's current state, handed back as whole objects for
//    the Render worker's `pagesApply` (one undo step, one incremental Ctrl+S,
//    rule 7; capability modify, rule 9). Cancellable between pages (rule 2).
import { zlibSync } from 'fflate';
import { libraryFamily } from '../../model/fonts/library';
import {
  PAGE_MARKS_KEY,
  SPOTS,
  fillFields,
  imageSize,
  onPage,
  placeMark,
  readStored,
  storedValue,
  type FieldValues,
  type MarkKind,
  type MarkSet,
  type Spot,
  type StoredMarks,
} from '../../model/pageMarks';
import { D, N, PdfRef, PdfStream, isDict, numOf, type PdfDict } from '../../model/pdf/objects';
import { content, fontObjects, type Usage } from '../render/commentFonts/appearance';
import type { CommentFaces, FaceStore } from '../render/commentFonts/faces';
import { layout, type Face } from '../render/commentFonts/layout';
import { catalog, privateOf, withPrivate, type Edit } from './pageContent/edit';
import {
  pageBox,
  readTriya,
  statesOnPage,
  writePage,
  type MarkDrawing,
} from './pageContent/content';
import { groupDict, setGroups } from './pageContent/layers';
import { displayedSize, matrixText, upright } from './pageContent/placement';
import { encodePng } from './png';
import type { JobSlice } from './scheduler';

/** The words a mark writes into the file, from the main thread (rule 11). */
export interface MarkWords {
  /** The /Order heading over the page-mark layers ("Page marks"). */
  heading: string;
  /** Each kind's layer name ("Header & footer", "Page numbers", "Watermark"). */
  layers: Record<MarkKind, string>;
  /** Today, as the {date} field shows it, and the file's name. */
  date: string;
  file: string;
}

/** A picked image, decoded. */
export interface DecodedImage {
  width: number;
  height: number;
  rgb: Uint8Array;
  /** Alpha per pixel, or null when the image is opaque. */
  alpha: Uint8Array | null;
}

/** The marks' kind names in the page data (/K). */
const KIND_TAG: Record<MarkKind, string> = {
  headerFooter: 'HeaderFooter',
  pageNumbers: 'PageNumbers',
  watermark: 'Watermark',
};

const DIGITS = '0123456789';
const LINE_HEIGHT = 1.18;
/** The longer side a picked image is kept at (pixels). */
export const MAX_IMAGE_SIDE = 2400;

/** The stored marks of the document `e` reads (null: none). */
export async function readMarks(e: Edit): Promise<StoredMarks | null> {
  const cat = await catalog(e);
  const priv = await privateOf(e, cat.dict);
  const v = priv ? await e.resolve(priv.get(PAGE_MARKS_KEY)) : undefined;
  if (!isDict(v)) return null;
  const list = await e.resolve(v.get('Sets'));
  const sets = [];
  for (const s of Array.isArray(list) ? list : []) sets.push((await e.resolve(s)) ?? null);
  const m = readStored(v, sets);
  return m?.sets.length ? m : null;
}

/** A stored image as a PNG, for the dialog's preview (null: not one we wrote). */
export async function imagePng(e: Edit, ref: number): Promise<Uint8Array | null> {
  const s = await e.get(ref);
  if (!(s instanceof PdfStream)) return null;
  const w = numOf(s.dict.get('Width')) ?? 0;
  const h = numOf(s.dict.get('Height')) ?? 0;
  if (!w || !h || w * h > MAX_IMAGE_SIDE * MAX_IMAGE_SIDE) return null;
  const rgb = await e.data(new PdfRef(ref));
  if (!rgb || rgb.length < w * h * 3) return null;
  const mask = s.dict.get('SMask');
  const alpha = mask instanceof PdfRef ? await e.data(mask) : null;
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = rgb[i * 3] ?? 0;
    rgba[i * 4 + 1] = rgb[i * 3 + 1] ?? 0;
    rgba[i * 4 + 2] = rgb[i * 3 + 2] ?? 0;
    rgba[i * 4 + 3] = alpha && alpha.length >= w * h ? (alpha[i] ?? 255) : 255;
  }
  return encodePng(rgba, w, h);
}

/** A picked JPG or PNG decoded in the worker (EXIF turn applied), at most MAX_IMAGE_SIDE. */
export async function decodeImage(bytes: ArrayBuffer): Promise<DecodedImage> {
  const bmp = await createImageBitmap(new Blob([bytes]), { imageOrientation: 'from-image' });
  try {
    const k = Math.min(1, MAX_IMAGE_SIDE / Math.max(bmp.width, bmp.height));
    const width = Math.max(1, Math.round(bmp.width * k));
    const height = Math.max(1, Math.round(bmp.height * k));
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no canvas');
    ctx.drawImage(bmp, 0, 0, width, height);
    const px = ctx.getImageData(0, 0, width, height).data;
    const rgb = new Uint8Array(width * height * 3);
    const alpha = new Uint8Array(width * height);
    let opaque = true;
    for (let i = 0; i < width * height; i++) {
      rgb[i * 3] = px[i * 4] ?? 0;
      rgb[i * 3 + 1] = px[i * 4 + 1] ?? 0;
      rgb[i * 3 + 2] = px[i * 4 + 2] ?? 0;
      const a = px[i * 4 + 3] ?? 255;
      alpha[i] = a;
      if (a !== 255) opaque = false;
    }
    return { width, height, rgb, alpha: opaque ? null : alpha };
  } finally {
    bmp.close();
  }
}

/** An image XObject (and its soft mask) for a decoded image (form fields' pictures too, M16-09). */
export function writeImage(e: Edit, img: DecodedImage): PdfRef {
  const flate = (data: Uint8Array) => zlibSync(data, { level: 6 });
  const base = {
    Type: N('XObject'),
    Subtype: N('Image'),
    Width: img.width,
    Height: img.height,
    BitsPerComponent: 8,
    Filter: N('FlateDecode'),
  };
  const dict = D({ ...base, ColorSpace: N('DeviceRGB') });
  if (img.alpha) {
    const mask = e.rawStream(D({ ...base, ColorSpace: N('DeviceGray') }), flate(img.alpha));
    dict.set('SMask', mask);
  }
  return e.rawStream(dict, flate(img.rgb));
}

/** Glyph ids a font object already holds (its /W), by its Type0 object. */
async function heldGlyphs(e: Edit, type0: number): Promise<Set<number>> {
  const t0 = await e.get(type0);
  const df = isDict(t0) ? await e.resolve(t0.get('DescendantFonts')) : undefined;
  const cid = Array.isArray(df) ? await e.resolve(df[0]) : undefined;
  const w = isDict(cid) ? await e.resolve(cid.get('W')) : undefined;
  const out = new Set<number>();
  if (!Array.isArray(w)) return out;
  for (let i = 0; i + 1 < w.length; i += 2) {
    const start = numOf(w[i]) ?? 0;
    const widths = w[i + 1];
    if (Array.isArray(widths)) widths.forEach((_, k) => out.add(start + k));
  }
  return out;
}

/** A font's other four object numbers (rewritten in place with a larger subset). */
async function fontNums(
  e: Edit,
  type0: number,
): Promise<{ type0: number; cid: number; desc: number; file: number; tounicode: number } | null> {
  const t0 = await e.get(type0);
  if (!isDict(t0)) return null;
  const df = await e.resolve(t0.get('DescendantFonts'));
  const cidRef = Array.isArray(df) ? df[0] : undefined;
  const cid = await e.resolve(cidRef);
  const fd = isDict(cid) ? cid.get('FontDescriptor') : undefined;
  const desc = await e.resolve(fd);
  const ff = isDict(desc) ? desc.get('FontFile2') : undefined;
  const tu = t0.get('ToUnicode');
  if (!(cidRef instanceof PdfRef) || !(fd instanceof PdfRef) || !(ff instanceof PdfRef))
    return null;
  if (!(tu instanceof PdfRef)) return null;
  return { type0, cid: cidRef.num, desc: fd.num, file: ff.num, tounicode: tu.num };
}

/** The face key fonts are stored under (a library file and weight). */
const faceKey = (f: Face): string => f.id;

export interface WriteMarks {
  /** Every set the document should have (a kind left out is removed). */
  sets: MarkSet[];
  words: MarkWords;
  /** Newly picked images, decoded, by kind. */
  images: Partial<Record<MarkKind, DecodedImage>>;
  /** Take today's date and the file name now (a new mark, Update); else keep the stored ones. */
  refresh: boolean;
  /** Each page's sheet number ('' for none). */
  sheets: string[];
  now: string;
}

export interface MarksResult {
  /** Pages written. */
  pages: number[];
}

/**
 * Draws `req.sets` on the pages they cover and removes what is no longer
 * wanted. Layers, images and fonts already there are reused (rewritten in
 * place when they change); new ones are made.
 */
export async function writeMarks(
  e: Edit,
  faces: FaceStore,
  req: WriteMarks,
  slice: JobSlice,
  progress: (p: { done: number; total: number }) => void,
): Promise<MarksResult> {
  const old = await readMarks(e);
  const pages = await e.r.pages();
  const total = pages.length;
  const fields: FieldValues = {
    sheets: req.sheets,
    date: req.refresh || !old ? req.words.date : old.date,
    file: req.refresh || !old ? req.words.file : old.file,
  };

  // Layers (one per kind) and images.
  const sets: MarkSet[] = [];
  for (const s0 of req.sets) {
    const before = old?.sets.find((o) => o.kind === s0.kind);
    const layerNum = before?.layer ?? s0.layer;
    const existing = layerNum !== undefined ? await e.get(layerNum) : null;
    const group = groupDict(
      req.words.layers[s0.kind],
      s0.usage,
      isDict(existing) ? existing : undefined,
    );
    const layer =
      isDict(existing) && layerNum !== undefined ? e.put(layerNum, group) : e.add(group);
    const s: MarkSet = { ...s0, layer: layer.num };
    const picked = req.images[s.kind];
    if (picked && s.image) {
      s.image = { ...s.image, ref: writeImage(e, picked).num, px: [picked.width, picked.height] };
    } else if (s.image?.ref === null) {
      delete s.image;
    }
    sets.push(s);
  }
  const removed: number[] = [];
  for (const o of old?.sets ?? [])
    if (o.layer !== undefined && !sets.some((s) => s.kind === o.kind)) removed.push(o.layer);
  await setGroups(
    e,
    sets.map((s) => ({ ref: new PdfRef(s.layer ?? 0), usage: s.usage })),
    removed,
    req.words.heading,
  );
  // Opacity once per set (an ExtGState shared by every page, kept while it is the same).
  const states = new Map<MarkKind, PdfRef>();
  for (const s of sets) {
    if (s.opacity >= 1) {
      delete s.state;
      continue;
    }
    const before = old?.sets.find((o) => o.kind === s.kind)?.state;
    const had = before !== undefined ? await e.get(before) : null;
    const same = isDict(had) && Math.abs((numOf(had.get('ca')) ?? -1) - s.opacity) < 1e-4;
    const ref =
      same && before !== undefined
        ? new PdfRef(before)
        : e.add(D({ Type: N('ExtGState'), ca: s.opacity, CA: s.opacity }));
    s.state = ref.num;
    states.set(s.kind, ref);
  }

  // Faces: every text of every page shaped first, so the subset holds the union.
  const familyText = new Map<string, string>();
  const textsOf = (s: MarkSet): string[] =>
    s.kind === 'watermark'
      ? [s.watermark ?? '']
      : SPOTS.map((p) => s.texts[p] ?? '').filter((t) => t.trim() !== '');
  for (const s of sets) {
    const t = textsOf(s).join(' ');
    if (!t.trim()) continue;
    familyText.set(
      s.family,
      `${familyText.get(s.family) ?? ''} ${t} ${DIGITS} ${fields.sheets.join(' ')} ${fields.date} ${fields.file}`,
    );
  }
  const prepared = new Map<string, CommentFaces>();
  for (const [id, text] of familyText) {
    const fam = libraryFamily(id) ?? libraryFamily('inter');
    if (!fam) throw new Error('no font family');
    prepared.set(id, await faces.prepare(fam, false, false, text));
  }

  interface Drawn {
    page: number;
    set: MarkSet;
    ops: string[];
    names: Map<Face, string>[];
  }
  const drawn: Drawn[] = [];
  const union: Usage = new Map();
  const addUsage = (u: Usage) => {
    for (const [f, m] of u) {
      const all = union.get(f) ?? new Map<number, string>();
      union.set(f, all);
      for (const [g, t] of m) if (!all.get(g)) all.set(g, t);
    }
  };
  // The digits are always in the subset, so new page numbers never need a new font.
  for (const p of prepared.values()) addUsage(textOps(DIGITS, p, 10, [0, 0, 0]).usage);

  const pageInfo: { num: number; dict: PdfDict; W: number; H: number; up: string }[] = [];
  for (let i = 0; i < total; i++) {
    if (i % 50 === 0) await slice.checkpoint();
    const pg = pages[i];
    if (!pg) continue;
    const dict = (await e.get(pg.num)) as PdfDict;
    const box = await pageBox(e, dict);
    const { w: W, h: H } = displayedSize(box.crop, box.rotate);
    pageInfo.push({ num: pg.num, dict, W, H, up: matrixText(upright(box.crop, box.rotate)) });
    for (const s of sets) {
      if (!onPage(s, i)) continue;
      const ops: string[] = [];
      const names: Map<Face, string>[] = [];
      const p = prepared.get(s.family);
      const textAt = (text: string, at: Spot | 'centre' | 'diagonal') => {
        if (!p) return;
        const filled = fillFields(text, i, total, fields);
        const t = textOps(filled, p, s.size, s.colour);
        addUsage(t.usage);
        const pos = placeMark(at, W, H, t.width, t.height, s.margin);
        const rad = (pos.turn * Math.PI) / 180;
        const m = [Math.cos(rad), Math.sin(rad), -Math.sin(rad), Math.cos(rad), pos.x, pos.y];
        ops.push(
          `q ${matrixText(m as [number, number, number, number, number, number])} cm ${t.ops} Q`,
        );
        names.push(t.names);
      };
      if (s.kind === 'watermark') {
        if (s.image?.ref != null) {
          const { w, h } = imageSize(s, W);
          const pos = placeMark(s.place ?? 'centre', W, H, w, h, 0);
          const rad = (pos.turn * Math.PI) / 180;
          ops.push(imageOps(s.image.ref, w, h, pos.x, pos.y, rad));
        } else if ((s.watermark ?? '').trim()) textAt(s.watermark ?? '', s.place ?? 'centre');
      } else {
        for (const spot of SPOTS) {
          const text = s.texts[spot];
          if (text?.trim()) textAt(text, spot);
        }
        if (s.image?.ref != null) {
          const { w, h } = imageSize(s, W);
          const pos = placeMark(s.image.spot ?? 'top-left', W, H, w, h, s.margin);
          ops.push(imageOps(s.image.ref, w, h, pos.x, pos.y, 0));
        }
      }
      if (ops.length) drawn.push({ page: i, set: s, ops, names });
    }
  }

  // Fonts: one object set per face, written only when it lacks a glyph now used.
  const fontRefs = new Map<string, number>(old?.fonts ?? []);
  const sub = [...prepared.values()][0]?.sub;
  for (const [face, used] of union) {
    const key = faceKey(face);
    const had = fontRefs.get(key);
    if (had !== undefined) {
      const held = await heldGlyphs(e, had);
      if ([...used.keys()].every((g) => held.has(g))) continue;
    }
    if (!sub) throw new Error('no subsetter');
    const nums = had !== undefined ? await fontNums(e, had) : null;
    let first: number | Exclude<typeof nums, null>;
    if (nums) first = nums;
    else {
      first = e.alloc();
      for (let j = 0; j < 4; j++) e.alloc();
    }
    const r = fontObjects(face, used, first, sub, { italic: false });
    for (const o of r.objects) e.putSerialized(o);
    fontRefs.set(key, r.type0.num);
  }
  // Fonts no set uses any more are left out of the list (their objects stay unused).
  const usedKeys = new Set([...union.keys()].map(faceKey));
  for (const k of [...fontRefs.keys()]) if (!usedKeys.has(k)) fontRefs.delete(k);

  // The pages.
  const byPage = new Map<number, Drawn[]>();
  for (const d of drawn) byPage.set(d.page, [...(byPage.get(d.page) ?? []), d]);
  const written: number[] = [];
  for (let i = 0; i < pageInfo.length; i++) {
    if (i % 20 === 0) {
      await slice.checkpoint();
      progress({ done: i, total: pageInfo.length });
    }
    const info = pageInfo[i];
    if (!info) continue;
    const list = byPage.get(i) ?? [];
    const marks: MarkDrawing[] = list.map((d) => {
      const fonts: PdfRef[] = [];
      const body = d.ops
        .map((op, k) => {
          let out = op;
          const names = d.names[k];
          if (names)
            for (const [face, name] of names) {
              const num = fontRefs.get(faceKey(face));
              if (num === undefined) continue;
              const ref = new PdfRef(num);
              out = out.replaceAll(`/${name} `, `/TrF${String(num)} `);
              if (!fonts.some((f) => f.num === num)) fonts.push(ref);
            }
          return out;
        })
        .join(' ');
      const st = states.get(d.set.kind);
      const img = d.set.image?.ref;
      return {
        id: d.set.kind,
        layer: new PdfRef(d.set.layer ?? 0),
        kind: KIND_TAG[d.set.kind],
        ops: `${info.up} cm ${st ? `/TrG${String(st.num)} gs ` : ''}${body}`,
        fonts,
        images: img != null ? [new PdfRef(img)] : [],
        states: st ? [st] : [],
      };
    });
    const triya = await readTriya(e, info.dict);
    if (!marks.length && !triya.marks.length) continue;
    const gs = await statesOnPage(e, info.dict);
    const changed = await writePage(e, info.num, info.dict, {
      imports: triya.imports,
      marks,
      stateFor: (o) => (o >= 1 ? null : (gs.get(Math.round(o * 1000)) ?? null)),
      now: req.now,
    });
    if (changed) written.push(i);
  }
  progress({ done: pageInfo.length, total: pageInfo.length });

  // The settings, for Update, Remove and the update after a page operation.
  const cat = await catalog(e);
  const value = storedValue({ sets, date: fields.date, file: fields.file, fonts: fontRefs });
  await withPrivate(
    e,
    cat.dict,
    (priv) => {
      if (value) priv.set(PAGE_MARKS_KEY, value);
      else priv.delete(PAGE_MARKS_KEY);
    },
    req.now,
  );
  e.put(cat.ref.num, cat.dict);
  return { pages: written };
}

/** A line of text in a face, centred on the origin, y up; its size and the glyphs it uses. */
function textOps(
  text: string,
  p: CommentFaces,
  size: number,
  colour: [number, number, number],
): { ops: string; usage: Usage; names: Map<Face, string>; width: number; height: number } {
  const lines = layout(text, p.primary, p.fallbacks, size, 1e6);
  const width = Math.max(...lines.map((l) => l.width), 1) + 2;
  const height = lines.length * size * LINE_HEIGHT + 2;
  const c = content(lines, {
    textBox: [-width / 2, -height / 2, width / 2, height / 2],
    text: colour,
    align: 1,
    valign: 1,
    size,
    lineHeight: LINE_HEIGHT,
    primary: p.primary,
    synthetic: p.synthetic,
  });
  const ops = c.ops
    .replace(/^\/Tx BMC /u, '')
    .replace(/\s*EMC\s*$/u, '')
    .replace(/\n/gu, ' ');
  return { ops, usage: c.usage, names: c.names, width, height };
}

/** An image drawn `w` × `h` centred at (x, y), turned `rad` counter-clockwise. */
function imageOps(ref: number, w: number, h: number, x: number, y: number, rad: number): string {
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  // Unit square → centred box → turned → placed.
  const m: [number, number, number, number, number, number] = [
    w * cos,
    w * sin,
    -h * sin,
    h * cos,
    x - (w * cos - h * sin) / 2,
    y - (w * sin + h * cos) / 2,
  ];
  return `q ${matrixText(m)} cm /TrI${String(ref)} Do Q`;
}
