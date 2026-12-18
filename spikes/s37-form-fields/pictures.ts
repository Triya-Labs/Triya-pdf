/* eslint-disable @typescript-eslint/no-non-null-assertion -- spike code: indexes in range */
// Spike S37 (M16-02): self-made pictures (rule 13) and the image objects a
// picked PNG becomes: an RGB image with a soft mask for its transparency, and
// the form XObject that shows it (an image field's /MK /I icon, or a fitted
// visual signature). M16-09 decodes the person's PNG or JPG in a worker; the
// spike draws its pictures in code instead.
import { D, N, type PdfRef } from '../../src/model/pdf/objects.ts';
import type { Edit } from '../s36-page-content/edit.ts';

export interface Picture {
  width: number;
  height: number;
  /** RGBA rows, top row first. */
  rgba: Uint8Array;
}

const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

/** A made-up site photo: sky, ground, a building with windows and a sun (opaque). */
export function sitePhoto(width = 480, height = 320): Picture {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const t = y / height;
      let c: [number, number, number] =
        t < 0.62
          ? [120 + 100 * t, 170 + 70 * t, 230 + 20 * t]
          : [92 - 30 * (t - 0.62), 128 - 40 * (t - 0.62), 72 - 20 * (t - 0.62)];
      const sx = x - width * 0.8;
      const sy = y - height * 0.2;
      if (sx * sx + sy * sy < (height * 0.09) ** 2) c = [250, 204, 21];
      const bx0 = width * 0.22;
      const bx1 = width * 0.58;
      const by0 = height * 0.3;
      if (x >= bx0 && x < bx1 && y >= by0 && y < height * 0.78) {
        c = [150, 155, 165];
        const wx = (x - bx0) % 34;
        const wy = (y - by0) % 30;
        if (wx > 10 && wx < 26 && wy > 8 && wy < 22) c = [40, 70, 120];
      }
      rgba[o] = clamp(c[0]);
      rgba[o + 1] = clamp(c[1]);
      rgba[o + 2] = clamp(c[2]);
      rgba[o + 3] = 255;
    }
  return { width, height, rgba };
}

/** A round badge with a transparent ring and corners, to show the soft mask. */
export function badge(size = 240): Picture {
  const rgba = new Uint8Array(size * size * 4);
  const r = size / 2;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const o = (y * size + x) * 4;
      const d = Math.hypot(x + 0.5 - r, y + 0.5 - r);
      const outer = Math.max(0, Math.min(1, r - d));
      const ring = d > r * 0.7 && d < r * 0.78 ? 0 : 1;
      const inside = d < r * 0.45;
      rgba[o] = inside ? 255 : 13;
      rgba[o + 1] = inside ? 255 : 148;
      rgba[o + 2] = inside ? 255 : 136;
      rgba[o + 3] = clamp(255 * outer * ring);
    }
  return { width: size, height: size, rgba };
}

/**
 * A handwritten-looking scribble on a transparent background, as Sign
 * Document's drawn signature gives it (dark blue ink, soft edges).
 */
export function scribble(width = 600, height = 200): Picture {
  const alpha = new Float32Array(width * height);
  const pts: [number, number][] = [];
  for (let i = 0; i <= 400; i++) {
    const t = i / 400;
    const x = 40 + t * 470;
    const y =
      100 +
      38 * Math.sin(t * Math.PI * 7.2) * (1 - 0.5 * t) +
      18 * Math.sin(t * Math.PI * 2.1 + 1) -
      30 * Math.exp(-(((t - 0.12) / 0.05) ** 2));
    pts.push([x, y]);
  }
  const under: [number, number][] = [];
  for (let i = 0; i <= 60; i++) {
    const t = i / 60;
    under.push([90 + t * 460, 160 - 14 * t + 6 * Math.sin(t * Math.PI)]);
  }
  const stroke = (line: [number, number][], radius: number) => {
    for (let k = 1; k < line.length; k++) {
      const [ax, ay] = line[k - 1]!;
      const [bx, by] = line[k]!;
      const x0 = Math.floor(Math.min(ax, bx) - radius - 1);
      const x1 = Math.ceil(Math.max(ax, bx) + radius + 1);
      const y0 = Math.floor(Math.min(ay, by) - radius - 1);
      const y1 = Math.ceil(Math.max(ay, by) + radius + 1);
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy || 1;
      for (let y = Math.max(0, y0); y < Math.min(height, y1); y++)
        for (let x = Math.max(0, x0); x < Math.min(width, x1); x++) {
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2));
          const d = Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
          const a = Math.max(0, Math.min(1, radius + 0.5 - d));
          const i = y * width + x;
          alpha[i] = Math.max(alpha[i] ?? 0, a);
        }
    }
  };
  stroke(pts, 3.2);
  stroke(under, 2.4);
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = 18;
    rgba[i * 4 + 1] = 34;
    rgba[i * 4 + 2] = 110;
    rgba[i * 4 + 3] = clamp(255 * (alpha[i] ?? 0));
  }
  return { width, height, rgba };
}

/**
 * The picture as an image XObject (Flate RGB) with a soft mask when any pixel
 * is not opaque, and a form XObject that draws it in a [0 0 w h] box (one unit
 * per pixel), the shape /MK /I and a fitted signature both use.
 */
export function pictureObjects(
  ed: Edit,
  pic: Picture,
): { image: PdfRef; form: PdfRef; bbox: { w: number; h: number } } {
  const n = pic.width * pic.height;
  const rgb = new Uint8Array(n * 3);
  const a = new Uint8Array(n);
  let opaque = true;
  for (let i = 0; i < n; i++) {
    rgb[i * 3] = pic.rgba[i * 4] ?? 0;
    rgb[i * 3 + 1] = pic.rgba[i * 4 + 1] ?? 0;
    rgb[i * 3 + 2] = pic.rgba[i * 4 + 2] ?? 0;
    a[i] = pic.rgba[i * 4 + 3] ?? 255;
    if (a[i] !== 255) opaque = false;
  }
  const head = {
    Type: N('XObject'),
    Subtype: N('Image'),
    Width: pic.width,
    Height: pic.height,
    BitsPerComponent: 8,
  };
  const smask = opaque ? null : ed.stream({ ...head, ColorSpace: N('DeviceGray') }, a);
  const image = ed.stream(
    { ...head, ColorSpace: N('DeviceRGB'), ...(smask ? { SMask: smask } : {}) },
    rgb,
  );
  const form = ed.stream(
    {
      Type: N('XObject'),
      Subtype: N('Form'),
      BBox: [0, 0, pic.width, pic.height],
      Resources: D({ XObject: D({ Im: image }) }),
    },
    `q ${String(pic.width)} 0 0 ${String(pic.height)} 0 0 cm /Im Do Q`,
  );
  return { image, form, bbox: { w: pic.width, h: pic.height } };
}
