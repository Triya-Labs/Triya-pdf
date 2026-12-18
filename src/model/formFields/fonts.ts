// The three standard fonts a Button's label can use (M16-09, D-96, ADR-039
// Amendment 1 decision 1): Helvetica, Times and Courier, as the form's /DR
// names them (/Helv, /TiRo, /Cour), in WinAnsi. Every PDF viewer has these
// (PDFium draws them with its own built-in faces), so nothing is embedded.
// Glyph widths (1/1000 em) are the public core-font metrics for ASCII 32–126;
// other WinAnsi characters use the font's typical width. Used only to centre
// and fit a label; close is good enough. Pure.
import { fmtNum } from '../pdf/objects';

export const FIELD_FONTS = ['helvetica', 'times', 'courier'] as const;
export type FieldFont = (typeof FIELD_FONTS)[number];

/** The font's name in /DR and /DA, and its /BaseFont. */
export const FONT_RESOURCE: Record<FieldFont, { name: string; base: string }> = {
  helvetica: { name: 'Helv', base: 'Helvetica' },
  times: { name: 'TiRo', base: 'Times-Roman' },
  courier: { name: 'Cour', base: 'Courier' },
};

/** The font a /DA resource name stands for (any other name: Helvetica). */
export function fontOfResource(name: string | undefined): FieldFont {
  for (const f of FIELD_FONTS) if (FONT_RESOURCE[f].name === name) return f;
  if (name && /^Ti|Times/iu.test(name)) return 'times';
  if (name && /^Co|Courier/iu.test(name)) return 'courier';
  return 'helvetica';
}

const table = (s: string): number[] => s.split(' ').map(Number);

const HELVETICA = table(
  '278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584',
);
const TIMES = table(
  '250 333 408 500 500 833 778 180 333 333 500 564 250 333 250 278 500 500 500 500 500 500 500 500 500 500 278 278 564 564 564 444 921 722 667 667 722 611 556 722 722 333 389 722 611 889 722 722 556 722 667 556 611 722 722 944 722 722 611 333 278 333 469 500 333 444 500 444 500 444 333 500 500 278 278 500 278 778 500 500 500 500 333 389 278 500 500 722 500 500 444 480 200 480 541',
);

/** A typical width for WinAnsi characters above ASCII. */
const OTHER: Record<FieldFont, number> = { helvetica: 556, times: 500, courier: 600 };

/** Ascent and descent (em) the label's box keeps, so accents and descenders are not clipped. */
export const LABEL_ASCENT = 1;
export const LABEL_DESCENT = 0.25;

export function charWidth(ch: string, font: FieldFont): number {
  if (font === 'courier') return 600;
  const code = ch.charCodeAt(0);
  const t = font === 'times' ? TIMES : HELVETICA;
  return (code >= 32 && code <= 126 ? t[code - 32] : undefined) ?? OTHER[font];
}

/** The width of `text` in points. */
export function textWidth(text: string, font: FieldFont, size: number): number {
  let w = 0;
  for (const ch of text) w += charWidth(ch, font);
  return (w * size) / 1000;
}

/** Unicode → WinAnsi codes for the characters above 0x7e that differ from Latin-1. */
const WIN_ANSI: Record<string, number> = {
  '€': 0x80,
  '‚': 0x82,
  ƒ: 0x83,
  '„': 0x84,
  '…': 0x85,
  '†': 0x86,
  '‡': 0x87,
  ˆ: 0x88,
  '‰': 0x89,
  Š: 0x8a,
  '‹': 0x8b,
  Œ: 0x8c,
  Ž: 0x8e,
  '‘': 0x91,
  '’': 0x92,
  '“': 0x93,
  '”': 0x94,
  '•': 0x95,
  '–': 0x96,
  '—': 0x97,
  '˜': 0x98,
  '™': 0x99,
  š: 0x9a,
  '›': 0x9b,
  œ: 0x9c,
  ž: 0x9e,
  Ÿ: 0x9f,
};

/** The WinAnsi code of a character, or null when WinAnsi has none. */
function winAnsiCode(ch: string): number | null {
  const mapped = WIN_ANSI[ch];
  if (mapped !== undefined) return mapped;
  const c = ch.codePointAt(0) ?? 0;
  if (c >= 0x20 && c <= 0x7e) return c;
  if (c >= 0xa0 && c <= 0xff) return c;
  return null;
}

/** Whether every character of `text` can be shown with a standard font (WinAnsi). */
export const isWinAnsi = (text: string): boolean =>
  Array.from(text).every((ch) => winAnsiCode(ch) !== null);

/** `text` as a content-stream literal string in WinAnsi (characters outside it dropped). */
export function winAnsiLiteral(text: string): string {
  let out = '(';
  for (const ch of text) {
    const code = winAnsiCode(ch);
    if (code === null) continue;
    if (ch === '(' || ch === ')' || ch === '\\') out += `\\${ch}`;
    else if (code < 0x20 || code > 0x7e) out += `\\${code.toString(8).padStart(3, '0')}`;
    else out += ch;
  }
  return `${out})`;
}

/** A number as content-stream text (rounded to 1/1000). */
export const num = (n: number): string => fmtNum(Math.round(n * 1000) / 1000);
