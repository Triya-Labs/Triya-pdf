// A Triya stamp on its annotation object (M16-13, D-98, ADR-039 Amendment 2):
// the `stamp` field EmbedPDF's annotation plugin carries for a stamp made or
// changed here (as a measurement's `measure` field), sent to the Render worker
// with each create and update so it draws the stamp again
// (workers/render/stampAppearance.ts). Never written into the file as keys of
// the annotation (rule 6): the page's /Stamps entry holds it (triyaData.ts).
import { designFrom, type StampDesign } from './design';
import { cleanValues, fill, type Values } from './values';

export interface StampField {
  /** The design with its `{token}`s. */
  template: StampDesign;
  /** The values filled in when placed or changed (live values and blanks). */
  values: Values;
}

/** Checked once per object (objects are replaced, never changed). */
const checked = new WeakMap<object, StampField | null>();

/** The object's `stamp` field checked, or null when it has none. */
export function stampFieldOf(a: object): StampField | null {
  const hit = checked.get(a);
  if (hit !== undefined) return hit;
  const s = (a as { stamp?: unknown }).stamp;
  let out: StampField | null = null;
  if (s && typeof s === 'object') {
    const template = designFrom((s as { template?: unknown }).template);
    const v = (s as { values?: unknown }).values;
    if (template)
      out = {
        template,
        values:
          v && typeof v === 'object' ? cleanValues(template, v as Record<string, unknown>) : {},
      };
  }
  checked.set(a, out);
  return out;
}

/** The design as drawn: its tokens filled with the values. */
export const filledOf = (f: StampField): StampDesign => fill(f.template, f.values);
