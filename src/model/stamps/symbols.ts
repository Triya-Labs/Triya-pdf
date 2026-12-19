// The stamp symbols (M16-13, D-98; drawn in spike S38), drawn for Triya PDF in
// the Fluent System Icons manner (ADR-010: even strokes, round caps and joins,
// a 20-unit grid), never copied from another product's stamps (rule 15). Each
// is a list of strokes in a 20 × 20 box with y up; the Render worker scales it
// to the line it stands beside. Pure.
import type { SymbolName } from './design';

export type Seg = { m: [number, number] } | { l: [number, number] } | { c: number[] } | 'h';

/** A circle as four Bézier arcs (k = 0.5523). */
function circle(cx: number, cy: number, r: number): Seg[] {
  const k = 0.5523 * r;
  return [
    { m: [cx + r, cy] },
    { c: [cx + r, cy + k, cx + k, cy + r, cx, cy + r] },
    { c: [cx - k, cy + r, cx - r, cy + k, cx - r, cy] },
    { c: [cx - r, cy - k, cx - k, cy - r, cx, cy - r] },
    { c: [cx + k, cy - r, cx + r, cy - k, cx + r, cy] },
    'h',
  ];
}

/** Strokes (open paths) and dots (filled circles) of each symbol. */
export const SYMBOLS: Record<SymbolName, { strokes: Seg[]; dots?: [number, number, number][] }> = {
  tick: { strokes: [{ m: [3.5, 10] }, { l: [8, 5.5] }, { l: [16.5, 14.5] }] },
  cross: {
    strokes: [{ m: [4.5, 4.5] }, { l: [15.5, 15.5] }, { m: [15.5, 4.5] }, { l: [4.5, 15.5] }],
  },
  arrow: {
    strokes: [
      { m: [3, 10] },
      { l: [16.5, 10] },
      { m: [11, 4.5] },
      { l: [16.5, 10] },
      { l: [11, 15.5] },
    ],
  },
  clock: {
    strokes: [...circle(10, 10, 7.5), { m: [10, 14] }, { l: [10, 10] }, { l: [13, 8] }],
  },
  lock: {
    strokes: [
      // Body: a rounded rectangle 4..16 × 2.5..10.5.
      { m: [6, 2.5] },
      { l: [14, 2.5] },
      { c: [15.1, 2.5, 16, 3.4, 16, 4.5] },
      { l: [16, 8.5] },
      { c: [16, 9.6, 15.1, 10.5, 14, 10.5] },
      { l: [6, 10.5] },
      { c: [4.9, 10.5, 4, 9.6, 4, 8.5] },
      { l: [4, 4.5] },
      { c: [4, 3.4, 4.9, 2.5, 6, 2.5] },
      'h',
      // Shackle.
      { m: [6.5, 10.5] },
      { l: [6.5, 13] },
      { c: [6.5, 14.93, 8.07, 16.5, 10, 16.5] },
      { c: [11.93, 16.5, 13.5, 14.93, 13.5, 13] },
      { l: [13.5, 10.5] },
    ],
    dots: [[10, 6.5, 1.1]],
  },
  warning: {
    strokes: [
      { m: [8.7, 16.25] },
      { c: [9.28, 17.25, 10.72, 17.25, 11.3, 16.25] },
      { l: [17.8, 4.75] },
      { c: [18.37, 3.75, 17.65, 2.5, 16.5, 2.5] },
      { l: [3.5, 2.5] },
      { c: [2.35, 2.5, 1.63, 3.75, 2.2, 4.75] },
      'h',
      { m: [10, 12.5] },
      { l: [10, 8.5] },
    ],
    dots: [[10, 5.6, 1.05]],
  },
  information: {
    strokes: [...circle(10, 10, 7.5), { m: [10, 6] }, { l: [10, 10.5] }],
    dots: [[10, 13.4, 1.05]],
  },
  star: {
    strokes: (() => {
      const out: Seg[] = [];
      for (let i = 0; i < 10; i++) {
        const a = Math.PI / 2 + (i * Math.PI) / 5;
        const r = i % 2 ? 3.6 : 8;
        const p: [number, number] = [10 + r * Math.cos(a), 9.6 + r * Math.sin(a)];
        out.push(i ? { l: p } : { m: p });
      }
      out.push('h');
      return out;
    })(),
  },
};

const f = (n: number): string => {
  const r = Math.round(n * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
};

/** The symbol's content ops at (x, y), `size` points square, in colour `rgb` (PDF numbers). */
export function symbolOps(
  name: SymbolName,
  x: number,
  y: number,
  size: number,
  rgb: string,
): string {
  const s = SYMBOLS[name];
  const k = size / 20;
  const path = s.strokes
    .map((g) =>
      g === 'h'
        ? 'h'
        : 'm' in g
          ? `${f(g.m[0])} ${f(g.m[1])} m`
          : 'l' in g
            ? `${f(g.l[0])} ${f(g.l[1])} l`
            : `${g.c.map(f).join(' ')} c`,
    )
    .join(' ');
  const dots = (s.dots ?? [])
    .map(([cx, cy, r]) =>
      circle(cx, cy, r)
        .map((g) =>
          g === 'h'
            ? 'h'
            : 'm' in g
              ? `${f(g.m[0])} ${f(g.m[1])} m`
              : 'c' in g
                ? `${g.c.map(f).join(' ')} c`
                : '',
        )
        .join(' '),
    )
    .join(' ');
  return [
    `q ${f(k)} 0 0 ${f(k)} ${f(x)} ${f(y)} cm ${rgb} RG ${rgb} rg 1.7 w 1 J 1 j`,
    `${path} S`,
    dots ? `${dots} f` : '',
    'Q',
  ]
    .filter(Boolean)
    .join('\n');
}
