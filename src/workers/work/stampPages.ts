// Place on Pages in the Work worker (M16-15, D-98, plan §15; ADR-039
// Amendment 2 decision 5, route B of spike S38): one stamp on many pages in
// one step. Built on the document's current state and handed back as whole
// objects for the Render worker's `pagesApply` (one undo step, one
// incremental Ctrl+S, rule 7; capability annotate, rule 9):
//
//  - ONE drawing form for every page whose stamp reads the same (the filled
//    design is the key: a stamp with the sheet number has one per sheet), with
//    one copy of each font subset; a picture stamp has one image or one copied
//    PDF page for all pages;
//  - per page a small WRAPPER form (`/TS Do`, its own /BBox, and the /Matrix
//    that keeps the stamp upright on a turned page). Stamps never point at the
//    very same form: a later move or resize rewrites a stamp's own appearance
//    object in place, which would change every page;
//  - per page a standard Stamp annotation (/NM, /Name, /Subj, /Contents)
//    added to /Annots. Its box is taken on the page as shown: through
//    /Rotate and the crop box (model/stamps/pagesPlace.ts).
//
// A design stamp's Triya data (its design and values, by /NM) is staged by
// the main thread once the stamps are there (features/measure/pageData.ts),
// as for stamps a JSON v3 import brings. Cancellable between pages (rule 2).
import { RpcError } from '../../engine/errors';
import { invertAffine } from '../../model/compare/material';
import {
  D,
  N,
  PdfRef,
  PdfStream,
  PdfString,
  isDict,
  type PdfDict,
  type PdfValue,
} from '../../model/pdf/objects';
import { PdfReader, type Inflate } from '../../model/pdf/reader';
import { contentsOf, designFrom, iconName, type StampDesign } from '../../model/stamps/design';
import {
  placedRect,
  uprightMatrix,
  type Box,
  type Position,
} from '../../model/stamps/pagesPlace';
import { sniffPicture } from '../../model/stamps/picture';
import { cleanValues, fill, type Values } from '../../model/stamps/values';
import { fontObjects } from '../render/commentFonts/appearance';
import type { FaceStore } from '../render/commentFonts/faces';
import { concatBytes, encodeLatin1 } from '../render/save/bytes';
import { dictCopy, type Edit } from './pageContent/edit';
import { pageBox } from './pageContent/content';
import { upright } from './pageContent/placement';
import { decodeImage, writeImage, type DecodedImage } from './pageMarks';
import type { JobSlice } from './scheduler';

/** What is stamped: a design with each page's values, or a picture. */
export type StampSource =
  | { kind: 'design'; template: StampDesign; values: Values[] }
  | { kind: 'picture'; data: ArrayBuffer; width: number; height: number; name: string };

export interface StampPagesJob {
  /** Page indexes, with the new stamp's /NM for each. */
  pages: number[];
  ids: string[];
  source: StampSource;
  position: Position;
  /** /Subj, and /T (the reviewer's name; none: left out). */
  subject: string;
  author: string;
  /** /M and /CreationDate (a PDF date). */
  now: string;
}

export interface StampedPage {
  id: string;
  page: number;
  /** The stamp's /Rect, user space. */
  rect: Box;
}

const r3 = (n: number): number => Math.round(n * 1000) / 1000;

/** A drawing every page's wrapper can draw: a form whose output is [0 0 width height]. */
interface Shared {
  form: PdfRef;
  width: number;
  height: number;
}

/** One drawing form with one copy of each font subset (spike S38 `sharedForm`). */
async function designForm(e: Edit, faces: FaceStore, filled: StampDesign): Promise<Shared> {
  const { drawStamp } = await import('../render/stamps/stampDraw');
  const drawing = await drawStamp(faces, filled);
  const fonts = new Map<string, PdfValue>();
  for (const [face, used] of drawing.usage) {
    const first = e.alloc();
    for (let i = 0; i < 4; i++) e.alloc();
    const r = fontObjects(face, used, first, drawing.sub, { italic: false });
    for (const o of r.objects) e.putSerialized(o);
    fonts.set(drawing.names.get(face) ?? 'F0', r.type0);
  }
  const res: PdfDict = new Map(drawing.resources);
  res.set('Font', fonts);
  const form = e.stream(
    D({
      Type: N('XObject'),
      Subtype: N('Form'),
      BBox: [0, 0, r3(drawing.width), r3(drawing.height)],
      Resources: res,
    }),
    drawing.ops,
  );
  return { form, width: drawing.width, height: drawing.height };
}

/** A PNG or JPG as one image drawn over the stamp's box. */
async function imageForm(
  e: Edit,
  data: ArrayBuffer,
  width: number,
  height: number,
  decode: (bytes: ArrayBuffer) => Promise<DecodedImage>,
): Promise<Shared> {
  let image: PdfRef;
  try {
    image = writeImage(e, await decode(data));
  } catch {
    throw new RpcError('stamp-picture', 'The picture could not be read');
  }
  const form = e.stream(
    D({
      Type: N('XObject'),
      Subtype: N('Form'),
      BBox: [0, 0, r3(width), r3(height)],
      Resources: D({ XObject: D({ Im: image }) }),
    }),
    `q ${String(r3(width))} 0 0 ${String(r3(height))} 0 0 cm /Im Do Q`,
  );
  return { form, width, height };
}

/**
 * The first page of a one-page PDF (a picture stamp kept as a PDF: a page
 * from a file, or an area of a page) copied as a form: its content, its
 * resources with everything they reach, its crop box as /BBox and the
 * /Matrix that draws it as displayed into [0 0 width height].
 */
async function pdfForm(
  e: Edit,
  inflate: Inflate,
  data: ArrayBuffer,
  width: number,
  height: number,
): Promise<Shared> {
  let src: PdfReader;
  try {
    src = await PdfReader.open(new Uint8Array(data), inflate);
  } catch {
    throw new RpcError('stamp-picture', 'The picture could not be read');
  }
  const page = (await src.pages())[0];
  if (!page) throw new RpcError('stamp-picture', 'The picture has no page');
  const inherited = async (key: string): Promise<PdfValue | undefined> => {
    let node: PdfDict | undefined = page.dict;
    for (let depth = 0; node && depth < 64; depth++) {
      const v = node.get(key);
      if (v !== undefined) return v;
      const parent = await src.resolve(node.get('Parent'));
      node = isDict(parent) ? parent : undefined;
    }
    return undefined;
  };
  const box = async (key: string): Promise<Box | null> => {
    const v = await src.resolve(await inherited(key));
    const n = Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number') : [];
    const [a = 0, b = 0, c = 0, d = 0] = n;
    return n.length === 4
      ? [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)]
      : null;
  };
  const crop = (await box('CropBox')) ?? (await box('MediaBox')) ?? [0, 0, 612, 792];
  const rot = await src.resolve(await inherited('Rotate'));
  const rotate = typeof rot === 'number' ? rot : 0;

  // The graph the resources reach, copied once.
  const memo = new Map<number, number>();
  const copy = async (v: PdfValue | undefined): Promise<PdfValue> => {
    if (v === undefined) return null;
    if (v instanceof PdfRef) {
      const hit = memo.get(v.num);
      if (hit !== undefined) return new PdfRef(hit);
      const num = e.alloc();
      memo.set(v.num, num);
      const o = await src.get(v);
      if (o instanceof PdfStream) e.put(num, new PdfStream((await copy(o.dict)) as PdfDict, o.raw));
      else e.put(num, await copy(o));
      return new PdfRef(num);
    }
    if (Array.isArray(v)) {
      const out: PdfValue[] = [];
      for (const x of v) out.push(await copy(x));
      return out;
    }
    if (isDict(v)) {
      const out: PdfDict = new Map();
      // A page's own back references are not part of a form.
      for (const [k, x] of v) if (k !== 'Parent' && k !== 'P') out.set(k, await copy(x));
      return out;
    }
    return v;
  };

  const contents = await src.resolve(page.dict.get('Contents'));
  const parts: Uint8Array[] = [];
  const list = Array.isArray(contents) ? contents : [page.dict.get('Contents')];
  for (const c of list) {
    const s = await src.resolve(c ?? undefined);
    if (!(s instanceof PdfStream)) continue;
    parts.push(await src.decode(s), encodeLatin1('\n'));
  }
  // Displayed (y up) ← user space: the inverse of `upright`.
  const shown = invertAffine(upright(crop, rotate));
  const sw = rotate % 180 ? crop[3] - crop[1] : crop[2] - crop[0];
  const sh = rotate % 180 ? crop[2] - crop[0] : crop[3] - crop[1];
  if (!(sw > 0) || !(sh > 0)) throw new RpcError('stamp-picture', 'The picture has no size');
  // … then scaled to the size the stamp is placed at.
  const kx = width / sw;
  const ky = height / sh;
  const matrix = [
    shown[0] * kx,
    shown[1] * ky,
    shown[2] * kx,
    shown[3] * ky,
    shown[4] * kx,
    shown[5] * ky,
  ].map((n) => Math.round(n * 1e6) / 1e6);
  const form = e.stream(
    D({
      Type: N('XObject'),
      Subtype: N('Form'),
      BBox: crop.map(r3),
      Matrix: matrix,
      Resources: await copy((await src.resolve(await inherited('Resources'))) ?? new Map()),
    }),
    concatBytes(parts),
  );
  return { form, width, height };
}

/**
 * The objects that put the stamp on every page of the job. `placed`: each
 * new stamp's id, page and box.
 */
export async function stampPages(
  e: Edit,
  faces: FaceStore,
  inflate: Inflate,
  job: StampPagesJob,
  slice: JobSlice,
  progress: (p: { done: number; total: number }) => void,
  /** A PNG or JPG decoded (the worker's own decoder; a test gives its own). */
  decode: (bytes: ArrayBuffer) => Promise<DecodedImage> = decodeImage,
): Promise<StampedPage[]> {
  const { source } = job;
  const total = job.pages.length;
  const all = await e.r.pages();
  const template = source.kind === 'design' ? designFrom(source.template) : null;
  if (source.kind === 'design' && !template)
    throw new RpcError('stamp-design', 'Not a stamp design');

  // The drawings, one per stamp that reads the same.
  const shared = new Map<string, Shared>();
  let picture: Shared | null = null;
  if (source.kind === 'picture') {
    const type = sniffPicture(new Uint8Array(source.data));
    if (!type) throw new RpcError('stamp-picture', 'Not a picture');
    picture =
      type === 'pdf'
        ? await pdfForm(e, inflate, source.data, source.width, source.height)
        : await imageForm(e, source.data, source.width, source.height, decode);
  }

  const placed: StampedPage[] = [];
  for (let i = 0; i < total; i++) {
    if (i % 10 === 0) {
      await slice.checkpoint();
      progress({ done: i, total });
    }
    const index = job.pages[i] ?? -1;
    const id = job.ids[i];
    const pg = all[index];
    if (!pg || !id) continue;
    const pageRef = new PdfRef(pg.num);
    const dict = await dictCopy(e, pageRef);
    const view = await pageBox(e, dict);

    let drawing: Shared;
    let contents: string;
    if (template && source.kind === 'design') {
      const filled = fill(template, cleanValues(template, source.values[i] ?? {}));
      const key = JSON.stringify(filled);
      let d = shared.get(key);
      if (!d) {
        d = await designForm(e, faces, filled);
        shared.set(key, d);
      }
      drawing = d;
      contents = contentsOf(filled);
    } else if (picture && source.kind === 'picture') {
      drawing = picture;
      contents = source.name;
    } else continue;

    const rect = placedRect(view, drawing.width, drawing.height, job.position);
    const wrapper = e.stream(
      D({
        Type: N('XObject'),
        Subtype: N('Form'),
        BBox: [0, 0, r3(drawing.width), r3(drawing.height)],
        Matrix: uprightMatrix(view.rotate),
        Resources: D({ XObject: D({ TS: drawing.form }) }),
      }),
      '/TS Do',
    );
    const annot: PdfDict = new Map<string, PdfValue>([
      ['Type', N('Annot')],
      ['Subtype', N('Stamp')],
      ['Rect', rect.map(r3)],
      ['AP', D({ N: wrapper })],
      ['F', 4],
      ['NM', PdfString.of(id)],
      ['P', pageRef],
      ['Name', N(iconName(job.subject))],
      ['Subj', PdfString.of(job.subject)],
      ['Contents', PdfString.of(contents)],
      ['M', PdfString.of(job.now)],
      ['CreationDate', PdfString.of(job.now)],
    ]);
    if (job.author) annot.set('T', PdfString.of(job.author));
    const ref = e.add(annot);
    const old = dict.get('Annots');
    if (old instanceof PdfRef) {
      const arr = await e.get(old);
      e.put(old.num, [...(Array.isArray(arr) ? arr : []), ref]);
    } else {
      dict.set('Annots', [...(Array.isArray(old) ? old : []), ref]);
      e.put(pg.num, dict);
    }
    placed.push({ id, page: index, rect });
  }
  progress({ done: total, total });
  return placed;
}
