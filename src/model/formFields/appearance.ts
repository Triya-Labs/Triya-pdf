// The appearance streams Triya PDF writes for Button, Image and Signature
// fields (M16-09, D-96, ADR-039 Amendment 1; drawn as spike S37's
// appearance.ts drew them), as the standard's /MK entries describe them:
// background /BG, border /BC with /BS (flat, or raised with a bevel), and a
// "face" in the middle: the label (/MK /CA) or the picture (/MK /I).
//
// The face is a form XObject of its own in the appearance's resources (/Cap
// for a label, /Pic for a picture), placed by `placeFace`. So the Render
// worker can draw the appearance again for a new size after a move or resize
// on the page without knowing the label, its font or the picture: it keeps
// the face and draws the box again (render/ownWidgets.ts). Pure: content
// stream text and numbers only.
import {
  FONT_RESOURCE,
  LABEL_ASCENT,
  LABEL_DESCENT,
  num,
  textWidth,
  winAnsiLiteral,
} from './fonts';
import type { FieldFont } from './fonts';

export type RGB = readonly [number, number, number];

export interface BoxLook {
  /** Background (/MK /BG), or none. */
  fill: RGB | null;
  /** Border colour (/MK /BC), or none. */
  border: RGB | null;
  /** Border width in points (/BS /W). */
  width: number;
  /** Flat (/BS /S /S) or raised (/BS /S /B, bevelled). */
  style: 'flat' | 'raised';
}

/** The face's resource name: a label or a picture. */
export const CAPTION_FACE = 'Cap';
export const PICTURE_FACE = 'Pic';
export type FaceKind = 'caption' | 'picture';

/** Space between the border and a label (points). */
export const CAPTION_PAD = 2;

const rg = (c: RGB): string => `${num(c[0])} ${num(c[1])} ${num(c[2])} rg`;
const RG = (c: RGB): string => `${num(c[0])} ${num(c[1])} ${num(c[2])} RG`;

/** The border's own width: none without a border colour. */
const borderWidth = (look: BoxLook): number => (look.border ? Math.max(0, look.width) : 0);

/**
 * Background and border, as readers draw /MK: a bevelled border adds a white
 * band top and left and a band in half the background's colour bottom and right.
 */
export function boxOps(w: number, h: number, look: BoxLook): string[] {
  const ops: string[] = [];
  if (look.fill) ops.push(rg(look.fill), `0 0 ${num(w)} ${num(h)} re f`);
  const b = borderWidth(look);
  if (look.style === 'raised' && b > 0 && w > 4 * b && h > 4 * b) {
    const dark: RGB = look.fill
      ? [look.fill[0] / 2, look.fill[1] / 2, look.fill[2] / 2]
      : [0.5, 0.5, 0.5];
    const [x0, y0, x1, y1] = [b, b, w - b, h - b];
    const [i0, j0, i1, j1] = [2 * b, 2 * b, w - 2 * b, h - 2 * b];
    ops.push(
      '1 g',
      `${num(x0)} ${num(y0)} m ${num(x0)} ${num(y1)} l ${num(x1)} ${num(y1)} l ${num(i1)} ${num(j1)} l ${num(i0)} ${num(j1)} l ${num(i0)} ${num(j0)} l h f`,
      rg(dark),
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
  const b = borderWidth(look) * (look.style === 'raised' ? 2 : 1);
  return [b, b, Math.max(0, w - 2 * b), Math.max(0, h - 2 * b)];
}

export interface Placement {
  /** Uniform scale of the face. */
  s: number;
  tx: number;
  ty: number;
}

/**
 * Where the face (its form's /BBox) goes in a widget of `w` × `h`: centred in
 * the inner box less `pad`. A label shrinks to fit and never grows; a picture
 * is fitted with its proportions kept, larger or smaller (/IF << /SW /A /S /P
 * /A [0.5 0.5] >>).
 */
export function placeFace(
  w: number,
  h: number,
  look: BoxLook,
  kind: FaceKind,
  bbox: readonly [number, number, number, number],
  pad = kind === 'caption' ? CAPTION_PAD : 0,
): Placement {
  const [ix, iy, iw, ih] = inner(w, h, look);
  const bw = bbox[2] - bbox[0];
  const bh = bbox[3] - bbox[1];
  const roomW = Math.max(0, iw - 2 * pad);
  const roomH = Math.max(0, ih - 2 * pad);
  if (bw <= 0 || bh <= 0 || roomW <= 0 || roomH <= 0) return { s: 0, tx: ix, ty: iy };
  let s = Math.min(roomW / bw, roomH / bh);
  if (kind === 'caption') s = Math.min(1, s);
  return {
    s,
    tx: ix + pad + (roomW - bw * s) / 2 - bbox[0] * s,
    ty: iy + pad + (roomH - bh * s) / 2 - bbox[1] * s,
  };
}

export interface Face {
  /** The face's resource name (/Cap or /Pic). */
  name: string;
  kind: FaceKind;
  bbox: readonly [number, number, number, number];
  /** Padding inside the border (a fitted signature keeps 2 pt). */
  pad?: number;
}

/**
 * A widget's normal appearance (/AP /N) for `w` × `h`: its box, then its face
 * (if any) clipped to the inner box.
 */
export function widgetContent(w: number, h: number, look: BoxLook, face?: Face): string {
  const ops = boxOps(w, h, look);
  if (face) {
    const [ix, iy, iw, ih] = inner(w, h, look);
    const p = placeFace(w, h, look, face.kind, face.bbox, face.pad);
    if (p.s > 0)
      ops.push(
        'q',
        `${num(ix)} ${num(iy)} ${num(iw)} ${num(ih)} re W n`,
        `${num(p.s)} 0 0 ${num(p.s)} ${num(p.tx)} ${num(p.ty)} cm`,
        `/${face.name} Do`,
        'Q',
      );
  }
  return ops.join('\n');
}

export interface CaptionLook {
  font: FieldFont;
  /** Font size in points (the label shrinks to fit a smaller box). */
  size: number;
  color: RGB;
}

/**
 * A label's face form: the label in its standard font at its size, baseline at
 * 0, with room for accents above and descenders below. Its resource is the
 * font's /DR name.
 */
export function captionFace(
  label: string,
  look: CaptionLook,
): { bbox: [number, number, number, number]; ops: string; font: string } {
  const font = FONT_RESOURCE[look.font].name;
  const tw = Math.max(textWidth(label, look.font, look.size), 0.001);
  return {
    bbox: [0, -LABEL_DESCENT * look.size, tw, LABEL_ASCENT * look.size],
    ops: [
      'BT',
      `/${font} ${num(look.size)} Tf`,
      rg(look.color),
      '0 0 Td',
      `${winAnsiLiteral(label)} Tj`,
      'ET',
    ].join('\n'),
    font,
  };
}

/** A picture's face form: the image (XObject /Im) drawn at its own size in pixels as points. */
export function pictureFaceOps(width: number, height: number): string {
  return `q ${num(width)} 0 0 ${num(height)} 0 0 cm /Im Do Q`;
}

/** The variable text default appearance (/DA) of a Button's label. */
export const defaultAppearance = (look: CaptionLook): string =>
  `/${FONT_RESOURCE[look.font].name} ${num(look.size)} Tf ${rg(look.color)}`;

/** Font, size and colour read back from a /DA string (null parts: not set there). */
export function readDefaultAppearance(da: string): {
  font: string | null;
  size: number | null;
  color: RGB | null;
} {
  const tf = /\/([^\s/()<>[\]]+)\s+(-?[\d.]+)\s+Tf/u.exec(da);
  let color: RGB | null = null;
  const rgb = /(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+rg/u.exec(da);
  const gray = /(-?[\d.]+)\s+g(?![A-Za-z])/u.exec(da);
  const cmyk = /(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+k(?![A-Za-z])/u.exec(da);
  if (rgb) color = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  else if (cmyk) {
    const [c, m, y, k] = [cmyk[1], cmyk[2], cmyk[3], cmyk[4]].map(Number) as [
      number,
      number,
      number,
      number,
    ];
    color = [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)];
  } else if (gray) color = [Number(gray[1]), Number(gray[1]), Number(gray[1])];
  return { font: tf?.[1] ?? null, size: tf ? Number(tf[2]) : null, color };
}

// ------------------------------------------------------------------ colours

/** `#RRGGBB` → 0..1 components (null for anything else). */
export function rgbOfHex(hex: string | null | undefined): RGB | null {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/iu.exec(hex ?? '');
  if (!m) return null;
  return [
    parseInt(m[1] ?? '0', 16) / 255,
    parseInt(m[2] ?? '0', 16) / 255,
    parseInt(m[3] ?? '0', 16) / 255,
  ];
}

/** 0..1 components → `#RRGGBB`. */
export function hexOfRgb(c: RGB): string {
  const h = (v: number): string =>
    Math.round(Math.max(0, Math.min(1, v)) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${h(c[0])}${h(c[1])}${h(c[2])}`.toUpperCase();
}
