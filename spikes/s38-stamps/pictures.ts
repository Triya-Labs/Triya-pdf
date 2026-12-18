/* eslint-disable @typescript-eslint/no-non-null-assertion -- spike code: indexes in range */
// Spike S38 (M16-03, D-98): picture stamps. Today's Image Stamp route (M3-14,
// features/stamps/imageStamp.ts) hands EmbedPDF the file: a PNG or JPG
// becomes an image object in the Stamp's appearance, a PDF's first page a
// form (EPDFAnnot_SetAppearanceFromPage). From Page Area (M16-15) can go two
// ways, which the spike compares for sharpness and size:
//
//   picture  the area drawn by PDFium at 300 dpi, then the PNG route;
//   vector   the page imported into a one-page document cropped to the area,
//            then the PDF route (sharp at any zoom, but it carries the whole
//            page's content and fonts, clipped).
//
// The pictures are self-made in code (rule 13); the JPG is encoded by
// Chromium's canvas (Playwright, the spike's own tooling, never the app).
import { PdfAnnotationSubtype } from '@embedpdf/models';
import { chromium } from 'playwright';
import { Doc, num } from '../../e2e/fixtures/comparison-corpus/pdf.ts';
import { docPtrOf, rawCall } from '../../src/workers/render/pdfium.ts';
import { FPDF_NO_INCREMENTAL, saveWithFlags } from '../../src/workers/render/save/writer.ts';
import { encodePng } from '../../src/workers/work/png.ts';
import type { Engine } from '../s34-measure-markups/engine.ts';
import type { Session } from '../s36-page-content/session.ts';
import type { Box } from './geometry.ts';
import { AUTHOR, WHEN } from './place.ts';

interface Heap {
  wasmExports: { malloc(n: number): number; free(p: number): void };
  HEAPU8: Uint8Array;
}

export interface Picture {
  width: number;
  height: number;
  rgba: Uint8Array;
}

const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

/**
 * A round "site office" seal in green with see-through corners and ring gaps
 * (the soft mask), drawn per pixel with smooth edges.
 */
export function seal(size = 360): Picture {
  const rgba = new Uint8Array(size * size * 4);
  const r = size / 2;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const o = (y * size + x) * 4;
      const dx = x + 0.5 - r;
      const dy = y + 0.5 - r;
      const d = Math.hypot(dx, dy);
      const band = (a: number, b: number) =>
        Math.max(0, Math.min(1, d - a + 0.5)) * Math.max(0, Math.min(1, b - d + 0.5));
      // Outer ring, inner ring, a star in the middle (polar test), 24 dots on a circle.
      let a = band(r * 0.86, r * 0.98) + band(r * 0.6, r * 0.66);
      const ang = Math.atan2(dy, dx);
      const k = Math.cos(5 * (ang + Math.PI / 2)) * 0.5 + 0.5;
      const star = r * (0.22 + 0.22 * k);
      a += Math.max(0, Math.min(1, star - d + 0.5));
      const step = (Math.PI * 2) / 24;
      const near = Math.round(ang / step) * step;
      const px = r * 0.76 * Math.cos(near);
      const py = r * 0.76 * Math.sin(near);
      a += Math.max(0, Math.min(1, r * 0.035 - Math.hypot(dx - px, dy - py) + 0.5));
      a = Math.min(1, a);
      rgba[o] = 21;
      rgba[o + 1] = 128;
      rgba[o + 2] = 61;
      rgba[o + 3] = clamp(a * 235);
    }
  return { width: size, height: size, rgba };
}

/** A made-up site photo (opaque): sky, ground, a building with windows, a crane. */
export function sitePhoto(width = 480, height = 320): Picture {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const t = y / height;
      let c: [number, number, number] =
        t < 0.64
          ? [130 + 90 * t, 175 + 60 * t, 232 + 15 * t]
          : [120 - 40 * (t - 0.64), 104 - 30 * (t - 0.64), 80 - 20 * (t - 0.64)];
      const bx0 = width * 0.18;
      const bx1 = width * 0.56;
      const by0 = height * 0.28;
      if (x >= bx0 && x < bx1 && y >= by0 && y < height * 0.8) {
        c = [176, 168, 160];
        const wx = (x - bx0) % 30;
        const wy = (y - by0) % 28;
        if (wx > 8 && wx < 22 && wy > 7 && wy < 20) c = [52, 78, 118];
      }
      // A crane: mast and jib.
      if (Math.abs(x - width * 0.72) < 3 && y > height * 0.1 && y < height * 0.8) c = [234, 179, 8];
      if (Math.abs(y - height * 0.12) < 2.5 && x > width * 0.5 && x < width * 0.95)
        c = [234, 179, 8];
      rgba[o] = clamp(c[0]);
      rgba[o + 1] = clamp(c[1]);
      rgba[o + 2] = clamp(c[2]);
      rgba[o + 3] = 255;
    }
  return { width, height, rgba };
}

export async function png(p: Picture): Promise<Uint8Array> {
  return encodePng(p.rgba, p.width, p.height);
}

/** The picture as a JPG (quality 0.86), encoded by Chromium's canvas. */
export async function jpg(p: Picture): Promise<Uint8Array> {
  const browser = await chromium.launch({
    executablePath: process.env.PW_CHROMIUM_EXECUTABLE ?? '/opt/pw-browsers/chromium',
  });
  try {
    const page = await browser.newPage();
    const b64 = await page.evaluate(
      ({ w, h, data }) => {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d');
        if (!ctx) throw new Error('no canvas');
        ctx.putImageData(new ImageData(new Uint8ClampedArray(data), w, h), 0, 0);
        return c.toDataURL('image/jpeg', 0.86).split(',')[1] ?? '';
      },
      { w: p.width, h: p.height, data: [...p.rgba] },
    );
    return new Uint8Array(Buffer.from(b64, 'base64'));
  } finally {
    await browser.close();
  }
}

/** A vector seal as a one-page PDF (today's Image Stamp from a PDF): rings, a star, words. */
export function vectorSealPdf(): Uint8Array {
  const d = new Doc();
  const s = 170;
  const c = s / 2;
  const ring = (r: number): string => {
    const k = 0.5523 * r;
    return `${num(c + r)} ${num(c)} m ${num(c + r)} ${num(c + k)} ${num(c + k)} ${num(c + r)} ${num(c)} ${num(c + r)} c ${num(c - k)} ${num(c + r)} ${num(c - r)} ${num(c + k)} ${num(c - r)} ${num(c)} c ${num(c - r)} ${num(c - k)} ${num(c - k)} ${num(c - r)} ${num(c)} ${num(c - r)} c ${num(c + k)} ${num(c - r)} ${num(c + r)} ${num(c - k)} ${num(c + r)} ${num(c)} c h`;
  };
  const star: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 ? 9 : 22;
    star.push(`${num(c + r * Math.cos(a))} ${num(c + 6 + r * Math.sin(a))} ${i ? 'l' : 'm'}`);
  }
  const content = [
    '0.114 0.306 0.847 RG 0.114 0.306 0.847 rg',
    `4 w ${ring(80)} S 1.2 w ${ring(70)} S`,
    `${star.join(' ')} h f`,
    `BT /F2 12 Tf ${num(c - 39)} ${num(c - 30)} Td (SITE OFFICE) Tj ET`,
    `BT /F2 8.5 Tf ${num(c - 38)} ${num(c + 38)} Td (TRIYA PROJECT 7) Tj ET`,
    `BT /F1 7.5 Tf ${num(c - 25)} ${num(c - 52)} Td (Self-made seal) Tj ET`,
  ].join('\n');
  d.addPage({ width: s, height: s, content });
  return d.finish(
    {
      title: 'S38 vector seal',
      author: 'Triya PDF spike S38',
      subject: 'Self-made test file',
      creationDate: 'D:20261218120000Z',
      modDate: 'D:20261218120000Z',
    },
    's38-seal',
  );
}

/**
 * An area of a page drawn by PDFium at `dpi`, as a PNG: page content only (no
 * markups), or with `markups` the page as a viewer shows it.
 */
export async function areaPicture(
  e: Engine,
  docId: string,
  pageIndex: number,
  area: Box,
  dpi: number,
  markups = false,
): Promise<{ png: Uint8Array; width: number; height: number }> {
  const m = e.mod;
  const page = rawCall(m, 'FPDF_LoadPage', docPtrOf(e.native, docId), pageIndex);
  const H = rawCall(m, 'FPDF_GetPageHeightF', page);
  const W = rawCall(m, 'FPDF_GetPageWidthF', page);
  const k = dpi / 72;
  const w = Math.round((area[2] - area[0]) * k);
  const h = Math.round((area[3] - area[1]) * k);
  const bmp = rawCall(m, 'FPDFBitmap_Create', w, h, 0);
  rawCall(m, 'FPDFBitmap_FillRect', bmp, 0, 0, w, h, 0xffffffff);
  // The whole page at `dpi`, shifted so the area lands on the bitmap (0x10: RGBA order).
  rawCall(
    m,
    'FPDF_RenderPageBitmap',
    bmp,
    page,
    Math.round(-area[0] * k),
    Math.round(-(H - area[3]) * k),
    Math.round(W * k),
    Math.round(H * k),
    0,
    0x10 | (markups ? 0x01 : 0),
  );
  const buf = rawCall(m, 'FPDFBitmap_GetBuffer', bmp);
  const stride = rawCall(m, 'FPDFBitmap_GetStride', bmp);
  const heap = (m.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    rgba.set(heap.subarray(buf + y * stride, buf + y * stride + w * 4), y * w * 4);
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  rawCall(m, 'FPDFBitmap_Destroy', bmp);
  rawCall(m, 'FPDF_ClosePage', page);
  return { png: await encodePng(rgba, w, h), width: w, height: h };
}

/**
 * The page's objects that lie wholly outside `area` taken out (a text run, a path, a
 * picture), so the copy carries no hidden text or drawing from the rest of the page.
 * An object crossing the area stays whole (clipped by the box when drawn).
 */
function trimTo(e: Engine, page: number, area: Box): { kept: number; removed: number } {
  const m = e.mod;
  const heap = e.mod.pdfium as unknown as Heap & { getValue(p: number, t: 'float'): number };
  const box = heap.wasmExports.malloc(16);
  let removed = 0;
  try {
    for (let i = rawCall(m, 'FPDFPage_CountObjects', page) - 1; i >= 0; i--) {
      const obj = rawCall(m, 'FPDFPage_GetObject', page, i);
      if (!rawCall(m, 'FPDFPageObj_GetBounds', obj, box, box + 4, box + 8, box + 12)) continue;
      const [l, b, r, t] = [0, 4, 8, 12].map((o) => heap.getValue(box + o, 'float')) as Box;
      const outside = r < area[0] || l > area[2] || t < area[1] || b > area[3];
      if (!outside) continue;
      rawCall(m, 'FPDFPage_RemoveObject', page, obj);
      rawCall(m, 'FPDFPageObj_Destroy', obj);
      removed++;
    }
    rawCall(m, 'FPDFPage_GenerateContent', page);
    return { kept: rawCall(m, 'FPDFPage_CountObjects', page), removed };
  } finally {
    heap.wasmExports.free(box);
  }
}

/**
 * The page imported into a new one-page document whose media and crop boxes are the
 * area; with `trim`, the objects wholly outside the area taken out first.
 */
export function areaVector(
  e: Engine,
  docId: string,
  pageIndex: number,
  area: Box,
  trim = true,
): Uint8Array {
  let trimmed: { kept: number; removed: number } | null = null;
  const m = e.mod;
  const out = rawCall(m, 'FPDF_CreateNewDocument');
  try {
    if (!rawCall(m, 'FPDF_ImportPages', out, docPtrOf(e.native, docId), String(pageIndex + 1), 0))
      throw new Error('import failed');
    const page = rawCall(m, 'FPDF_LoadPage', out, 0);
    if (trim) trimmed = trimTo(e, page, area);
    rawCall(m, 'FPDFPage_SetMediaBox', page, area[0], area[1], area[2], area[3]);
    rawCall(m, 'FPDFPage_SetCropBox', page, area[0], area[1], area[2], area[3]);
    rawCall(m, 'FPDF_ClosePage', page);
    const bytes = saveWithFlags(m, out, FPDF_NO_INCREMENTAL);
    lastTrim = trimmed;
    return bytes;
  } finally {
    rawCall(m, 'FPDF_CloseDocument', out);
  }
}

/** The text PDFium finds anywhere on page 1 of a file (hidden or outside the boxes too). */
export function allText(e: Engine, bytes: Uint8Array): string {
  const m = e.mod;
  const heap = e.mod.pdfium as unknown as Heap;
  const ptr = heap.wasmExports.malloc(bytes.length);
  heap.HEAPU8.set(bytes, ptr);
  const doc = rawCall(m, 'FPDF_LoadMemDocument', ptr, bytes.length, '');
  try {
    const page = rawCall(m, 'FPDF_LoadPage', doc, 0);
    const tp = rawCall(m, 'FPDFText_LoadPage', page);
    const n = rawCall(m, 'FPDFText_CountChars', tp);
    let out = '';
    for (let i = 0; i < n; i++)
      out += String.fromCodePoint(rawCall(m, 'FPDFText_GetUnicode', tp, i) || 32);
    rawCall(m, 'FPDFText_ClosePage', tp);
    rawCall(m, 'FPDF_ClosePage', page);
    return out;
  } finally {
    rawCall(m, 'FPDF_CloseDocument', doc);
    heap.wasmExports.free(ptr);
  }
}

/** What the last trimmed copy kept and took out (for the report). */
export let lastTrim: { kept: number; removed: number } | null = null;

/** Today's Image Stamp route: EmbedPDF makes the Stamp's appearance from the file. */
export async function placePicture(
  s: Session,
  page: number,
  id: string,
  data: Uint8Array,
  rect: Box,
  words: string,
): Promise<void> {
  const pg = s.doc.pages[page]!;
  const annot = {
    pageIndex: page,
    id,
    type: PdfAnnotationSubtype.STAMP,
    rect: {
      origin: { x: rect[0], y: pg.size.height - rect[3] },
      size: { width: rect[2] - rect[0], height: rect[3] - rect[1] },
    },
    flags: ['print'],
    opacity: 1,
    author: AUTHOR,
    created: WHEN,
    modified: WHEN,
    contents: words,
    subject: words,
  };
  const args: unknown[] = [s.doc, pg, annot, { data: data.slice().buffer }];
  await (
    s.e.native.createPageAnnotation.bind(s.e.native) as (...a: unknown[]) => {
      toPromise(): Promise<unknown>;
    }
  )(...args).toPromise();
  s.e.tracker.recordMutation('createPageAnnotation', args);
}
