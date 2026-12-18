/* eslint-disable @typescript-eslint/no-non-null-assertion -- spike code: pages known to exist */
// Spike S38 (M16-03, D-98): the two routes a stamp takes into a document.
//
// Route A, one stamp (a click, Enter, a value changed later): the main thread
// asks EmbedPDF for a Stamp (createPageAnnotation / updatePageAnnotation, as
// every markup), and the Render worker draws our appearance on it right after
// the executor call, as it does for a measurement's caption: the drawing in
// the stamp's own box, wrapped by `assemble` and set with
// EPDFAnnot_SetAppearanceFromPage (which copies the font subsets into the
// file; save/sharedFonts.ts shares them at Ctrl+S). The Triya data rides the
// page's /PieceInfo through the object layer (a staged page key).
//
// Route B, one stamp on many pages (Place on Pages, M16-15): the Work worker
// builds the objects on the current state and the Render worker joins them
// (SaveTracker.applyObjects, the Combine / page marks route), one undo step:
// ONE drawing form with ONE copy of each font for every page, and per page a
// small wrapper form (its own /BBox and the /Matrix that keeps it upright on a
// turned page) so that a later move or resize of one stamp, which rewrites
// its own appearance's box, leaves the others alone.
import {
  PdfAnnotationSubtype,
  type PdfAnnotationObject,
  type PdfDocumentObject,
  type PdfPageObject,
} from '@embedpdf/models';
import {
  isDict,
  N,
  PdfName,
  PdfRef,
  PdfString,
  type PdfDict,
  type PdfValue,
} from '../../src/model/pdf/objects.ts';
import { assemble, fontObjects } from '../../src/workers/render/commentFonts/appearance.ts';
import { exportAppearance } from '../../src/workers/render/freeTextColors.ts';
import { rawCall } from '../../src/workers/render/pdfium.ts';
import { noteMeasureFont } from '../../src/workers/render/save/sharedFonts.ts';
import { withAnnot, type Engine } from '../s34-measure-markups/engine.ts';
import { dictCopy, type Edit } from '../s36-page-content/edit.ts';
import type { Session } from '../s36-page-content/session.ts';
import { contentsOf, fill, iconName, subjectOf, type StampDesign, type Values } from './design.ts';
import { drawStamp, type Drawing } from './draw.ts';
import { anchoredRect, uprightMatrix, type Anchor, type Box, type PageView } from './geometry.ts';
import { withStamps, type StampEntry } from './triyaData.ts';

export const AUTHOR = 'S. Patil';

/** The engine's markups on a page, typed (EmbedPDF's task type reads as untyped to the linter). */
export function pageAnnots(
  e: Engine,
  doc: PdfDocumentObject,
  page: PdfPageObject,
): Promise<PdfAnnotationObject[]> {
  const get = e.native.getPageAnnotations.bind(e.native) as unknown as (
    d: PdfDocumentObject,
    p: PdfPageObject,
  ) => { toPromise(): Promise<PdfAnnotationObject[]> };
  return get(doc, page).toPromise();
}
export const WHEN = new Date('2026-12-18T09:30:00Z');
export const MODIFIED = 'D:20261218093000Z';

interface Heap {
  wasmExports: { malloc(n: number): number; free(p: number): void };
  HEAPU8: Uint8Array;
}

function setAppearanceFile(e: Engine, annot: number, file: Uint8Array): boolean {
  const heap = e.mod.pdfium as unknown as Heap;
  const ptr = heap.wasmExports.malloc(file.length);
  try {
    heap.HEAPU8.set(file, ptr);
    const tmp = rawCall(e.mod, 'FPDF_LoadMemDocument', ptr, file.length, '');
    if (!tmp) return false;
    try {
      return !!rawCall(e.mod, 'EPDFAnnot_SetAppearanceFromPage', annot, tmp, 0);
    } finally {
      rawCall(e.mod, 'FPDF_CloseDocument', tmp);
    }
  } finally {
    heap.wasmExports.free(ptr);
  }
}

function setRect(e: Engine, annot: number, r: Box): boolean {
  const heap = e.mod.pdfium as unknown as Heap & {
    setValue(p: number, v: number, t: 'float'): void;
  };
  const p = heap.wasmExports.malloc(16);
  try {
    // FS_RECTF: left, top, right, bottom.
    heap.setValue(p, r[0], 'float');
    heap.setValue(p + 4, r[3], 'float');
    heap.setValue(p + 8, r[2], 'float');
    heap.setValue(p + 12, r[1], 'float');
    return !!rawCall(e.mod, 'FPDFAnnot_SetRect', annot, p);
  } finally {
    heap.wasmExports.free(p);
  }
}

/** Route A's drawing step: our form as the Stamp's /AP /N (after the executor call). */
export function setStampAppearance(
  e: Engine,
  docId: string,
  page: number,
  id: string,
  drawing: Drawing,
  matrix: number[] = [1, 0, 0, 1, 0, 0],
  rect?: Box,
): { ok: boolean; fontBytes: number } {
  const out = withAnnot(e, docId, page, id, (annot) => {
    // A new box (a value change made the words longer): /Rect in user space, as measurements set theirs.
    if (rect && !setRect(e, annot, rect)) return { ok: false, fontBytes: 0 };
    const ex = exportAppearance(e.mod, annot);
    if (!ex) return { ok: false, fontBytes: 0 };
    const { file, fonts, fontBytes } = assemble(
      ex.bytes,
      { ...ex.ex.page, bbox: [0, 0, drawing.width, drawing.height], matrix },
      drawing.resources,
      drawing.ops,
      drawing.usage,
      drawing.names,
      drawing.sub,
      { italic: false },
    );
    const ok = setAppearanceFile(e, annot, file);
    // The app notes "our" fonts so Ctrl+S keeps one copy per face (sharedFonts.ts).
    if (ok)
      for (const ft of fonts) noteMeasureFont(docId, ft.baseFont, ft.face, ft.used, drawing.sub);
    return { ok, fontBytes };
  });
  return out ?? { ok: false, fontBytes: 0 };
}

/** EmbedPDF's device rect (top-left origin) of a user-space box on an unturned page. */
const deviceRect = (box: Box, pageHeight: number) => ({
  origin: { x: box[0], y: pageHeight - box[3] },
  size: { width: box[2] - box[0], height: box[3] - box[1] },
});

export interface Placed {
  id: string;
  page: number;
  rect: Box;
  design: StampDesign;
  entry: StampEntry;
  fontBytes: number;
  ms: number;
}

/**
 * Route A: one stamp at (x, y) (its bottom left, user space), at `scale` of
 * its natural size, as a click places it. Its Triya data is returned for the
 * page's /PieceInfo (stagePageData).
 */
export async function placeStamp(
  s: Session,
  page: number,
  id: string,
  template: StampDesign,
  values: Values,
  at: { x: number; y: number },
  scale = 1,
): Promise<Placed> {
  const e = s.e;
  const t0 = performance.now();
  const design = fill(template, values);
  const drawing = await drawStamp(e, design);
  const pg = s.doc.pages[page]!;
  const rect: Box = [at.x, at.y, at.x + drawing.width * scale, at.y + drawing.height * scale];
  const annot = {
    pageIndex: page,
    id,
    type: PdfAnnotationSubtype.STAMP,
    rect: deviceRect(rect, pg.size.height),
    flags: ['print'],
    opacity: 1,
    author: AUTHOR,
    created: WHEN,
    modified: WHEN,
    contents: contentsOf(design),
    subject: subjectOf(template),
  };
  const args: unknown[] = [s.doc, pg, annot];
  await (
    e.native.createPageAnnotation.bind(e.native) as (...a: unknown[]) => {
      toPromise(): Promise<unknown>;
    }
  )(...args).toPromise();
  e.tracker.recordMutation('createPageAnnotation', args);
  const r = setStampAppearance(e, s.doc.id, page, id, drawing);
  if (!r.ok) throw new Error(`${id}: appearance not set`);
  return {
    id,
    page,
    rect,
    design,
    entry: { template, values, rect },
    fontBytes: r.fontBytes,
    ms: performance.now() - t0,
  };
}

/**
 * Route A again for a value changed in the Properties pane: the stamp's words
 * through EmbedPDF (updatePageAnnotation: /Contents, one undo step), then its
 * appearance drawn again by the Render worker in the box it has now (moved or
 * resized here or elsewhere: the same corner and scale, the width following
 * the new words), upright on a turned page. The Render worker sets /Rect
 * itself, as it does for a measurement, and hands the new box back.
 */
export async function changeValues(
  s: Session,
  p: Placed,
  values: Values,
  rotate = 0,
): Promise<{ placed: Placed; ms: number }> {
  const e = s.e;
  const t0 = performance.now();
  const design = fill(p.entry.template, values);
  const drawing = await drawStamp(e, design);
  const pg = s.doc.pages[p.page]!;
  const annots = await pageAnnots(e, s.doc, pg);
  const a = annots.find((x) => x.id === p.id);
  if (!a) throw new Error(`${p.id}: not found`);
  const turned = rotate % 180 !== 0;
  const scale = (turned ? p.rect[2] - p.rect[0] : p.rect[3] - p.rect[1]) / drawing.height;
  const w = drawing.width * scale;
  const h = drawing.height * scale;
  // The corner that stays: the reader's top left (user-space corner by rotation).
  const [x0, y0, x1, y1] = p.rect;
  const rect: Box =
    rotate === 90
      ? [x0, y0, x0 + h, y0 + w]
      : rotate === 180
        ? [x1 - w, y0, x1, y0 + h]
        : rotate === 270
          ? [x1 - h, y1 - w, x1, y1]
          : [x0, y1 - h, x0 + w, y1];
  const next = { ...a, contents: contentsOf(design) };
  const args: unknown[] = [s.doc, pg, next];
  await (
    e.native.updatePageAnnotation.bind(e.native) as (...x: unknown[]) => {
      toPromise(): Promise<unknown>;
    }
  )(...args).toPromise();
  e.tracker.recordMutation('updatePageAnnotation', args);
  const r = setStampAppearance(e, s.doc.id, p.page, p.id, drawing, uprightMatrix(rotate), rect);
  if (!r.ok) throw new Error(`${p.id}: appearance not redrawn`);
  return {
    placed: { ...p, rect, design, entry: { ...p.entry, values, rect }, fontBytes: r.fontBytes },
    ms: performance.now() - t0,
  };
}

/** The page's /PieceInfo with these stamps' entries, staged through the object layer. */
export async function stagePageData(s: Session, page: number, placed: Placed[]): Promise<void> {
  const r = await s.reader();
  const pages = await r.pages();
  const dict = pages[page]?.dict;
  const pi = withStamps(
    await r.resolve(dict?.get('PieceInfo')),
    new Map(placed.map((p) => [p.id, p.entry])),
    MODIFIED,
  );
  s.e.tracker.stagePatch(
    s.doc.id,
    { page },
    new Map<string, PdfValue>([
      ['PieceInfo', pi],
      ['LastModified', PdfString.of(MODIFIED)],
    ]),
  );
}

/**
 * /Name with the stamp's words, as a sticky object-layer key on the stamp:
 * EmbedPDF writes only its enum's names, and writes /Name /Custom back on every
 * updatePageAnnotation. The app adds 'Name' to the annotation keys
 * (objects/patches.ts ANNOT_KEYS, M16-13); until then the spike lets the key
 * check pass for /Name alone, for this one synchronous call, so that the file
 * is written exactly as the app will write it (the Ctrl+S tail, shared fonts).
 */
export function writeIconNames(
  s: Session,
  list: readonly { id: string; page: number; name: string }[],
): void {
  // eslint-disable-next-line @typescript-eslint/unbound-method -- restored below
  const has = Set.prototype.has;
  Set.prototype.has = function (this: Set<unknown>, k: unknown): boolean {
    return k === 'Name' || has.call(this, k);
  };
  try {
    for (const x of list)
      s.e.tracker.stagePatch(
        s.doc.id,
        { page: x.page, annot: x.id },
        new Map<string, PdfValue>([['Name', new PdfName(x.name)]]),
      );
  } finally {
    Set.prototype.has = has;
  }
}

// ------------------------------------------------------------------ route B

export interface Spread {
  pages: number[];
  ids: string[];
  rects: Box[];
  /** The shared drawing form's object number. */
  form: number;
  objects: number;
  ms: { draw: number; build: number; apply: number };
}

/** A page's crop box and rotation (inherited keys are not used by the spike's pages). */
function viewOf(dict: PdfDict): PageView {
  const box = (v: PdfValue | undefined): Box | null =>
    Array.isArray(v) && v.length === 4 && v.every((n) => typeof n === 'number') ? (v as Box) : null;
  const crop = box(dict.get('CropBox')) ?? box(dict.get('MediaBox')) ?? [0, 0, 612, 792];
  const r = dict.get('Rotate');
  return { crop, rotate: typeof r === 'number' ? r : 0 };
}

/**
 * Route B: the same stamp on `pages`, at `anchor` with margins, upright on
 * every page. `share`: 'wrapped' (one drawing, a wrapper per page; the
 * proposal) or 'direct' (every /AP /N the same form; the alternative the
 * spike checks against a move).
 */
export async function placeOnPages(
  s: Session,
  pages: number[],
  template: StampDesign,
  values: Values,
  anchor: Anchor,
  margin: { x: number; y: number },
  share: 'wrapped' | 'direct',
  idPrefix: string,
): Promise<Spread> {
  const e = s.e;
  const t0 = performance.now();
  const design = fill(template, values);
  const drawing = await drawStamp(e, design);
  const t1 = performance.now();
  const ids: string[] = [];
  const rects: Box[] = [];
  let form = 0;
  const done = await s.change(async (ed) => {
    form = sharedForm(ed, drawing);
    const all = await ed.r.pages();
    for (const page of pages) {
      const pg = all[page];
      if (!pg) continue;
      const pageRef = new PdfRef(pg.num);
      const dict = await dictCopy(ed, pageRef);
      const view = viewOf(dict);
      const rect = anchoredRect(view, drawing.width, drawing.height, anchor, margin.x, margin.y);
      const id = `${idPrefix}-${String(page + 1).padStart(2, '0')}`;
      const ap =
        share === 'wrapped'
          ? ed.stream(
              {
                Type: N('XObject'),
                Subtype: N('Form'),
                BBox: [0, 0, r3(drawing.width), r3(drawing.height)],
                Matrix: uprightMatrix(view.rotate),
                Resources: new Map([['XObject', new Map([['TS', new PdfRef(form)]])]]),
              },
              '/TS Do',
            )
          : new PdfRef(form);
      const annot = ed.add(
        new Map<string, PdfValue>([
          ['Type', N('Annot')],
          ['Subtype', N('Stamp')],
          ['Rect', rect.map(r3)],
          ['AP', new Map([['N', ap]])],
          ['F', 4],
          ['NM', PdfString.of(id)],
          ['P', pageRef],
          ['Name', N(iconName(design))],
          ['Subj', PdfString.of(subjectOf(template))],
          ['Contents', PdfString.of(contentsOf(design))],
          ['T', PdfString.of(AUTHOR)],
          ['M', PdfString.of(MODIFIED)],
          ['CreationDate', PdfString.of(MODIFIED)],
        ]),
      );
      const old = dict.get('Annots');
      if (old instanceof PdfRef) {
        const arr = await ed.get(old);
        ed.put(old.num, [...(Array.isArray(arr) ? arr : []), annot]);
      } else dict.set('Annots', [...(Array.isArray(old) ? old : []), annot]);
      const entry: StampEntry = { template, values, rect };
      dict.set(
        'PieceInfo',
        withStamps(await ed.resolve(dict.get('PieceInfo')), new Map([[id, entry]]), MODIFIED),
      );
      dict.set('LastModified', PdfString.of(MODIFIED));
      ed.put(pg.num, dict);
      ids.push(id);
      rects.push(rect);
    }
  }, 'annotate');
  return {
    pages,
    ids,
    rects,
    form,
    objects: done.objects,
    ms: { draw: t1 - t0, build: done.ms.build, apply: done.ms.apply },
  };
}

const r3 = (n: number): number => Math.round(n * 1000) / 1000;

/** One drawing form with one copy of each font subset, new objects of `ed`. */
export function sharedForm(ed: Edit, drawing: Drawing): number {
  const fontRes = new Map<string, PdfValue>();
  for (const [face, used] of drawing.usage) {
    const first = ed.alloc();
    for (let i = 0; i < 4; i++) ed.alloc();
    const r = fontObjects(face, used, first, drawing.sub, { italic: false });
    for (const o of r.objects) ed.putSerialized(o);
    fontRes.set(drawing.names.get(face) ?? 'F0', r.type0);
  }
  const res: PdfDict = new Map(drawing.resources);
  res.set('Font', fontRes);
  const ref = ed.stream(
    {
      Type: N('XObject'),
      Subtype: N('Form'),
      BBox: [0, 0, r3(drawing.width), r3(drawing.height)],
      Resources: res,
    },
    drawing.ops,
  );
  return ref.num;
}

/** Each stamp's entry read back from a page dictionary (isDict guard for the report). */
export function hasPieceInfo(dict: PdfDict): boolean {
  return isDict(dict.get('PieceInfo'));
}
