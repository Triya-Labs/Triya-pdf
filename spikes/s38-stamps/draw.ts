// Spike S38 (M16-03, D-98): a stamp design drawn as vector content, as the
// Render worker's appearance writer does for measurement captions (ADR-035):
// text shaped by HarfBuzz in two shipped fonts (the title's and the body's,
// with the library's fallbacks for symbols and Devanagari), glyph ids with
// subset fonts (commentFonts/appearance.ts `content` and `fontObjects`), the
// border shape, a light tint, the symbol and a sign-off table's hairlines,
// all in the stamp's own box (origin at the bottom left).
import { libraryFamily, resolveFace } from '../../src/model/fonts/library.ts';
import { PdfName, type PdfDict, type PdfValue } from '../../src/model/pdf/objects.ts';
import { content, type Usage } from '../../src/workers/render/commentFonts/appearance.ts';
import type { CommentFaces } from '../../src/workers/render/commentFonts/faces.ts';
import type { Subsetter } from '../../src/workers/render/commentFonts/hbsubset.ts';
import { layout, type Face, type Line } from '../../src/workers/render/commentFonts/layout.ts';
import type { Engine } from '../s34-measure-markups/engine.ts';
import {
  borderWidths,
  layOut,
  type Laid,
  type Measure,
  type Role,
  type StampDesign,
  type TextSize,
} from './design.ts';
import { symbolOps } from './symbols.ts';

/** The tint inside a stamp's shape, and a sign-off table's hairlines (see-through). */
export const TINT_ALPHA = 0.08;
export const RULE_ALPHA = 0.55;
/** A filled-in value's ink (dark slate), apart from the stamp's colour. */
const DARK: [number, number, number] = [0.118, 0.161, 0.231];

export interface Drawing {
  width: number;
  height: number;
  /** Content ops in the stamp's box. */
  ops: string;
  usage: Usage;
  names: Map<Face, string>;
  /** /ExtGState and nothing else; `assemble` adds the fonts. */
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

/** Which font of the design a role uses, bold or not. */
function faceFor(d: StampDesign, role: Role): { family: string; bold: boolean } {
  switch (role) {
    case 'title':
    case 'caption':
      return { family: d.titleFont, bold: true };
    case 'subtitle':
    case 'cell':
      return { family: d.bodyFont, bold: true };
    default:
      return { family: d.bodyFont, bold: false };
  }
}

/** The texts of a design per role (what each role's faces must cover). */
function textsOf(d: StampDesign): Map<Role, string[]> {
  const m = new Map<Role, string[]>();
  const add = (r: Role, t: string | undefined): void => {
    if (!t) return;
    m.set(r, [...(m.get(r) ?? []), t]);
  };
  const up = (s: string) => s.toLocaleUpperCase('en');
  if (d.layout === 'date') {
    add('caption', d.title && up(d.title));
    add('title', up(d.date ?? ''));
    add('values', d.time);
  } else {
    add('title', up(d.title));
    add('subtitle', d.subtitle);
    add('values', d.values);
  }
  for (const r of d.rows ?? []) {
    add('label', r.label);
    for (const c of r.cells) add('cell', c);
  }
  return m;
}

/** Capitals' height of a face, in font units (OS/2 sCapHeight, else 70 % of the ascender). */
function capUnits(face: Face): number {
  const os2 = face.font.face.referenceTable('OS/2');
  if (os2 && os2.length > 90) {
    const v = new DataView(os2.buffer, os2.byteOffset, os2.byteLength);
    if (v.getUint16(0) >= 2) return v.getInt16(88);
  }
  return face.ascender * 0.7;
}

/** The faces each role needs, loaded (HarfBuzz and the shipped font files). */
async function facesFor(e: Engine, d: StampDesign): Promise<Map<Role, CommentFaces>> {
  const out = new Map<Role, CommentFaces>();
  for (const [role, texts] of textsOf(d)) {
    const want = faceFor(d, role);
    const fam = libraryFamily(want.family);
    if (!fam) throw new Error(`${want.family}: not a shipped font`);
    out.set(role, await e.faces.prepare(fam, want.bold, false, texts.join('\n')));
  }
  return out;
}

function line(faces: CommentFaces, text: string, size: number): Line {
  const l = layout(text, faces.primary, faces.fallbacks, size, 100_000)[0];
  return l ?? { glyphs: [], width: 0, text };
}

/** The design laid out with real fonts and drawn. */
export async function drawStamp(e: Engine, d: StampDesign): Promise<Drawing> {
  const faces = await facesFor(e, d);
  const measure: Measure = (text, role, size): TextSize => {
    const fc = faces.get(role) ?? faces.get('title');
    if (!fc) throw new Error(`no faces for ${role}`);
    const p = fc.primary;
    return {
      width: line(fc, text, size).width,
      ascent: (p.ascender / p.upem) * size,
      descent: (-p.descender / p.upem) * size,
      cap: (capUnits(p) / p.upem) * size,
    };
  };
  const laid = layOut(d, measure);
  const color = rgbOf(d.color);
  const ops: string[] = [];
  const res = new Map<string, PdfValue>();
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
  // 1. Shape: tint, then the border (a double border's inner line inset).
  const [x0, y0, x1, y1] = laid.frame;
  const shapePath = (inset: number): string => {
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
  };
  if (d.shape !== 'none') {
    state('TSTint', TINT_ALPHA, 1);
    ops.push(`q /TSTint gs ${c3(color)} rg ${shapePath(0)} f Q`);
    const bw = borderWidths(d.border);
    const dash = d.border === 'dashed' ? '[5 3] 0 d ' : '';
    ops.push(`q ${c3(color)} RG ${f(bw.outer)} w ${dash}1 j ${shapePath(0)} S Q`);
    if (bw.inner)
      ops.push(`q ${c3(color)} RG ${f(bw.inner)} w 1 j ${shapePath(bw.outer / 2 + bw.inset)} S Q`);
  }
  // 2. A sign-off table's hairlines.
  if (laid.rules.length) {
    state('TSRule', 1, RULE_ALPHA);
    ops.push(
      `q /TSRule gs ${c3(color)} RG 0.6 w ${laid.rules
        .map(([a, b, c, e2]) => `${f(a)} ${f(b)} m ${f(c)} ${f(e2)} l`)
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
    // content() starts its text at the box's left edge plus the line's own pen: the box was
    // widened by 2 points, so the text moves back by them.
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
  if (gs.size) res.set('ExtGState', gs);
  if (!sub) throw new Error('a stamp without text');
  return {
    width: laid.width,
    height: laid.height,
    ops: ops.join('\n'),
    usage,
    names,
    resources: res,
    sub,
    laid,
  };
}

/** The resolved face of a role (for the report). */
export function faceName(d: StampDesign, role: Role): string {
  const want = faceFor(d, role);
  const fam = libraryFamily(want.family);
  return fam
    ? `${fam.name}${resolveFace(fam, want.bold, false).fakeBold ? ' (bold drawn)' : want.bold ? ' Bold' : ''}`
    : '?';
}
