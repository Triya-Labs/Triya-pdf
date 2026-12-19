// Text on print sheets in a shipped font (M16-11, M16-12; D-97, ADR-039
// Amendment 3: "labels outside WinAnsi in a shipped font"): tile labels
// ("Page 5, row 2, column 3" in a tile's bottom margin), the numbers beside
// comments and the comment list. Shaped with HarfBuzz in Noto Sans (and the
// library's fallbacks), the font that ships with the app, never a system
// font. One Type0 subset per face serves every sheet of the file; each run
// carries /ActualText, so the text can be searched and copied. The words come
// from the main thread (rule 11).
import { libraryFamily, type LibraryFamily } from '../../model/fonts/library';
import type { Sheet } from '../../model/print/layout';
import { content, type Rgb, type Usage } from '../render/commentFonts/appearance';
import type { CommentFaces, FaceStore } from '../render/commentFonts/faces';
import type { Subsetter } from '../render/commentFonts/hbsubset';
import { layout, type Face, type Line } from '../render/commentFonts/layout';

/** The family sheet text is set in. */
export const LABEL_FAMILY = 'notosans';
/** The smallest size a long label is shrunk to before it is cut by its box. */
const MIN_SIZE = 4;
/** Line box per point of size: room under the baseline for descenders inside the clip. */
const LINE_HEIGHT = 1.6;

export function sheetFamily(): LibraryFamily {
  const family = libraryFamily(LABEL_FAMILY);
  if (!family) throw new Error('the sheet font is not in the library');
  return family;
}

/** Where a block of lines goes on a sheet. */
export interface TextPlace {
  /** The left edge and the top of the first line's box, in sheet space. */
  x: number;
  top: number;
  /** The box's width (lines are aligned in it and clipped by it). */
  width: number;
  size: number;
  /** Each line's box height per point of size. */
  lineHeight: number;
  color: Rgb;
  /** 0 left, 1 centre, 2 right. */
  align?: 0 | 1 | 2;
}

/**
 * The text of one sheet file: every face gets one name (L1, L2…) and one
 * record of the glyphs used, so the file carries one subset per face.
 */
export class SheetText {
  readonly usage: Usage = new Map();
  readonly names = new Map<Face, string>();
  sub: Subsetter | null = null;

  /** The content that draws `lines` at `at`; the font names it uses are added to `fonts`. */
  draw(lines: Line[], faces: CommentFaces, at: TextPlace, fonts: Set<string>): string {
    if (!lines.some((l) => l.glyphs.length)) return '';
    this.sub = faces.sub;
    const lineH = at.lineHeight * at.size;
    const c = content(lines, {
      textBox: [at.x, at.top - lines.length * lineH, at.x + at.width, at.top],
      text: at.color,
      align: at.align ?? 0,
      valign: 0,
      size: at.size,
      lineHeight: at.lineHeight,
      primary: faces.primary,
      synthetic: faces.synthetic,
    });
    for (const [face, used] of c.usage) {
      const all = this.usage.get(face) ?? new Map<number, string>();
      this.usage.set(face, all);
      for (const [gid, t] of used) if (!all.get(gid)) all.set(gid, t);
    }
    // Each call names its fonts F1, F2…: one name per face for the whole file.
    const local = new Map([...c.names].map(([face, n]) => [n, face]));
    return c.ops
      .replace(/^\/Tx BMC /u, '')
      .replace(/ EMC$/u, '')
      .replace(/\/(F\d+) ([\d.]+) Tf/gu, (_m, n: string, sz: string) => {
        const face = local.get(n);
        if (!face) throw new Error('a font without a face');
        let name = this.names.get(face);
        if (!name) this.names.set(face, (name = `L${String(this.names.size + 1)}`));
        fonts.add(name);
        return `/${name} ${sz} Tf`;
      });
  }
}

/** Per sheet: the label's content and the font names it uses, or null. */
export type LaidLabels = ({ ops: string; fonts: Set<string> } | null)[];

/**
 * Lays out the label of every sheet that has a label place and a text; null
 * when none has (no font is loaded then).
 */
export async function layoutLabels(
  store: FaceStore,
  sheets: readonly Sheet[],
  labels: readonly (string | null)[],
  text: SheetText,
): Promise<LaidLabels | null> {
  const wanted = sheets.map((s, i) => (s.label && labels[i] ? (labels[i] ?? null) : null));
  const texts = [...new Set(wanted.filter((t): t is string => t !== null))];
  if (!texts.length) return null;
  const faces = await store.prepare(sheetFamily(), false, false, texts.join('\n'));
  return sheets.map((sheet, i) => {
    const label = wanted[i];
    const place = sheet.label;
    if (!label || !place) return null;
    let size = place.size;
    let lines = layout(label, faces.primary, faces.fallbacks, size, 1e6);
    const width = Math.max(0, ...lines.map((l) => l.width));
    if (width > place.maxWidth) {
      size = Math.max(MIN_SIZE, (size * place.maxWidth) / width);
      lines = layout(label, faces.primary, faces.fallbacks, size, 1e6);
    }
    // The text box whose first baseline is the label's.
    const p = faces.primary;
    const asc = (p.ascender / p.upem) * size;
    const desc = (-p.descender / p.upem) * size;
    const lineH = LINE_HEIGHT * size;
    const fonts = new Set<string>();
    const ops = text.draw(
      lines.slice(0, 1),
      faces,
      {
        x: place.x,
        top: place.y + (lineH - (asc + desc)) / 2 + asc,
        width: place.maxWidth,
        size,
        lineHeight: LINE_HEIGHT,
        color: [0, 0, 0],
      },
      fonts,
    );
    return ops ? { ops, fonts } : null;
  });
}
