// Tile labels on print sheets (M16-11, D-97, ADR-039 Amendment 3: "labels
// outside WinAnsi in a shipped font"). "Page 5, row 2, column 3" in a tile's
// bottom margin, shaped with HarfBuzz in Noto Sans (and the library's
// fallbacks), the font that ships with the app, never a system font. One
// Type0 subset per face serves every sheet of the file; each run carries
// /ActualText, so the label can be searched and copied. The words come from
// the main thread (rule 11); M16-12's comment list can draw with the same
// faces.
import { libraryFamily } from '../../model/fonts/library';
import type { Sheet } from '../../model/print/layout';
import { content, type Usage } from '../render/commentFonts/appearance';
import type { CommentFaces, FaceStore } from '../render/commentFonts/faces';
import { layout, type Face } from '../render/commentFonts/layout';

/** The family labels are set in. */
export const LABEL_FAMILY = 'notosans';
/** The smallest size a long label is shrunk to before it is cut by its box. */
const MIN_SIZE = 4;
/** Line box per point of size: room under the baseline for descenders inside the clip. */
const LINE_HEIGHT = 1.6;

export interface LaidLabels {
  /** Per sheet: the label's content (resource names L1, L2…), or null. */
  ops: (string | null)[];
  /** Per sheet: the font names its label uses. */
  fonts: Set<string>[];
  /** Glyphs used per face over every sheet, and each face's name. */
  usage: Usage;
  names: Map<Face, string>;
  faces: CommentFaces;
}

/**
 * Lays out the label of every sheet that has a label place and a text; null
 * when none has (no font is loaded then).
 */
export async function layoutLabels(
  store: FaceStore,
  sheets: readonly Sheet[],
  labels: readonly (string | null)[],
): Promise<LaidLabels | null> {
  const wanted = sheets.map((s, i) => (s.label && labels[i] ? (labels[i] ?? null) : null));
  const texts = [...new Set(wanted.filter((t): t is string => t !== null))];
  if (!texts.length) return null;
  const family = libraryFamily(LABEL_FAMILY);
  if (!family) throw new Error('the label font is not in the library');
  const faces = await store.prepare(family, false, false, texts.join('\n'));
  const usage: Usage = new Map();
  const names = new Map<Face, string>();
  const fonts: Set<string>[] = sheets.map(() => new Set());
  const ops = sheets.map((sheet, i): string | null => {
    const text = wanted[i];
    const place = sheet.label;
    if (!text || !place) return null;
    let size = place.size;
    let lines = layout(text, faces.primary, faces.fallbacks, size, 1e6);
    const width = Math.max(0, ...lines.map((l) => l.width));
    if (width > place.maxWidth) {
      size = Math.max(MIN_SIZE, (size * place.maxWidth) / width);
      lines = layout(text, faces.primary, faces.fallbacks, size, 1e6);
    }
    // The text box whose first baseline is the label's.
    const p = faces.primary;
    const asc = (p.ascender / p.upem) * size;
    const desc = (-p.descender / p.upem) * size;
    const lineH = LINE_HEIGHT * size;
    const top = place.y + (lineH - (asc + desc)) / 2 + asc;
    const c = content(lines, {
      textBox: [place.x, top - lineH, place.x + place.maxWidth, top],
      text: [0, 0, 0],
      align: 0,
      valign: 0,
      size,
      lineHeight: LINE_HEIGHT,
      primary: p,
      synthetic: faces.synthetic,
    });
    for (const [face, used] of c.usage) {
      const all = usage.get(face) ?? new Map<number, string>();
      usage.set(face, all);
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
        let name = names.get(face);
        if (!name) names.set(face, (name = `L${String(names.size + 1)}`));
        fonts[i]?.add(name);
        return `/${name} ${sz} Tf`;
      });
  });
  return { ops, fonts, usage, names, faces };
}
