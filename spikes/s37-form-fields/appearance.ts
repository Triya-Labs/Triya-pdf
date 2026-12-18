// Spike S37 (M16-02, D-96): the appearance streams our object layer writes for
// the new fields, drawn the way the standard's /MK entries describe them
// (background /BG, border /BC with /BS, caption /CA, icon /I with /IF), so a
// reader that rebuilds an appearance from /MK gets the same look. Captions use
// the form's /Helv (Helvetica, WinAnsi), as the form plugin's text fields do.
// Pure: content-stream text only.
import { textWidth, winAnsi } from '../../e2e/fixtures/comparison-corpus/fonts.ts';
import { num } from '../../e2e/fixtures/comparison-corpus/pdf.ts';

export type RGB = readonly [number, number, number];

export interface BoxLook {
  /** Background (/MK /BG), or none. */
  fill: RGB | null;
  /** Border colour (/MK /BC), or none. */
  border: RGB | null;
  /** Border width in points (/BS /W). */
  width: number;
  /** Flat (/BS /S /S) or raised (/BS /S /B, beveled). */
  style: 'flat' | 'raised';
}

export interface CaptionLook {
  text: RGB;
  /** Font size in points; shrunk to fit the box when the label is wider. */
  size: number;
}

const rg = (c: RGB) => `${num(c[0])} ${num(c[1])} ${num(c[2])} rg`;
const RG = (c: RGB) => `${num(c[0])} ${num(c[1])} ${num(c[2])} RG`;

/**
 * Background and border, as readers draw /MK: a beveled border adds a white
 * band top and left and a band in half the background's colour bottom and right.
 */
export function boxOps(w: number, h: number, look: BoxLook): string[] {
  const ops: string[] = [];
  if (look.fill) ops.push(rg(look.fill), `0 0 ${num(w)} ${num(h)} re f`);
  const b = look.border ? look.width : 0;
  if (look.style === 'raised' && b > 0) {
    const dark = look.fill ? look.fill.map((c) => c / 2) : [0.5, 0.5, 0.5];
    const [x0, y0, x1, y1] = [b, b, w - b, h - b];
    const [i0, j0, i1, j1] = [2 * b, 2 * b, w - 2 * b, h - 2 * b];
    ops.push(
      '1 g',
      `${num(x0)} ${num(y0)} m ${num(x0)} ${num(y1)} l ${num(x1)} ${num(y1)} l ${num(i1)} ${num(j1)} l ${num(i0)} ${num(j1)} l ${num(i0)} ${num(j0)} l h f`,
      rg(dark as unknown as RGB),
      `${num(x1)} ${num(y1)} m ${num(x1)} ${num(y0)} l ${num(x0)} ${num(y0)} l ${num(i0)} ${num(j0)} l ${num(i1)} ${num(j0)} l ${num(i1)} ${num(j1)} l h f`,
    );
  }
  if (look.border && b > 0)
    ops.push(
      RG(look.border),
      `${num(b)} w`,
      `${num(b / 2)} ${num(b / 2)} ${num(w - b)} ${num(h - b)} re S`,
    );
  return ops;
}

/** The inner box, inside the border (and the bevel). */
export function inner(w: number, h: number, look: BoxLook): [number, number, number, number] {
  const b = look.border ? look.width * (look.style === 'raised' ? 2 : 1) : 0;
  return [b, b, Math.max(0, w - 2 * b), Math.max(0, h - 2 * b)];
}

/** The caption size: the asked size, or smaller so the label fits inside the box. */
export function captionSize(
  label: string,
  w: number,
  h: number,
  look: BoxLook,
  size: number,
): number {
  const [, , iw, ih] = inner(w, h, look);
  const room = iw - 4;
  const at = textWidth(label, 'F1', size);
  let s = at > room && at > 0 ? (size * room) / at : size;
  s = Math.min(s, ih * 0.75);
  return Math.max(4, Math.floor(s * 10) / 10);
}

/** A push button with its label centred (the normal appearance, /AP /N). */
export function buttonAP(
  w: number,
  h: number,
  label: string,
  look: BoxLook,
  cap: CaptionLook,
): string {
  const ops = boxOps(w, h, look);
  const [ix, iy, iw, ih] = inner(w, h, look);
  const size = captionSize(label, w, h, look, cap.size);
  const tw = textWidth(label, 'F1', size);
  // Helvetica's cap height is 0.718 em: centre the capitals in the box.
  const x = ix + (iw - tw) / 2;
  const y = iy + (ih - 0.718 * size) / 2;
  ops.push(
    'q',
    `${num(ix)} ${num(iy)} ${num(iw)} ${num(ih)} re W n`,
    'BT',
    `/Helv ${num(size)} Tf`,
    rg(cap.text),
    `${num(x)} ${num(y)} Td`,
    `${winAnsi(label)} Tj`,
    'ET',
    'Q',
  );
  return ops.join('\n');
}

/** An empty field's box: background and border only (/Tx BMC for text fields). */
export function emptyAP(w: number, h: number, look: BoxLook, text = false): string {
  const ops = boxOps(w, h, look);
  if (text) ops.push('/Tx BMC', 'EMC');
  return ops.join('\n');
}

export interface Placed {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * A picture fitted into a box with its proportions kept and centred (/IF
 * << /SW /A /S /P /A [0.5 0.5] >>, the image field's and the fitted
 * signature's rule). Never larger than the box; scaled up when smaller.
 */
export function fit(boxW: number, boxH: number, imgW: number, imgH: number): Placed {
  if (boxW <= 0 || boxH <= 0 || imgW <= 0 || imgH <= 0) return { x: 0, y: 0, w: 0, h: 0 };
  const s = Math.min(boxW / imgW, boxH / imgH);
  const w = imgW * s;
  const h = imgH * s;
  return { x: (boxW - w) / 2, y: (boxH - h) / 2, w, h };
}

/**
 * A field whose appearance shows a form XObject (an image field's /MK /I
 * icon, or a fitted signature) inside its border. The form's /BBox is
 * [0 0 bw bh]; it is scaled to `p` (in the inner box).
 */
export function pictureAP(
  w: number,
  h: number,
  look: BoxLook,
  bbox: { w: number; h: number },
  name = 'FRM',
  pad = 0,
): string {
  const ops = boxOps(w, h, look);
  const [ix, iy, iw, ih] = inner(w, h, look);
  const p = fit(iw - 2 * pad, ih - 2 * pad, bbox.w, bbox.h);
  ops.push(
    'q',
    `${num(ix)} ${num(iy)} ${num(iw)} ${num(ih)} re W n`,
    `${num(p.w / bbox.w)} 0 0 ${num(p.h / bbox.h)} ${num(ix + pad + p.x)} ${num(iy + pad + p.y)} cm`,
    `/${name} Do`,
    'Q',
  );
  return ops.join('\n');
}
