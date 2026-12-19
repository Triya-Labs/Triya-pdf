// A stamp design drawn as vector content (M16-13, D-98, ADR-039 Amendment 2
// decision 1; spike S38's draw.ts), as the appearance writer draws
// measurement captions (ADR-035): text shaped by HarfBuzz in two shipped
// fonts (the title's and the body's, with the library's fallbacks for
// symbols and other scripts), glyph ids with subset fonts
// (commentFonts/appearance.ts `content`), the border shape, a light tint,
// the symbol and a sign-off table's hairlines, all in the stamp's own box
// (origin at the bottom left, natural size). Loaded by the Render worker on
// first use (its own chunk, cached offline in the background with HarfBuzz
// and the fonts, src/sw/precacheSplit.ts).
//
// Also the maker's preview and the tool's ghost: the same drawing as a
// one-page PDF of its own (never the person's document), drawn by PDFium.
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { zlibSync } from 'fflate';
import { libraryFamily } from '../../../model/fonts/library';
import {
  PdfName,
  PdfRef,
  serialize,
  type PdfDict,
  type PdfValue,
} from '../../../model/pdf/objects';
import {
  borderWidths,
  DEFAULT_TITLE_FONT,
  designFrom,
  faceFor,
  layOut,
  textsByRole,
  type Laid,
  type Measure,
  type Role,
  type StampDesign,
  type TextSize,
} from '../../../model/stamps/design';
import { symbolOps } from '../../../model/stamps/symbols';
import { cleanValues, fill } from '../../../model/stamps/values';
import { content, fontObjects, type Usage } from '../commentFonts/appearance';
import type { CommentFaces, FaceStore } from '../commentFonts/faces';
import type { Subsetter } from '../commentFonts/hbsubset';
import { layout, type Face, type Line } from '../commentFonts/layout';
import { rawCall } from '../pdfium';
import { concatBytes, encodeLatin1 } from '../save/bytes';

/** The tint inside a stamp's shape, and a sign-off table's hairlines (see-through). */
export const TINT_ALPHA = 0.08;
export const RULE_ALPHA = 0.55;
/** A filled-in value's ink (dark slate), apart from the stamp's colour. */
const DARK: [number, number, number] = [0.118, 0.161, 0.231];

export interface StampDrawing {
  /** Natural size (points). */
  width: number;
  height: number;
  /** Content ops in the stamp's box. */
  ops: string;
  usage: Usage;
  names: Map<Face, string>;
  /** /ExtGState only; `assemble` adds the fonts. */
  resources: PdfDict;
  sub: Subsetter;
  laid: Laid;
}

const f = (n: number): string => {
  const r = Math.round(n * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
};

export function rgbOf(hex: string): [number, number, number] {
  const h = /^#?([0-9a-f]{6})$/iu.exec(hex)?.[1] ?? '000000';
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
}
const c3 = (c: readonly number[]): string => c.map(f).join(' ');

/** Capitals' height of a face, in font units (OS/2 sCapHeight, else 70 % of the ascender). */
function capUnits(face: Face): number {
  const os2 = face.font.face.referenceTable('OS/2');
  if (os2 && os2.length > 90) {
    const v = new DataView(os2.buffer, os2.byteOffset, os2.byteLength);
    if (v.getUint16(0) >= 2) {
      const cap = v.getInt16(88);
      if (cap > 0) return cap;
    }
  }
  return face.ascender * 0.7;
}

/** The faces each role needs, loaded (HarfBuzz and the shipped font files). */
async function facesFor(store: FaceStore, d: StampDesign): Promise<Map<Role, CommentFaces>> {
  const out = new Map<Role, CommentFaces>();
  for (const [role, texts] of textsByRole(d)) {
    const want = faceFor(d, role);
    const fam = libraryFamily(want.family) ?? libraryFamily(DEFAULT_TITLE_FONT);
    if (!fam) throw new Error('no shipped font');
    out.set(role, await store.prepare(fam, want.bold, false, texts.join('\n')));
  }
  return out;
}

function line(faces: CommentFaces, text: string, size: number): Line {
  const l = layout(text, faces.primary, faces.fallbacks, size, 100_000)[0];
  return l ?? { glyphs: [], width: 0, text };
}

function measurer(faces: Map<Role, CommentFaces>): Measure {
  return (text, role, size): TextSize => {
    const fc = faces.get(role) ?? faces.get('title') ?? [...faces.values()][0];
    if (!fc) throw new Error(`no faces for ${role}`);
    const p = fc.primary;
    return {
      width: line(fc, text, size).width,
      ascent: (p.ascender / p.upem) * size,
      descent: (-p.descender / p.upem) * size,
      cap: (capUnits(p) / p.upem) * size,
    };
  };
}

/** A filled design's natural size (points), laid out with the shipped fonts. */
export async function stampSize(
  store: FaceStore,
  d: StampDesign,
): Promise<{ width: number; height: number }> {
  const laid = layOut(d, measurer(await facesFor(store, d)));
  return { width: laid.width, height: laid.height };
}

/** The outline of the design's shape, inset by `inset` points. */
function shapePath(d: StampDesign, frame: Laid['frame'], inset: number): string {
  const [x0, y0, x1, y1] = frame;
  const a = x0 + inset;
  const b = y0 + inset;
  const w = x1 - x0 - 2 * inset;
  const h = y1 - y0 - 2 * inset;
  if (d.shape === 'oval') {
    const rx = w / 2;
    const ry = h / 2;
    const cx = a + rx;
    const cy = b + ry;
    const kx = 0.5523 * rx;
    const ky = 0.5523 * ry;
    return [
      `${f(cx + rx)} ${f(cy)} m`,
      `${f(cx + rx)} ${f(cy + ky)} ${f(cx + kx)} ${f(cy + ry)} ${f(cx)} ${f(cy + ry)} c`,
      `${f(cx - kx)} ${f(cy + ry)} ${f(cx - rx)} ${f(cy + ky)} ${f(cx - rx)} ${f(cy)} c`,
      `${f(cx - rx)} ${f(cy - ky)} ${f(cx - kx)} ${f(cy - ry)} ${f(cx)} ${f(cy - ry)} c`,
      `${f(cx + kx)} ${f(cy - ry)} ${f(cx + rx)} ${f(cy - ky)} ${f(cx + rx)} ${f(cy)} c h`,
    ].join(' ');
  }
  if (d.shape === 'rounded') {
    const r = Math.max(0, Math.min(7 - inset * 0.6, h / 2, w / 2));
    const k = 0.5523 * r;
    return [
      `${f(a + r)} ${f(b)} m ${f(a + w - r)} ${f(b)} l`,
      `${f(a + w - r + k)} ${f(b)} ${f(a + w)} ${f(b + r - k)} ${f(a + w)} ${f(b + r)} c`,
      `${f(a + w)} ${f(b + h - r)} l`,
      `${f(a + w)} ${f(b + h - r + k)} ${f(a + w - r + k)} ${f(b + h)} ${f(a + w - r)} ${f(b + h)} c`,
      `${f(a + r)} ${f(b + h)} l`,
      `${f(a + r - k)} ${f(b + h)} ${f(a)} ${f(b + h - r + k)} ${f(a)} ${f(b + h - r)} c`,
      `${f(a)} ${f(b + r)} l`,
      `${f(a)} ${f(b + r - k)} ${f(a + r - k)} ${f(b)} ${f(a + r)} ${f(b)} c h`,
    ].join(' ');
  }
  return `${f(a)} ${f(b)} ${f(w)} ${f(h)} re`;
}

/** The filled design laid out with real fonts and drawn. */
export async function drawStamp(store: FaceStore, d: StampDesign): Promise<StampDrawing> {
  const faces = await facesFor(store, d);
  const laid = layOut(d, measurer(faces));
  const color = rgbOf(d.color);
  const ops: string[] = [];
  const gs = new Map<string, PdfValue>();
  const state = (name: string, ca: number, CA: number): void => {
    gs.set(
      name,
      new Map<string, PdfValue>([
        ['Type', new PdfName('ExtGState')],
        ['ca', ca],
        ['CA', CA],
      ]),
    );
  };
  // 1. The shape: a light tint, then the border (a double border's inner line inset).
  if (d.shape !== 'none') {
    state('TSTint', TINT_ALPHA, 1);
    ops.push(`q /TSTint gs ${c3(color)} rg ${shapePath(d, laid.frame, 0)} f Q`);
    const bw = borderWidths(d.border);
    const dash = d.border === 'dashed' ? '[5 3] 0 d ' : '';
    ops.push(`q ${c3(color)} RG ${f(bw.outer)} w ${dash}1 j ${shapePath(d, laid.frame, 0)} S Q`);
    if (bw.inner)
      ops.push(
        `q ${c3(color)} RG ${f(bw.inner)} w 1 j ${shapePath(d, laid.frame, bw.outer / 2 + bw.inset)} S Q`,
      );
  }
  // 2. A sign-off table's hairlines.
  if (laid.rules.length) {
    state('TSRule', 1, RULE_ALPHA);
    ops.push(
      `q /TSRule gs ${c3(color)} RG 0.6 w ${laid.rules
        .map(([a, b, c, e]) => `${f(a)} ${f(b)} m ${f(c)} ${f(e)} l`)
        .join(' ')} S Q`,
    );
  }
  // 3. The symbol.
  if (laid.symbol)
    ops.push(
      symbolOps(laid.symbol.name, laid.symbol.x, laid.symbol.y, laid.symbol.size, c3(color)),
    );
  // 4. The text, one block per line; one font name per face across the blocks.
  const usage: Usage = new Map();
  const names = new Map<Face, string>();
  let sub: Subsetter | null = null;
  for (const t of laid.texts) {
    const fc = faces.get(t.role);
    if (!fc) continue;
    sub = fc.sub;
    const ln = line(fc, t.text, t.size);
    const p = fc.primary;
    const asc = (p.ascender / p.upem) * t.size;
    const desc = (-p.descender / p.upem) * t.size;
    const m = t.size * 0.6;
    const block = content([ln], {
      textBox: [t.x - 2, t.y - desc - m, t.x + ln.width + 2, t.y + asc + m],
      text: t.ink === 'dark' ? DARK : color,
      align: 0,
      valign: 0,
      size: t.size,
      lineHeight: (asc + desc + 2 * m) / t.size,
      primary: p,
      synthetic: fc.synthetic,
    });
    // content() starts its text at the box's left edge: the box was widened by
    // 2 points, so the text moves back by them.
    const local = new Map<string, string>();
    for (const [face, n] of block.names) {
      let g = names.get(face);
      if (!g) names.set(face, (g = `TS${String(names.size + 1)}`));
      local.set(n, g);
    }
    ops.push(
      `q 1 0 0 1 2 0 cm\n${block.ops.replace(/\/(F\d+) (?=[\d.]+ Tf)/gu, (_, n: string) => `/${local.get(n) ?? n} `)}\nQ`,
    );
    for (const [face, used] of block.usage) {
      const all = usage.get(face) ?? new Map<number, string>();
      for (const [gid, text] of used) if (!all.get(gid)) all.set(gid, text);
      usage.set(face, all);
    }
  }
  sub ??= [...faces.values()][0]?.sub ?? null;
  if (!sub) throw new Error('a stamp without faces');
  const resources: PdfDict = new Map<string, PdfValue>();
  if (gs.size) resources.set('ExtGState', gs);
  return {
    width: laid.width,
    height: laid.height,
    ops: ops.join('\n'),
    usage,
    names,
    resources,
    sub,
    laid,
  };
}

/**
 * An annotation's `stamp` field (the design with its `{token}`s and the
 * values) checked, filled and drawn; null when it is not a design.
 */
export async function drawField(
  store: FaceStore,
  field: { template: unknown; values: unknown },
): Promise<StampDrawing | null> {
  const t = designFrom(field.template);
  if (!t) return null;
  const v =
    field.values && typeof field.values === 'object'
      ? cleanValues(t, field.values as Record<string, unknown>)
      : {};
  return drawStamp(store, fill(t, v));
}

// ------------------------------------------------------------------ the preview

/** The drawing as a one-page PDF of its own, the page its natural size. */
export function previewFile(d: StampDrawing): Uint8Array {
  const parts: Uint8Array[] = [encodeLatin1('%PDF-1.7\n%\u00e2\u00e3\u00cf\u00d3\n')];
  const offsets: number[] = [];
  let at = parts[0]?.length ?? 0;
  const add = (bytes: Uint8Array): void => {
    offsets.push(at);
    parts.push(bytes);
    at += bytes.length;
  };
  const obj = (num: number, body: string): Uint8Array =>
    encodeLatin1(`${String(num)} 0 obj\n${body}\nendobj\n`);
  // 1 catalog, 2 pages, 3 page, 4 content; fonts from 5 on (five objects a face).
  const fonts = new Map<string, PdfValue>();
  const fontParts: Uint8Array[] = [];
  let next = 5;
  for (const [face, used] of d.usage) {
    const r = fontObjects(face, used, next, d.sub, { italic: false });
    fonts.set(d.names.get(face) ?? 'TS0', r.type0);
    fontParts.push(...r.objects.map((o) => concatBytes([o, encodeLatin1('\n')])));
    next += 5;
  }
  const resources: PdfDict = new Map(d.resources);
  resources.set('Font', fonts);
  const body = zlibSync(encodeLatin1(`${d.ops}\n`));
  add(obj(1, '<< /Type /Catalog /Pages 2 0 R >>'));
  add(obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'));
  const page: PdfDict = new Map<string, PdfValue>([
    ['Type', new PdfName('Page')],
    ['Parent', new PdfRef(2, 0)],
    ['MediaBox', [0, 0, Math.round(d.width * 1000) / 1000, Math.round(d.height * 1000) / 1000]],
    ['Resources', resources],
    ['Contents', new PdfRef(4, 0)],
  ]);
  add(obj(3, serialize(page)));
  add(
    concatBytes([
      encodeLatin1(`4 0 obj\n<< /Length ${String(body.length)} /Filter /FlateDecode >>\nstream\n`),
      body,
      encodeLatin1('\nendstream\nendobj\n'),
    ]),
  );
  for (const p of fontParts) add(p);
  const size = offsets.length + 1;
  const xref = [
    'xref',
    `0 ${String(size)}`,
    '0000000000 65535 f ',
    ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n `),
    'trailer',
    `<< /Size ${String(size)} /Root 1 0 R >>`,
    'startxref',
    String(at),
    '%%EOF',
    '',
  ].join('\n');
  parts.push(encodeLatin1(xref));
  return concatBytes(parts);
}

const FPDF_ANNOT = 0x01;
const FPDF_LCD_TEXT = 0x02;
const FPDF_REVERSE_BYTE_ORDER = 0x10;
const FPDFBitmap_BGRA = 4;
/** The largest preview drawn (pixels a side). */
const MAX_PX = 2048;

interface Heap {
  wasmExports: { malloc(n: number): number; free(p: number): void };
  HEAPU8: Uint8Array;
}

/**
 * The preview file drawn at `scale` pixels per point on a see-through
 * background, RGBA (not premultiplied), in a document of its own.
 */
export function renderPreview(
  mod: WrappedPdfiumModule,
  file: Uint8Array,
  scale: number,
): { data: Uint8ClampedArray<ArrayBuffer>; width: number; height: number } {
  const heap = mod.pdfium as unknown as Heap;
  const ptr = heap.wasmExports.malloc(file.length);
  heap.HEAPU8.set(file, ptr);
  try {
    const doc = rawCall(mod, 'FPDF_LoadMemDocument', ptr, file.length, '');
    if (!doc) throw new Error('preview: not opened');
    try {
      const page = rawCall(mod, 'FPDF_LoadPage', doc, 0);
      if (!page) throw new Error('preview: no page');
      try {
        const pw = rawCall(mod, 'FPDF_GetPageWidthF', page);
        const ph = rawCall(mod, 'FPDF_GetPageHeightF', page);
        const k = Math.min(scale, MAX_PX / Math.max(pw, ph, 1));
        const width = Math.max(1, Math.round(pw * k));
        const height = Math.max(1, Math.round(ph * k));
        const bmp = rawCall(mod, 'FPDFBitmap_CreateEx', width, height, FPDFBitmap_BGRA, 0, 0);
        if (!bmp) throw new Error('preview: no bitmap');
        try {
          rawCall(mod, 'FPDFBitmap_FillRect', bmp, 0, 0, width, height, 0);
          rawCall(
            mod,
            'FPDF_RenderPageBitmap',
            bmp,
            page,
            0,
            0,
            width,
            height,
            0,
            (FPDF_ANNOT | FPDF_REVERSE_BYTE_ORDER) & ~FPDF_LCD_TEXT,
          );
          const buf = rawCall(mod, 'FPDFBitmap_GetBuffer', bmp);
          const stride = rawCall(mod, 'FPDFBitmap_GetStride', bmp);
          // HEAPU8 is read after the render (the heap may have grown).
          const px = (mod.pdfium as unknown as Heap).HEAPU8;
          const out = new Uint8ClampedArray(width * height * 4);
          for (let y = 0; y < height; y++)
            out.set(px.subarray(buf + y * stride, buf + y * stride + width * 4), y * width * 4);
          return { data: out, width, height };
        } finally {
          rawCall(mod, 'FPDFBitmap_Destroy', bmp);
        }
      } finally {
        rawCall(mod, 'FPDF_ClosePage', page);
      }
    } finally {
      rawCall(mod, 'FPDF_CloseDocument', doc);
    }
  } finally {
    heap.wasmExports.free(ptr);
  }
}

/** RGBA as PNG bytes (OffscreenCanvas: in the worker, off the main thread). */
export async function pngOf(img: {
  data: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
}): Promise<ArrayBuffer> {
  const canvas = new OffscreenCanvas(img.width, img.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('preview: no 2d context');
  ctx.putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  return blob.arrayBuffer();
}

/** Each filled design's natural size (null: not a design, or it could not be laid out). */
export async function sizesOf(
  store: FaceStore,
  designs: readonly unknown[],
): Promise<({ width: number; height: number } | null)[]> {
  const out: ({ width: number; height: number } | null)[] = [];
  for (const v of designs) {
    const d = designFrom(v);
    out.push(d ? await stampSize(store, d).catch(() => null) : null);
  }
  return out;
}

/** A filled design as a PNG at `scale` pixels a point, with its natural size. */
export async function previewPng(
  mod: WrappedPdfiumModule,
  store: FaceStore,
  design: unknown,
  scale: number,
): Promise<{ png: ArrayBuffer; width: number; height: number }> {
  const d = designFrom(design);
  if (!d) throw new Error('not a stamp design');
  const drawing = await drawStamp(store, d);
  const img = renderPreview(mod, previewFile(drawing), scale);
  return { png: await pngOf(img), width: drawing.width, height: drawing.height };
}
