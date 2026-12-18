// Button, Image and Signature fields in the Work worker (M16-09, D-96,
// ADR-039 Amendment 1; spike S37's fields.ts, on the S36 route of
// pageContent/edit.ts): @embedpdf/plugin-form makes only text, check box,
// radio, list and dropdown fields, so these kinds are read and written here
// as whole objects on the document's current state, and the Render worker
// joins them with `pagesApply` (one undo step, one incremental Ctrl+S, rule 7).
//
// Each new field is one merged field-and-widget dictionary (no /Kids) with
// /NM (the annotation plugin's id), listed in the page's /Annots and in
// /AcroForm /Fields. Its look is /MK (/BG, /BC, /CA for a label, /I for a
// picture) and /BS, its label's font is in /DA and the form's /DR, and its
// appearance (/AP /N) is drawn by us (model/formFields/appearance.ts) with
// the face as a form of its own, so no reader has to build one. A Button has
// one /A of the four actions; an Image field has the one fixed pick-a-picture
// script (markers.ts), written and never run (rule 4). Fields made elsewhere
// are changed in place: field keys on the field (a widget's /Parent when it
// has no /T), widget keys on the widget.
import { RpcError } from '../../engine/errors';
import { actionDict, readAction } from '../../model/formFields/actions';
import {
  captionFace,
  CAPTION_FACE,
  defaultAppearance,
  hexOfRgb,
  PICTURE_FACE,
  pictureFaceOps,
  readDefaultAppearance,
  rgbOfHex,
  widgetContent,
  type BoxLook,
  type Face,
  type RGB,
} from '../../model/formFields/appearance';
import { FONT_RESOURCE, fontOfResource, isWinAnsi } from '../../model/formFields/fonts';
import { IMAGE_PICK, isImageMarker } from '../../model/formFields/markers';
import {
  BUTTON_CAPTION,
  BUTTON_LOOK,
  IMAGE_LOOK,
  type OwnCaption,
  type OwnFieldFacts,
  type OwnFieldOp,
  type OwnFieldProps,
  type OwnLook,
  type UserRect,
  type Visibility,
} from '../../model/formFields/own';
import { readImageInfo } from '../../model/imageFile';
import {
  D,
  N,
  PdfName,
  PdfRef,
  PdfStream,
  PdfString,
  S,
  isDict,
  nameOf,
  numOf,
  type PdfDict,
  type PdfValue,
} from '../../model/pdf/objects';
import type { PdfReader } from '../../model/pdf/reader';
import { parseStableId, stableAnnotId } from '../shared/annotId';
import { catalog, dictCopy, type Edit } from './pageContent/edit';
import { hasScript } from './redact/sanitize';
import { decodeImage, MAX_IMAGE_SIDE, writeImage } from './pageMarks';

/** Field flags (ISO 32000-1 tables 221, 226). */
const FF_READ_ONLY = 1;
const FF_RADIO = 1 << 15;
const FF_PUSH_BUTTON = 1 << 16;
/** Annotation flags (table 165): invisible, hidden, print, no view. */
const F_HIDDEN = 2;
const F_PRINT = 4;
const F_VISIBILITY = 1 | F_HIDDEN | F_PRINT | 32;

/** The largest picture file taken (bytes). */
export const MAX_PICTURE_BYTES = 25 * 1024 * 1024;

const MAX_DEPTH = 32;
const MAX_FIELDS = 100_000;

const flagsOf = (v: Visibility): number =>
  v === 'hidden' ? F_HIDDEN : v === 'noPrint' ? 0 : F_PRINT;

export const visibilityOf = (f: number): Visibility =>
  f & F_HIDDEN || f & 1 || f & 32 ? 'hidden' : f & F_PRINT ? 'shown' : 'noPrint';

const rgbArray = (c: RGB): PdfValue[] => [c[0], c[1], c[2]];

function rgbOf(v: PdfValue | undefined): RGB | null {
  if (!Array.isArray(v)) return null;
  const n = v.filter((x): x is number => typeof x === 'number');
  if (n.length !== v.length) return null;
  if (n.length === 1) return [n[0] ?? 0, n[0] ?? 0, n[0] ?? 0];
  if (n.length === 3) return [n[0] ?? 0, n[1] ?? 0, n[2] ?? 0];
  if (n.length === 4) {
    const [c = 0, m = 0, y = 0, k = 0] = n;
    return [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)];
  }
  return null; // [] : transparent
}

const boxOf = (look: OwnLook): BoxLook => ({
  fill: rgbOfHex(look.fill),
  border: rgbOfHex(look.border),
  width: Math.max(0, look.width),
  style: look.style,
});

const text = (v: PdfValue | undefined): string =>
  v instanceof PdfString ? v.text() : v instanceof PdfName ? v.name : '';

// ------------------------------------------------------------------ finding widgets

/** A page's reference, its dictionary as this edit has it, and its top (for /XYZ). */
async function pageAt(
  e: Edit,
  index: number,
): Promise<{ ref: PdfRef; dict: PdfDict; top: number }> {
  const pages = await e.r.pages();
  const p = pages[index];
  if (!p) throw new RpcError('field-missing', 'No such page');
  const ref = new PdfRef(p.num);
  const dict = await dictCopy(e, ref);
  const box = await e.resolve(dict.get('CropBox') ?? dict.get('MediaBox'));
  const top = Array.isArray(box) && typeof box[3] === 'number' ? box[3] : 792;
  return { ref, dict, top };
}

/** The widget an id names on `page`: its reference and its dictionary (a copy). */
async function widgetAt(
  e: Edit,
  page: number,
  id: string,
): Promise<{ ref: PdfRef; dict: PdfDict }> {
  const stable = parseStableId(id);
  if (stable && 'objectNumber' in stable) {
    const ref = new PdfRef(stable.objectNumber);
    const d = await e.get(ref);
    if (isDict(d) && nameOf(d.get('Subtype')) === 'Widget') return { ref, dict: new Map(d) };
  }
  const p = await pageAt(e, page);
  const annots = await e.resolve(p.dict.get('Annots'));
  for (const a of Array.isArray(annots) ? annots : []) {
    if (!(a instanceof PdfRef)) continue;
    const d = await e.get(a);
    if (isDict(d) && text(d.get('NM')) === id) return { ref: a, dict: new Map(d) };
  }
  throw new RpcError('field-missing', 'The field is no longer there');
}

/** The dictionary holding the field keys: the widget, or its /Parent when it has no /T. */
async function fieldOf(
  e: Edit,
  w: { ref: PdfRef; dict: PdfDict },
): Promise<{ ref: PdfRef; dict: PdfDict }> {
  if (w.dict.has('T')) return w;
  const parent = w.dict.get('Parent');
  if (parent instanceof PdfRef) {
    const d = await e.get(parent);
    if (isDict(d)) return { ref: parent, dict: new Map(d) };
  }
  return w;
}

/** A field key looked up the /Parent chain (field keys are inheritable). */
async function inherited(
  r: { resolve(v: PdfValue | undefined): Promise<PdfValue | undefined> },
  d: PdfDict,
  key: string,
): Promise<PdfValue | undefined> {
  let cur: PdfDict | undefined = d;
  for (let i = 0; cur && i < MAX_DEPTH; i++) {
    if (cur.has(key)) return r.resolve(cur.get(key));
    const p = await r.resolve(cur.get('Parent'));
    cur = isDict(p) ? p : undefined;
  }
  return undefined;
}

async function fullName(
  r: { resolve(v: PdfValue | undefined): Promise<PdfValue | undefined> },
  d: PdfDict,
): Promise<string> {
  const parts: string[] = [];
  let cur: PdfDict | undefined = d;
  for (let i = 0; cur && i < MAX_DEPTH; i++) {
    const t = await r.resolve(cur.get('T'));
    if (t instanceof PdfString) parts.unshift(t.text());
    const p = await r.resolve(cur.get('Parent'));
    cur = isDict(p) ? p : undefined;
  }
  return parts.join('.');
}

// ------------------------------------------------------------------ the form's /AcroForm

/**
 * The document's /AcroForm, made when missing, with the label font in /DR.
 * Returns the dictionary, the font's reference and a writer that puts the
 * dictionary back where it lives (its own object, or inline in the catalog).
 */
async function acroForm(
  e: Edit,
  font: OwnCaption['font'],
): Promise<{
  dict: PdfDict;
  font: PdfValue;
  changed: boolean;
  write: (d: PdfDict) => Promise<void>;
}> {
  const cat = await catalog(e);
  const v = cat.dict.get('AcroForm');
  const dict = await dictCopy(e, v);
  if (!dict.has('Fields')) dict.set('Fields', []);
  const dr = await dictCopy(e, dict.get('DR'));
  const fonts = await dictCopy(e, dr.get('Font'));
  const { name, base } = FONT_RESOURCE[font];
  let ref = fonts.get(name);
  let changed = !isDict(v) && !(v instanceof PdfRef);
  if (ref === undefined) {
    changed = true;
    ref = e.add(
      D({
        Type: N('Font'),
        Subtype: N('Type1'),
        BaseFont: N(base),
        Encoding: N('WinAnsiEncoding'),
      }),
    );
    fonts.set(name, ref);
    dr.set('Font', fonts);
    dict.set('DR', dr);
  }
  if (!dict.has('DA')) {
    dict.set('DA', S('/Helv 0 Tf 0 g'));
    changed = true;
  }
  return {
    dict,
    font: ref,
    changed,
    write: async (d) => {
      if (v instanceof PdfRef) e.put(v.num, d);
      else {
        const c = await catalog(e);
        c.dict.set('AcroForm', e.add(d));
        e.put(c.ref.num, c.dict);
      }
    },
  };
}

// ------------------------------------------------------------------ appearance

/** The face of a widget: its label, its picture, or none. */
async function faceOf(
  e: Edit,
  label: string,
  caption: OwnCaption,
  picture: PdfRef | null,
): Promise<{ face?: Face; xobject?: PdfDict }> {
  if (picture) {
    const form = await e.get(picture);
    const bbox = form instanceof PdfStream ? await e.resolve(form.dict.get('BBox')) : undefined;
    const b =
      Array.isArray(bbox) && bbox.length === 4 && bbox.every((x) => typeof x === 'number')
        ? (bbox as [number, number, number, number])
        : null;
    if (!b) return {};
    return {
      face: { name: PICTURE_FACE, kind: 'picture', bbox: b },
      xobject: D({ [PICTURE_FACE]: picture }),
    };
  }
  if (!label.trim()) return {};
  const color = rgbOfHex(caption.color) ?? [0, 0, 0];
  // A label outside WinAnsi keeps the characters a standard font has (D-96 detail 1).
  const shown = isWinAnsi(label)
    ? label
    : Array.from(label)
        .filter((c) => isWinAnsi(c))
        .join('');
  if (!shown.trim()) return {};
  const af = await acroForm(e, caption.font);
  if (af.changed) await af.write(af.dict);
  const cap = captionFace(shown, { font: caption.font, size: caption.size, color });
  const form = e.stream(
    D({
      Type: N('XObject'),
      Subtype: N('Form'),
      BBox: [...cap.bbox],
      Resources: D({ Font: D({ [cap.font]: af.font }) }),
    }),
    cap.ops,
  );
  return {
    face: { name: CAPTION_FACE, kind: 'caption', bbox: cap.bbox },
    xobject: D({ [CAPTION_FACE]: form }),
  };
}

/** The normal appearance stream for a widget of `w` × `h`. */
async function appearance(
  e: Edit,
  w: number,
  h: number,
  look: OwnLook,
  label: string,
  caption: OwnCaption,
  picture: PdfRef | null,
): Promise<PdfRef> {
  const { face, xobject } = await faceOf(e, label, caption, picture);
  const res = D({});
  if (xobject) res.set('XObject', xobject);
  return e.stream(
    D({ Type: N('XObject'), Subtype: N('Form'), BBox: [0, 0, w, h], Resources: res }),
    widgetContent(w, h, boxOf(look), face),
  );
}

// ------------------------------------------------------------------ reading

/** A widget's look, label and caption as written (defaults where a key is missing). */
async function lookOf(
  r: { resolve(v: PdfValue | undefined): Promise<PdfValue | undefined> },
  d: PdfDict,
  image: boolean,
): Promise<{ look: OwnLook; caption: OwnCaption; label: string; picture: PdfRef | null }> {
  const mk = await r.resolve(d.get('MK'));
  const bs = await r.resolve(d.get('BS'));
  const mkd = isDict(mk) ? mk : new Map<string, PdfValue>();
  const fill = rgbOf(await r.resolve(mkd.get('BG')));
  const border = rgbOf(await r.resolve(mkd.get('BC')));
  const w = isDict(bs) ? numOf(await r.resolve(bs.get('W'))) : undefined;
  const style = isDict(bs) ? nameOf(await r.resolve(bs.get('S'))) : undefined;
  const da = text(await inherited(r, d, 'DA'));
  const parsed = readDefaultAppearance(da);
  const base = image ? IMAGE_LOOK : BUTTON_LOOK;
  const icon = mkd.get('I');
  return {
    look: {
      fill: fill ? hexOfRgb(fill) : null,
      border: border ? hexOfRgb(border) : null,
      width: w ?? (border ? 1 : 0),
      style:
        style === 'B' || style === 'I'
          ? 'raised'
          : base.style === 'raised' && !isDict(bs)
            ? 'raised'
            : 'flat',
    },
    caption: {
      font: fontOfResource(parsed.font ?? undefined),
      size: parsed.size && parsed.size > 0 ? parsed.size : BUTTON_CAPTION.size,
      color: parsed.color ? hexOfRgb(parsed.color) : BUTTON_CAPTION.color,
    },
    label: text(await r.resolve(mkd.get('CA'))),
    picture: icon instanceof PdfRef ? icon : null,
  };
}

/** Named destinations: /Dests in the catalog, or the /Names /Dests name tree. */
function namedDests(r: PdfReader, root: PdfDict, pageIndex: (ref: PdfRef) => number) {
  return async (name: string): Promise<number | null> => {
    const toPage = async (v: PdfValue | undefined): Promise<number | null> => {
      let dest = await r.resolve(v);
      if (isDict(dest)) dest = await r.resolve(dest.get('D'));
      const target = Array.isArray(dest) ? dest[0] : undefined;
      return target instanceof PdfRef ? pageIndex(target) : null;
    };
    const dests = await r.resolve(root.get('Dests'));
    if (isDict(dests) && dests.has(name)) return toPage(dests.get(name));
    const names = await r.resolve(root.get('Names'));
    let node = isDict(names) ? await r.resolve(names.get('Dests')) : undefined;
    for (let depth = 0; isDict(node) && depth < MAX_DEPTH; depth++) {
      const leaf = await r.resolve(node.get('Names'));
      if (Array.isArray(leaf)) {
        for (let i = 0; i + 1 < leaf.length; i += 2)
          if (text(await r.resolve(leaf[i])) === name) return toPage(leaf[i + 1]);
        return null;
      }
      const kids = await r.resolve(node.get('Kids'));
      let next: PdfValue | undefined;
      for (const k of Array.isArray(kids) ? kids : []) {
        const kid = await r.resolve(k);
        const limits = isDict(kid) ? await r.resolve(kid.get('Limits')) : undefined;
        if (!Array.isArray(limits)) continue;
        const lo = text(await r.resolve(limits[0]));
        const hi = text(await r.resolve(limits[1]));
        if (name >= lo && name <= hi) {
          next = kid;
          break;
        }
      }
      node = next;
    }
    return null;
  };
}

/**
 * Every Button, Image and Signature widget of the document, from the form's
 * field tree (pages without fields are never read).
 */
export async function readOwnFields(r: PdfReader): Promise<OwnFieldFacts[]> {
  const root = await r.resolve(r.trailer.get('Root'));
  if (!isDict(root)) return [];
  const acro = await r.resolve(root.get('AcroForm'));
  const fields = isDict(acro) ? await r.resolve(acro.get('Fields')) : undefined;
  if (!Array.isArray(fields) || fields.length === 0) return [];
  const pages = await r.pages();
  const byNum = new Map(pages.map((p, i) => [p.num, i]));
  const pageIndex = (ref: PdfRef): number => byNum.get(ref.num) ?? -1;
  // Widgets without a /P: found in the pages' /Annots once, if any.
  let annotPage: Map<number, number> | null = null;
  const pageOfWidget = async (ref: PdfRef, d: PdfDict): Promise<number> => {
    const p = d.get('P');
    if (p instanceof PdfRef && byNum.has(p.num)) return pageIndex(p);
    if (!annotPage) {
      annotPage = new Map();
      for (const [i, pg] of pages.entries()) {
        const annots = await r.resolve(pg.dict.get('Annots'));
        for (const a of Array.isArray(annots) ? annots : [])
          if (a instanceof PdfRef) annotPage.set(a.num, i);
      }
    }
    return annotPage.get(ref.num) ?? -1;
  };
  const named = namedDests(r, root, pageIndex);
  const out: OwnFieldFacts[] = [];
  const seen = new Set<number>();
  let count = 0;
  const visit = async (v: PdfValue, depth: number): Promise<void> => {
    if (!(v instanceof PdfRef) || seen.has(v.num) || depth > MAX_DEPTH || count++ > MAX_FIELDS)
      return;
    seen.add(v.num);
    const d = await r.get(v);
    if (!isDict(d)) return;
    const kids = await r.resolve(d.get('Kids'));
    if (Array.isArray(kids) && kids.length > 0) {
      for (const k of kids) await visit(k, depth + 1);
      return;
    }
    if (nameOf(d.get('Subtype')) !== 'Widget' && !d.has('Rect')) return;
    const ft = nameOf(await inherited(r, d, 'FT'));
    const ff = numOf(await inherited(r, d, 'Ff')) ?? 0;
    const push = ft === 'Btn' && (ff & FF_PUSH_BUTTON) !== 0 && (ff & FF_RADIO) === 0;
    if (!push && ft !== 'Sig') return;
    const act = await r.resolve(d.get('A'));
    const aa = await r.resolve(d.get('AA'));
    const up = isDict(aa) ? await r.resolve(aa.get('U')) : undefined;
    const script = async (x: PdfValue | undefined): Promise<string> => {
      if (!isDict(x) || nameOf(x.get('S')) !== 'JavaScript') return '';
      const js = await r.resolve(x.get('JS'));
      if (js instanceof PdfString) return js.text();
      if (js instanceof PdfStream) return new TextDecoder('latin1').decode(await r.decode(js));
      return '';
    };
    const image = push && (isImageMarker(await script(act)) || isImageMarker(await script(up)));
    const kind = ft === 'Sig' ? 'signature' : image ? 'image' : 'button';
    const l = await lookOf(r, d, image);
    const nm = d.get('NM');
    const page = await pageOfWidget(v, d);
    const value = await inherited(r, d, 'V');
    out.push({
      id: nm instanceof PdfString && nm.text() ? nm.text() : stableAnnotId(v.num, page, 0),
      page,
      name: await fullName(r, d),
      kind,
      label: l.label,
      look: l.look,
      caption: l.caption,
      tooltip: text(await inherited(r, d, 'TU')),
      readOnly: (ff & FF_READ_ONLY) !== 0,
      visibility: visibilityOf(numOf(d.get('F')) ?? 0),
      action:
        kind === 'button'
          ? (await readAction(d, (x) => r.resolve(x), pageIndex, named)).action
          : { kind: 'none' },
      hasPicture: l.picture !== null,
      signed: ft === 'Sig' && isDict(value),
    });
  };
  for (const f of fields) await visit(f, 0);
  return out;
}

// ------------------------------------------------------------------ writing

/** Adds the widget to its page's /Annots and the field to /AcroForm /Fields. */
async function attach(
  e: Edit,
  page: number,
  widget: PdfRef,
  font: OwnCaption['font'],
): Promise<void> {
  const p = await pageAt(e, page);
  const annotsV = p.dict.get('Annots');
  const annots = await e.resolve(annotsV);
  const list = [...(Array.isArray(annots) ? annots : []), widget];
  if (annotsV instanceof PdfRef) e.put(annotsV.num, list);
  else {
    p.dict.set('Annots', list);
    e.put(p.ref.num, p.dict);
  }
  const af = await acroForm(e, font);
  const fieldsV = af.dict.get('Fields');
  const fields = await e.resolve(fieldsV);
  const all = [...(Array.isArray(fields) ? fields : []), widget];
  if (fieldsV instanceof PdfRef) e.put(fieldsV.num, all);
  else af.dict.set('Fields', all);
  await af.write(af.dict);
}

/** The /A of a Button's action, with page targets resolved on this edit. */
async function actionOf(e: Edit, props: OwnFieldProps): Promise<PdfDict | null> {
  const a = props.action;
  if (!a) return null;
  if (a.kind === 'goto') {
    const p = await pageAt(e, a.page);
    return actionDict(a, () => p);
  }
  return actionDict(a, () => {
    throw new Error('no page');
  });
}

const rectSize = (rect: readonly number[]) => ({
  w: Math.abs((rect[2] ?? 0) - (rect[0] ?? 0)),
  h: Math.abs((rect[3] ?? 0) - (rect[1] ?? 0)),
});

async function rectOf(e: Edit, d: PdfDict): Promise<UserRect> {
  const r = await e.resolve(d.get('Rect'));
  const n = Array.isArray(r) ? r.filter((x): x is number => typeof x === 'number') : [];
  if (n.length !== 4) throw new RpcError('field-missing', 'The field has no rectangle');
  const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = n;
  return [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
}

/** Writes /MK, /BS, /DA and /AP of a widget dictionary from its look. */
async function drawWidget(
  e: Edit,
  d: PdfDict,
  rect: UserRect,
  look: OwnLook,
  caption: OwnCaption,
  label: string,
  picture: PdfRef | null,
  image: boolean,
): Promise<void> {
  const mk = await dictCopy(e, d.get('MK'));
  const box = boxOf(look);
  if (box.fill) mk.set('BG', rgbArray(box.fill));
  else mk.delete('BG');
  if (box.border) mk.set('BC', rgbArray(box.border));
  else mk.delete('BC');
  if (image) {
    mk.set('TP', 1);
    mk.set('IF', D({ SW: N('A'), S: N('P'), A: [0.5, 0.5], FB: false }));
    mk.delete('CA');
  } else mk.set('CA', S(label));
  if (picture) mk.set('I', picture);
  else mk.delete('I');
  d.set('MK', mk);
  d.set(
    'BS',
    D({
      Type: N('Border'),
      W: box.border ? box.width : 0,
      S: N(box.style === 'raised' ? 'B' : 'S'),
    }),
  );
  const color = rgbOfHex(caption.color) ?? [0, 0, 0];
  d.set('DA', S(defaultAppearance({ font: caption.font, size: caption.size, color })));
  const { w, h } = rectSize(rect);
  d.set('AP', D({ N: await appearance(e, w, h, look, image ? '' : label, caption, picture) }));
}

/** Names already used by the form's fields (full names). */
async function takenNames(e: Edit): Promise<Set<string>> {
  const taken = new Set<string>();
  const cat = await catalog(e);
  const acro = await e.resolve(cat.dict.get('AcroForm'));
  const fields = isDict(acro) ? await e.resolve(acro.get('Fields')) : undefined;
  const seen = new Set<number>();
  const walk = async (v: PdfValue, prefix: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH || taken.size > MAX_FIELDS) return;
    if (v instanceof PdfRef) {
      if (seen.has(v.num)) return;
      seen.add(v.num);
    }
    const d = await e.resolve(v);
    if (!isDict(d)) return;
    const t = d.get('T');
    const name = t instanceof PdfString ? (prefix ? `${prefix}.${t.text()}` : t.text()) : prefix;
    if (name) taken.add(name);
    const kids = await e.resolve(d.get('Kids'));
    for (const k of Array.isArray(kids) ? kids : []) await walk(k, name, depth + 1);
  };
  for (const f of Array.isArray(fields) ? fields : []) await walk(f, '', 0);
  return taken;
}

/** A new Button or Image field on `page` at `rect` (user space). */
async function create(e: Edit, op: Extract<OwnFieldOp, { op: 'create' }>): Promise<number> {
  const name = op.name.trim();
  if (!name || name.includes('.')) throw new RpcError('field-name', 'Not a field name');
  if ((await takenNames(e)).has(name)) throw new RpcError('field-name-taken', 'The name is taken');
  const image = op.kind === 'image';
  const p = await pageAt(e, op.page);
  const props = op.props;
  const look = props.look ?? (image ? IMAGE_LOOK : BUTTON_LOOK);
  const caption = props.caption ?? BUTTON_CAPTION;
  const readOnly = props.readOnly ?? false;
  const d = D({
    Type: N('Annot'),
    Subtype: N('Widget'),
    FT: N('Btn'),
    Ff: FF_PUSH_BUTTON | (readOnly ? FF_READ_ONLY : 0),
    T: S(name),
    NM: S(op.nm),
    Rect: [...op.rect],
    F: flagsOf(props.visibility ?? 'shown'),
    P: p.ref,
  });
  if (props.tooltip?.trim()) d.set('TU', S(props.tooltip.trim()));
  if (image) d.set('A', D({ Type: N('Action'), S: N('JavaScript'), JS: S(IMAGE_PICK) }));
  else {
    const a = await actionOf(e, props);
    if (a) d.set('A', a);
  }
  await drawWidget(e, d, op.rect, look, caption, props.label ?? '', null, image);
  const ref = e.add(d);
  await attach(e, op.page, ref, caption.font);
  return op.page;
}

/** Field Properties' changes on a Button or Image field (any made elsewhere too). */
async function update(e: Edit, op: Extract<OwnFieldOp, { op: 'update' }>): Promise<number> {
  const w = await widgetAt(e, op.page, op.id);
  const f = await fieldOf(e, w);
  const merged = f.ref.num === w.ref.num;
  const props = op.props;
  const res = { resolve: (v: PdfValue | undefined) => e.resolve(v) };
  const ff = numOf(await inherited(res, w.dict, 'Ff')) ?? 0;
  if (nameOf(await inherited(res, w.dict, 'FT')) !== 'Btn' || !(ff & FF_PUSH_BUTTON))
    throw new RpcError('field-kind', 'Not a button');
  const act = await e.resolve(w.dict.get('A'));
  const image =
    isDict(act) &&
    nameOf(act.get('S')) === 'JavaScript' &&
    isImageMarker(text(await e.resolve(act.get('JS'))));
  if (props.name !== undefined) {
    const name = props.name.trim();
    if (!name || name.includes('.')) throw new RpcError('field-name', 'Not a field name');
    if (name !== text(f.dict.get('T'))) {
      if ((await takenNames(e)).has(name))
        throw new RpcError('field-name-taken', 'The name is taken');
      f.dict.set('T', S(name));
    }
  }
  if (props.tooltip !== undefined) {
    if (props.tooltip.trim()) f.dict.set('TU', S(props.tooltip.trim()));
    else f.dict.delete('TU');
  }
  if (props.readOnly !== undefined) {
    const own = numOf(f.dict.get('Ff')) ?? ff;
    f.dict.set('Ff', props.readOnly ? own | FF_READ_ONLY : own & ~FF_READ_ONLY);
  }
  if (props.visibility !== undefined) {
    const own = numOf(w.dict.get('F')) ?? 0;
    w.dict.set('F', (own & ~F_VISIBILITY) | flagsOf(props.visibility));
  }
  if (props.action !== undefined && !image) {
    const a = await actionOf(e, props);
    if (a) w.dict.set('A', a);
    else w.dict.delete('A');
    // A mouse-up action made elsewhere would still run in other readers.
    const aa = await dictCopy(e, w.dict.get('AA'));
    if (aa.delete('U')) {
      if (aa.size) w.dict.set('AA', aa);
      else w.dict.delete('AA');
    }
  }
  if (props.label !== undefined || props.look !== undefined || props.caption !== undefined) {
    const now = await lookOf(res, w.dict, image);
    await drawWidget(
      e,
      w.dict,
      await rectOf(e, w.dict),
      props.look ?? now.look,
      props.caption ?? now.caption,
      props.label ?? now.label,
      image ? now.picture : null,
      image,
    );
  }
  // A merged field and widget is one dictionary (`f` is `w`).
  e.put(w.ref.num, w.dict);
  if (!merged) e.put(f.ref.num, f.dict);
  return op.page;
}

/** A picked PNG or JPG as an icon form (its /BBox the picture's size in pixels). */
async function pictureForm(e: Edit, bytes: ArrayBuffer): Promise<PdfRef> {
  if (bytes.byteLength > MAX_PICTURE_BYTES)
    throw new RpcError('picture-too-large', 'The picture is too large');
  const head = new Uint8Array(bytes);
  const info = readImageInfo(head);
  if (!info) throw new RpcError('picture-unsupported', 'Not a PNG or JPG picture');
  let image: PdfRef;
  let width: number;
  let height: number;
  const jpeg = info.kind === 'jpeg' ? jpegComponents(head) : null;
  if (
    info.kind === 'jpeg' &&
    info.orientation === 1 &&
    Math.max(info.width, info.height) <= MAX_IMAGE_SIDE &&
    (jpeg === 1 || jpeg === 3)
  ) {
    // A JPEG goes in as it is (ADR-039 Amendment 1 decision 4): no re-encoding.
    width = info.width;
    height = info.height;
    image = e.rawStream(
      D({
        Type: N('XObject'),
        Subtype: N('Image'),
        Width: width,
        Height: height,
        BitsPerComponent: 8,
        ColorSpace: N(jpeg === 1 ? 'DeviceGray' : 'DeviceRGB'),
        Filter: N('DCTDecode'),
      }),
      head,
    );
  } else {
    let decoded;
    try {
      decoded = await decodeImage(bytes);
    } catch {
      throw new RpcError('picture-unsupported', 'The picture could not be read');
    }
    width = decoded.width;
    height = decoded.height;
    image = writeImage(e, decoded);
  }
  return e.stream(
    D({
      Type: N('XObject'),
      Subtype: N('Form'),
      BBox: [0, 0, width, height],
      Resources: D({ XObject: D({ Im: image }) }),
    }),
    pictureFaceOps(width, height),
  );
}

/** The number of colour components of a JPEG's frame (null: not found). */
export function jpegComponents(b: Uint8Array): number | null {
  let at = 2;
  while (at + 4 <= b.length) {
    if (b[at] !== 0xff) return null;
    const m = b[at + 1] ?? 0;
    if (m === 0xff) {
      at++;
      continue;
    }
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) {
      at += 2;
      continue;
    }
    if (m === 0xd9 || m === 0xda) return null;
    const len = ((b[at + 2] ?? 0) << 8) | (b[at + 3] ?? 0);
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return b[at + 9] ?? null;
    at += 2 + len;
  }
  return null;
}

/** An Image field's picture, picked (`bytes`) or cleared (null). */
async function picture(
  e: Edit,
  id: string,
  page: number,
  bytes: ArrayBuffer | null,
): Promise<number> {
  const w = await widgetAt(e, page, id);
  const look = await lookOf({ resolve: (v) => e.resolve(v) }, w.dict, true);
  const form = bytes ? await pictureForm(e, bytes) : null;
  await drawWidget(e, w.dict, await rectOf(e, w.dict), look.look, look.caption, '', form, true);
  e.put(w.ref.num, w.dict);
  return page;
}

/** Removes widgets: from their page's /Annots, and their fields from the form. */
async function remove(e: Edit, items: { id: string; page: number }[]): Promise<number> {
  let page = -1;
  for (const item of items) {
    const w = await widgetAt(e, item.page, item.id);
    page = item.page;
    const p = await pageAt(e, item.page);
    const annotsV = p.dict.get('Annots');
    const annots = await e.resolve(annotsV);
    const kept = (Array.isArray(annots) ? annots : []).filter(
      (a) => !(a instanceof PdfRef && a.num === w.ref.num),
    );
    if (annotsV instanceof PdfRef) e.put(annotsV.num, kept);
    else {
      p.dict.set('Annots', kept);
      e.put(p.ref.num, p.dict);
    }
    // The widget leaves its parent's /Kids, or the form's /Fields; an empty parent goes too.
    let child = w.ref;
    let parentV = w.dict.get('Parent');
    for (let depth = 0; depth < MAX_DEPTH; depth++) {
      if (parentV instanceof PdfRef) {
        const parent = await dictCopy(e, parentV);
        const kids = await e.resolve(parent.get('Kids'));
        const left = (Array.isArray(kids) ? kids : []).filter(
          (k) => !(k instanceof PdfRef && k.num === child.num),
        );
        parent.set('Kids', left);
        e.put(parentV.num, parent);
        if (left.length > 0) break;
        child = parentV;
        parentV = parent.get('Parent');
        continue;
      }
      const cat = await catalog(e);
      const acroV = cat.dict.get('AcroForm');
      const acro = await dictCopy(e, acroV);
      const fieldsV = acro.get('Fields');
      const fields = await e.resolve(fieldsV);
      const left = (Array.isArray(fields) ? fields : []).filter(
        (k) => !(k instanceof PdfRef && k.num === child.num),
      );
      if (fieldsV instanceof PdfRef) e.put(fieldsV.num, left);
      else {
        acro.set('Fields', left);
        if (acroV instanceof PdfRef) e.put(acroV.num, acro);
        else {
          cat.dict.set('AcroForm', acro);
          e.put(cat.ref.num, cat.dict);
        }
      }
      break;
    }
  }
  return page;
}

/**
 * Duplicate (M16-05, D-94) of Buttons and Image fields: each copy is a new
 * field drawn with the original's look, label, picture, tooltip, flags and
 * action. A script is never copied (rule 4): an Image field's copy gets the
 * fixed picture marker, and a button's script action is left out.
 */
async function duplicate(
  e: Edit,
  items: Extract<OwnFieldOp, { op: 'duplicate' }>['items'],
): Promise<number> {
  let page = -1;
  const taken = await takenNames(e);
  const res = { resolve: (v: PdfValue | undefined) => e.resolve(v) };
  for (const item of items) {
    const name = item.name.trim();
    if (!name || name.includes('.')) throw new RpcError('field-name', 'Not a field name');
    if (taken.has(name)) throw new RpcError('field-name-taken', 'The name is taken');
    taken.add(name);
    const w = await widgetAt(e, item.page, item.id);
    const ff = numOf(await inherited(res, w.dict, 'Ff')) ?? 0;
    if (nameOf(await inherited(res, w.dict, 'FT')) !== 'Btn' || !(ff & FF_PUSH_BUTTON))
      throw new RpcError('field-kind', 'Not a button');
    let action = w.dict.get('A');
    const act = await e.resolve(action);
    const image =
      isDict(act) &&
      nameOf(act.get('S')) === 'JavaScript' &&
      isImageMarker(text(await e.resolve(act.get('JS'))));
    if (action === undefined) {
      const aa = await e.resolve(w.dict.get('AA'));
      if (isDict(aa)) action = aa.get('U');
    }
    const p = await pageAt(e, item.page);
    const tooltip = text(await inherited(res, w.dict, 'TU'));
    const d = D({
      Type: N('Annot'),
      Subtype: N('Widget'),
      FT: N('Btn'),
      Ff: ff & (FF_PUSH_BUTTON | FF_READ_ONLY),
      T: S(name),
      NM: S(item.nm),
      Rect: [...item.rect],
      F: numOf(await e.resolve(w.dict.get('F'))) ?? flagsOf('shown'),
      P: p.ref,
    });
    if (tooltip) d.set('TU', S(tooltip));
    if (image) d.set('A', D({ Type: N('Action'), S: N('JavaScript'), JS: S(IMAGE_PICK) }));
    else if (action !== undefined && !(await hasScript(e, action))) d.set('A', action);
    const now = await lookOf(res, w.dict, image);
    await drawWidget(
      e,
      d,
      item.rect,
      now.look,
      now.caption,
      now.label,
      image ? now.picture : null,
      image,
    );
    await attach(e, item.page, e.add(d), now.caption.font);
    page = item.page;
  }
  return page;
}

/** One change of Field Properties, the tools or the field menu. Returns the page it is on. */
export async function editOwnField(e: Edit, op: OwnFieldOp): Promise<number> {
  switch (op.op) {
    case 'create':
      return create(e, op);
    case 'update':
      return update(e, op);
    case 'picture':
      return picture(e, op.id, op.page, op.image);
    case 'clearPicture':
      return picture(e, op.id, op.page, null);
    case 'delete':
      return remove(e, op.items);
    case 'duplicate':
      return duplicate(e, op.items);
  }
}
