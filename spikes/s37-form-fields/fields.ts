// Spike S37 (M16-02, D-96): the four new field kinds written by our object
// layer (the route of S36: the Work worker builds whole objects on the
// document's current state, the Render worker applies them with
// SaveTracker.applyObjects, the next Ctrl+S writes one narrow incremental
// revision). @embedpdf/plugin-form cannot create these kinds.
//
// Each field is one merged field/widget dictionary (no /Kids), with /NM so
// the annotation plugin has a stable id, /MK and /BS for its look, /DA with
// the form's /Helv, and our own appearance stream.
import {
  D,
  N,
  PdfRef,
  S,
  isDict,
  type PdfDict,
  type PdfValue,
} from '../../src/model/pdf/objects.ts';
import { catalog, dictCopy, type Edit } from '../s36-page-content/edit.ts';
import { actionDict, type ButtonAction } from './actions.ts';
import {
  buttonAP,
  captionSize,
  emptyAP,
  fit,
  inner,
  pictureAP,
  type BoxLook,
  type CaptionLook,
  type RGB,
} from './appearance.ts';
import { IMAGE_PICK, dateScripts, type DateFormatId } from './markers.ts';
import { pictureObjects, type Picture } from './pictures.ts';

export type Rect = [number, number, number, number];

export interface FieldBase {
  page: number;
  rect: Rect;
  name: string;
  /** /NM: the annotation plugin's id for the widget. */
  nm: string;
  tooltip?: string;
  readOnly?: boolean;
  /** shown (/F 4), hidden (/F 2), or shown but not printed (/F 0). */
  visibility?: 'shown' | 'hidden' | 'noPrint';
}

/** Field flags (ISO 32000-1 tables 221, 226). */
export const FF_READ_ONLY = 1;
export const FF_PUSH_BUTTON = 1 << 16;
const F_HIDDEN = 2;
const F_PRINT = 4;

const colour = (c: RGB): PdfValue[] => [c[0], c[1], c[2]];
const flagsOf = (v: FieldBase['visibility']) =>
  v === 'hidden' ? F_HIDDEN : v === 'noPrint' ? 0 : F_PRINT;

/** A page's reference, its dictionary as this edit has it, and its top (for /XYZ). */
export async function pageAt(
  ed: Edit,
  index: number,
): Promise<{ ref: PdfRef; dict: PdfDict; top: number }> {
  const pages = await ed.r.pages();
  const p = pages[index];
  if (!p) throw new Error(`no page ${String(index)}`);
  const ref = new PdfRef(p.num);
  const dict = await dictCopy(ed, ref);
  const box = (await ed.resolve(dict.get('CropBox') ?? dict.get('MediaBox'))) as number[];
  return { ref, dict, top: box[3] ?? 792 };
}

/**
 * The document's /AcroForm, made when missing, with /Helv in its /DR (the
 * form plugin's text fields use it too). Returns the dictionary and a writer
 * that puts it back where it lives (an object of its own, or inline in the
 * catalog).
 */
export async function acroForm(
  ed: Edit,
): Promise<{ dict: PdfDict; write: (d: PdfDict) => Promise<void> }> {
  const cat = await catalog(ed);
  const v = cat.dict.get('AcroForm');
  const dict = await dictCopy(ed, v);
  if (!dict.has('Fields')) dict.set('Fields', []);
  const dr = await dictCopy(ed, dict.get('DR'));
  const fonts = await dictCopy(ed, dr.get('Font'));
  if (!fonts.has('Helv')) {
    fonts.set(
      'Helv',
      ed.add(
        D({
          Type: N('Font'),
          Subtype: N('Type1'),
          BaseFont: N('Helvetica'),
          Encoding: N('WinAnsiEncoding'),
        }),
      ),
    );
    dr.set('Font', fonts);
    dict.set('DR', dr);
  }
  if (!dict.has('DA')) dict.set('DA', S('/Helv 0 Tf 0 g'));
  return {
    dict,
    write: async (d) => {
      if (v instanceof PdfRef) ed.put(v.num, d);
      else {
        const c = await catalog(ed);
        c.dict.set('AcroForm', ed.add(d));
        ed.put(c.ref.num, c.dict);
      }
    },
  };
}

/** Adds the widget to its page's /Annots and the field to /AcroForm /Fields. */
async function attach(ed: Edit, page: number, widget: PdfRef): Promise<void> {
  const p = await pageAt(ed, page);
  const annotsV = p.dict.get('Annots');
  const annots = (await ed.resolve(annotsV)) as PdfValue[] | undefined;
  const list = [...(Array.isArray(annots) ? annots : []), widget];
  if (annotsV instanceof PdfRef) ed.put(annotsV.num, list);
  else {
    p.dict.set('Annots', list);
    ed.put(p.ref.num, p.dict);
  }
  const af = await acroForm(ed);
  const fieldsV = af.dict.get('Fields');
  const fields = (await ed.resolve(fieldsV)) as PdfValue[] | undefined;
  const all = [...(Array.isArray(fields) ? fields : []), widget];
  if (fieldsV instanceof PdfRef) ed.put(fieldsV.num, all);
  else af.dict.set('Fields', all);
  await af.write(af.dict);
}

/** The common part of every new widget. */
async function widgetBase(
  ed: Edit,
  f: FieldBase,
  ft: 'Btn' | 'Tx' | 'Sig',
  ff: number,
): Promise<PdfDict> {
  const p = await pageAt(ed, f.page);
  const d = D({
    Type: N('Annot'),
    Subtype: N('Widget'),
    FT: N(ft),
    T: S(f.name),
    NM: S(f.nm),
    Rect: [...f.rect],
    F: flagsOf(f.visibility),
    P: p.ref,
  });
  if (ff | (f.readOnly ? FF_READ_ONLY : 0)) d.set('Ff', ff | (f.readOnly ? FF_READ_ONLY : 0));
  if (f.tooltip) d.set('TU', S(f.tooltip));
  return d;
}

const size = (r: Rect) => ({ w: r[2] - r[0], h: r[3] - r[1] });

const mk = (look: BoxLook, extra: Record<string, PdfValue> = {}): PdfDict => {
  const d = D(extra);
  if (look.fill) d.set('BG', colour(look.fill));
  if (look.border) d.set('BC', colour(look.border));
  return d;
};

const bs = (look: BoxLook): PdfDict =>
  D({
    Type: N('Border'),
    W: look.border ? look.width : 0,
    S: N(look.style === 'raised' ? 'B' : 'S'),
  });

/** An appearance stream of the widget's size, with the form's /Helv when it shows text. */
async function apStream(ed: Edit, w: number, h: number, ops: string, xobjects?: PdfDict) {
  const res = D({});
  if (ops.includes('/Helv')) {
    const af = await acroForm(ed);
    const fonts = (await dictCopy(ed, af.dict.get('DR'))).get('Font');
    const helv = isDict(fonts) ? fonts.get('Helv') : undefined;
    if (helv) res.set('Font', D({ Helv: helv }));
  }
  if (xobjects) res.set('XObject', xobjects);
  return ed.stream(
    { Type: N('XObject'), Subtype: N('Form'), BBox: [0, 0, w, h], Resources: res },
    ops,
  );
}

// ------------------------------------------------------------------ Button

export interface ButtonSpec extends FieldBase {
  label: string;
  box: BoxLook;
  caption: CaptionLook;
  action: ButtonAction;
}

/** A labelled push button with one On click action (Q9, Q10). */
export async function addButton(ed: Edit, b: ButtonSpec): Promise<PdfRef> {
  const d = await widgetBase(ed, b, 'Btn', FF_PUSH_BUTTON);
  const { w, h } = size(b.rect);
  const fontSize = captionSize(b.label, w, h, b.box, b.caption.size);
  d.set('MK', mk(b.box, { CA: S(b.label) }));
  d.set('BS', bs(b.box));
  d.set(
    'DA',
    S(`/Helv ${String(fontSize)} Tf ${b.caption.text.map((c) => String(c)).join(' ')} rg`),
  );
  const pages = new Map<number, { ref: PdfRef; top: number }>();
  for (const [i] of (await ed.r.pages()).entries()) pages.set(i, await pageAt(ed, i));
  const a = actionDict(b.action, (i) => {
    const p = pages.get(i);
    if (!p) throw new Error(`no page ${String(i)}`);
    return p;
  });
  if (a) d.set('A', a);
  d.set('AP', D({ N: await apStream(ed, w, h, buttonAP(w, h, b.label, b.box, b.caption)) }));
  const ref = ed.add(d);
  await attach(ed, b.page, ref);
  return ref;
}

// ------------------------------------------------------------------ Image

export interface ImageSpec extends FieldBase {
  box: BoxLook;
}

/**
 * The standard image field: an icon-only push button (/MK /TP 1) that scales
 * its icon always and proportionally, centred (/IF), whose mouse-up action
 * is the fixed pick-a-picture marker other desktop readers run. Triya PDF
 * writes that string and never runs it.
 */
export async function addImageField(ed: Edit, f: ImageSpec): Promise<PdfRef> {
  const d = await widgetBase(ed, f, 'Btn', FF_PUSH_BUTTON);
  const { w, h } = size(f.rect);
  d.set(
    'MK',
    mk(f.box, {
      TP: 1,
      IF: D({ SW: N('A'), S: N('P'), A: [0.5, 0.5], FB: false }),
    }),
  );
  d.set('BS', bs(f.box));
  d.set('DA', S('/Helv 0 Tf 0 g'));
  d.set('A', D({ Type: N('Action'), S: N('JavaScript'), JS: S(IMAGE_PICK) }));
  d.set('AP', D({ N: await apStream(ed, w, h, emptyAP(w, h, f.box)) }));
  const ref = ed.add(d);
  await attach(ed, f.page, ref);
  return ref;
}

/** Puts a picture in an image field: /MK /I is the icon, the appearance shows it fitted. */
export async function setImage(ed: Edit, widget: PdfRef, pic: Picture): Promise<void> {
  const d = await dictCopy(ed, widget);
  const rect = (await ed.resolve(d.get('Rect'))) as Rect;
  const { w, h } = size(rect);
  const mkd = await dictCopy(ed, d.get('MK'));
  const look = await lookOf(ed, d);
  const p = pictureObjects(ed, pic);
  mkd.set('I', p.form);
  d.set('MK', mkd);
  const ap = await apStream(ed, w, h, pictureAP(w, h, look, p.bbox), D({ FRM: p.form }));
  d.set('AP', D({ N: ap }));
  ed.put(widget.num, d);
}

/** Clear Image: the icon goes, the empty box comes back. */
export async function clearImage(ed: Edit, widget: PdfRef): Promise<void> {
  const d = await dictCopy(ed, widget);
  const rect = (await ed.resolve(d.get('Rect'))) as Rect;
  const { w, h } = size(rect);
  const mkd = await dictCopy(ed, d.get('MK'));
  mkd.delete('I');
  d.set('MK', mkd);
  d.set('AP', D({ N: await apStream(ed, w, h, emptyAP(w, h, await lookOf(ed, d))) }));
  ed.put(widget.num, d);
}

/** A widget's box look, read back from /MK and /BS. */
async function lookOf(ed: Edit, d: PdfDict): Promise<BoxLook> {
  const mkd = await dictCopy(ed, d.get('MK'));
  const bsd = await dictCopy(ed, d.get('BS'));
  const rgb = (v: PdfValue | undefined): RGB | null =>
    Array.isArray(v) && v.length === 3 ? (v as unknown as RGB) : null;
  const border = rgb(mkd.get('BC'));
  return {
    fill: rgb(mkd.get('BG')),
    border,
    width: typeof bsd.get('W') === 'number' ? (bsd.get('W') as number) : border ? 1 : 0,
    style:
      bsd.get('S') instanceof Object && String((bsd.get('S') as { name?: string }).name) === 'B'
        ? 'raised'
        : 'flat',
  };
}

// ------------------------------------------------------------------ Date

export interface DateSpec extends FieldBase {
  format: DateFormatId;
  box: BoxLook;
  fontSize: number;
}

/**
 * A text field marked as a date in one of the four formats: the fixed format
 * (/AA /F) and keystroke (/AA /K) scripts other readers run for their date
 * picker and checks. Triya PDF reads them as markers and never runs them.
 */
export async function addDateField(ed: Edit, f: DateSpec): Promise<PdfRef> {
  const d = await widgetBase(ed, f, 'Tx', 0);
  const { w, h } = size(f.rect);
  const s = dateScripts(f.format);
  d.set('MK', mk(f.box));
  d.set('BS', bs(f.box));
  d.set('DA', S(`/Helv ${String(f.fontSize)} Tf 0 g`));
  d.set('V', S(''));
  d.set(
    'AA',
    D({
      F: D({ Type: N('Action'), S: N('JavaScript'), JS: S(s.format) }),
      K: D({ Type: N('Action'), S: N('JavaScript'), JS: S(s.keystroke) }),
    }),
  );
  d.set('AP', D({ N: await apStream(ed, w, h, emptyAP(w, h, f.box, true)) }));
  const ref = ed.add(d);
  await attach(ed, f.page, ref);
  return ref;
}

// ------------------------------------------------------------------ Signature

export interface SignatureSpec extends FieldBase {
  box: BoxLook;
}

/** An empty signature field (/FT /Sig, no /V): another app can sign it with a certificate. */
export async function addSignatureField(ed: Edit, f: SignatureSpec): Promise<PdfRef> {
  const d = await widgetBase(ed, f, 'Sig', 0);
  const { w, h } = size(f.rect);
  d.set('MK', mk(f.box));
  d.set('BS', bs(f.box));
  d.set('DA', S('/Helv 0 Tf 0 g'));
  d.set('AP', D({ N: await apStream(ed, w, h, emptyAP(w, h, f.box)) }));
  const ref = ed.add(d);
  await attach(ed, f.page, ref);
  return ref;
}

/** Triya data on the page: page /PieceInfo /TriyaPDF /Private /Signatures << /<id> entry >>. */
async function putSignatureData(ed: Edit, page: number, id: string, entry: PdfDict): Promise<void> {
  const p = await pageAt(ed, page);
  const pi = await dictCopy(ed, p.dict.get('PieceInfo'));
  const app = await dictCopy(ed, pi.get('TriyaPDF'));
  const priv = await dictCopy(ed, app.get('Private'));
  const sigs = await dictCopy(ed, priv.get('Signatures'));
  sigs.set(id, entry);
  priv.set('V', 1);
  priv.set('Signatures', sigs);
  app.set('Private', priv);
  app.set('LastModified', S('D:20261218120000Z'));
  pi.set('TriyaPDF', app);
  p.dict.set('PieceInfo', pi);
  p.dict.set('LastModified', S('D:20261218120000Z'));
  ed.put(p.ref.num, p.dict);
}

/**
 * Route (a): Sign Document's visual signature as a Stamp of its own, fitted
 * into the field's box with its proportions kept, on top of the empty field,
 * and tied to the field in Triya data. The field stays empty.
 */
export async function signatureAsStamp(
  ed: Edit,
  field: PdfRef,
  pic: Picture,
  nm: string,
): Promise<PdfRef> {
  const d = await dictCopy(ed, field);
  const rect = (await ed.resolve(d.get('Rect'))) as Rect;
  const page = (await ed.r.pages()).findIndex((p) => p.num === (d.get('P') as PdfRef).num);
  const look = await lookOf(ed, d);
  const [ix, iy, iw, ih] = inner(rect[2] - rect[0], rect[3] - rect[1], look);
  const pad = 2;
  const p = pictureObjects(ed, pic);
  const at = fit(iw - 2 * pad, ih - 2 * pad, p.bbox.w, p.bbox.h);
  const x0 = rect[0] + ix + pad + at.x;
  const y0 = rect[1] + iy + pad + at.y;
  const ap = ed.stream(
    {
      Type: N('XObject'),
      Subtype: N('Form'),
      BBox: [0, 0, at.w, at.h],
      Resources: D({ XObject: D({ FRM: p.form }) }),
    },
    `q ${String(at.w / p.bbox.w)} 0 0 ${String(at.h / p.bbox.h)} 0 0 cm /FRM Do Q`,
  );
  const pg = await pageAt(ed, page);
  const stamp = ed.add(
    D({
      Type: N('Annot'),
      Subtype: N('Stamp'),
      Rect: [x0, y0, x0 + at.w, y0 + at.h],
      F: F_PRINT,
      NM: S(nm),
      Name: N('Draft'),
      Subj: S('Signature'),
      T: S('Reviewer'),
      M: S('D:20261218120000Z'),
      CreationDate: S('D:20261218120000Z'),
      P: pg.ref,
      AP: D({ N: ap }),
    }),
  );
  const annotsV = pg.dict.get('Annots');
  const annots = (await ed.resolve(annotsV)) as PdfValue[];
  if (annotsV instanceof PdfRef) ed.put(annotsV.num, [...annots, stamp]);
  else {
    pg.dict.set('Annots', [...annots, stamp]);
    ed.put(pg.ref.num, pg.dict);
  }
  const name = d.get('T');
  await putSignatureData(ed, page, nm, D({ Field: name ?? S(''), Route: N('Stamp') }));
  return stamp;
}

/**
 * Route (b): the visual signature drawn in the field's own appearance, fitted
 * with its proportions kept. The field has no /V: it is still unsigned.
 */
export async function signatureInWidget(ed: Edit, field: PdfRef, pic: Picture): Promise<void> {
  const d = await dictCopy(ed, field);
  const rect = (await ed.resolve(d.get('Rect'))) as Rect;
  const { w, h } = size(rect);
  const look = await lookOf(ed, d);
  const p = pictureObjects(ed, pic);
  d.set(
    'AP',
    D({ N: await apStream(ed, w, h, pictureAP(w, h, look, p.bbox, 'FRM', 2), D({ FRM: p.form })) }),
  );
  ed.put(field.num, d);
  const page = (await ed.r.pages()).findIndex((x) => x.num === (d.get('P') as PdfRef).num);
  const nm = d.get('NM');
  await putSignatureData(
    ed,
    page,
    nm instanceof Object && 'text' in nm ? (nm as { text(): string }).text() : 'field',
    D({ Field: d.get('T') ?? S(''), Route: N('Widget') }),
  );
}

/** Clear Signature for route (b): the empty box comes back. */
export async function clearSignatureInWidget(ed: Edit, field: PdfRef): Promise<void> {
  const d = await dictCopy(ed, field);
  const rect = (await ed.resolve(d.get('Rect'))) as Rect;
  const { w, h } = size(rect);
  d.set('AP', D({ N: await apStream(ed, w, h, emptyAP(w, h, await lookOf(ed, d))) }));
  ed.put(field.num, d);
}
