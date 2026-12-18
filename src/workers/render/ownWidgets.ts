// Moving and resizing Button, Image and Signature fields (M16-09, D-96,
// ADR-039 Amendment 1): EmbedPDF's `updatePageAnnotation` sets a widget's
// /Rect and then fails for push buttons and signature fields (it only writes
// text, check box, radio and choice fields), so the Render worker answers that
// call itself for these kinds, as it does for File Attachments.
//
// A move only sets /Rect. A resize draws the appearance again at the new size
// so the box is not stretched: our appearances (model/formFields/appearance.ts)
// keep the label or the picture as a form of its own (/Cap or /Pic), found in
// PDFium's export of the appearance and placed again inside the new box with
// the widget's /MK colours and border. A field made elsewhere without such a
// face keeps its appearance, fitted to the new /Rect by every reader.
import type { PdfiumNative } from '@embedpdf/engines/pdfium';
import { PDF_FORM_FIELD_TYPE, PdfAnnotationSubtype } from '@embedpdf/models';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { RpcError } from '../../engine/errors';
import {
  CAPTION_FACE,
  PICTURE_FACE,
  rgbOfHex,
  widgetContent,
  type BoxLook,
  type Face,
} from '../../model/formFields/appearance';
import { SIGNATURE_PAD } from '../../model/formFields/own';
import { D, PdfRef, PdfStream, isDict, type PdfValue } from '../../model/pdf/objects';
import { PdfReader, inflateStream } from '../../model/pdf/reader';
import { exportAppearance, setAppearanceContent } from './freeTextColors';
import { acquirePage, annotWriter, rawCall } from './pdfium';

interface WidgetArg {
  id?: unknown;
  type?: unknown;
  rect?: unknown;
  flags?: unknown;
  color?: unknown;
  strokeColor?: unknown;
  strokeWidth?: unknown;
  field?: { type?: unknown };
}

/** The border style PDFium reports for /BS /S /B (EmbedPDF's PdfAnnotationBorderStyle). */
const BEVELED = 3;
const INSET = 4;
/** How far the face search descends through nested forms (PDFium wraps a set appearance). */
const MAX_DEPTH = 6;

/** `updatePageAnnotation` of a push button or signature widget. */
export function isOwnWidgetCall(method: string, args: readonly unknown[]): boolean {
  if (method !== 'updatePageAnnotation') return false;
  const a = args[2] as WidgetArg | undefined;
  if (a?.type !== PdfAnnotationSubtype.WIDGET) return false;
  const t = a.field?.type;
  return t === PDF_FORM_FIELD_TYPE.PUSHBUTTON || t === PDF_FORM_FIELD_TYPE.SIGNATURE;
}

const colorOf = (v: unknown): BoxLook['fill'] =>
  typeof v === 'string' && v !== 'transparent' ? rgbOfHex(v) : null;

/** The label or picture form inside an exported appearance, with its object number. */
async function findFace(bytes: Uint8Array): Promise<{ face: Face; num: number } | null> {
  const r = await PdfReader.open(bytes, inflateStream);
  const root = await r.resolve(r.trailer.get('Root'));
  const pages = isDict(root) ? await r.resolve(root.get('Pages')) : undefined;
  const kids = isDict(pages) ? await r.resolve(pages.get('Kids')) : undefined;
  const page = Array.isArray(kids) ? await r.resolve(kids[0]) : undefined;
  const queue: { v: PdfValue | undefined; depth: number }[] = [
    { v: isDict(page) ? page.get('Resources') : undefined, depth: 0 },
  ];
  const seen = new Set<number>();
  while (queue.length > 0) {
    const { v, depth } = queue.shift() ?? { v: undefined, depth: 0 };
    if (depth > MAX_DEPTH) continue;
    const res = await r.resolve(v);
    const xobjects = isDict(res) ? await r.resolve(res.get('XObject')) : undefined;
    if (!isDict(xobjects)) continue;
    for (const [name, kind] of [
      [CAPTION_FACE, 'caption'],
      [PICTURE_FACE, 'picture'],
    ] as const) {
      const ref = xobjects.get(name);
      if (!(ref instanceof PdfRef)) continue;
      const form = await r.get(ref);
      const bbox = form instanceof PdfStream ? await r.resolve(form.dict.get('BBox')) : undefined;
      if (
        Array.isArray(bbox) &&
        bbox.length === 4 &&
        bbox.every((x): x is number => typeof x === 'number')
      )
        return {
          face: { name, kind, bbox: [bbox[0] ?? 0, bbox[1] ?? 0, bbox[2] ?? 0, bbox[3] ?? 0] },
          num: ref.num,
        };
    }
    for (const x of xobjects.values()) {
      if (!(x instanceof PdfRef) || seen.has(x.num)) continue;
      seen.add(x.num);
      const form = await r.get(x);
      if (form instanceof PdfStream)
        queue.push({ v: form.dict.get('Resources'), depth: depth + 1 });
    }
  }
  return null;
}

/** The appearance of `annot` drawn again for `w` × `h`; false when it can't be. */
async function redraw(
  mod: WrappedPdfiumModule,
  native: PdfiumNative,
  annot: number,
  object: WidgetArg,
  w: number,
  h: number,
): Promise<boolean> {
  const exported = exportAppearance(mod, annot);
  if (!exported) return false;
  const found = await findFace(exported.bytes).catch(() => null);
  if (!found) return false;
  const style = (
    native as unknown as { getBorderStyle(a: number): { style: number } }
  ).getBorderStyle(annot).style;
  const border = colorOf(object.strokeColor);
  const look: BoxLook = {
    fill: colorOf(object.color),
    border,
    width: typeof object.strokeWidth === 'number' ? object.strokeWidth : border ? 1 : 0,
    style: style === BEVELED || style === INSET ? 'raised' : 'flat',
  };
  return setAppearanceContent(
    mod,
    annot,
    {
      bytes: exported.bytes,
      ex: {
        ...exported.ex,
        bbox: [0, 0, w, h],
        matrix: [1, 0, 0, 1, 0, 0],
        resources: D({ XObject: D({ [found.face.name]: new PdfRef(found.num) }) }),
      },
    },
    widgetContent(
      w,
      h,
      look,
      // A visual signature keeps its room inside the border (M16-10).
      object.field?.type === PDF_FORM_FIELD_TYPE.SIGNATURE
        ? { ...found.face, pad: SIGNATURE_PAD }
        : found.face,
    ),
  );
}

/**
 * `updatePageAnnotation` for a push button or signature widget: its /Rect,
 * its flags (Printable, Locked), and its appearance drawn again when its size
 * changed. Field keys are never touched here (the field's /T is its name).
 */
export async function updateOwnWidget(
  mod: WrappedPdfiumModule,
  native: PdfiumNative,
  args: readonly unknown[],
): Promise<true> {
  const doc = args[0] as { id: string };
  const page = args[1] as { index: number };
  const object = args[2] as WidgetArg;
  if (typeof object.id !== 'string') throw new RpcError('annotation-missing', 'No such field');
  const w = annotWriter(native);
  const ref = acquirePage(native, doc.id, page.index);
  try {
    const a = w.byName(ref.pagePtr, object.id);
    if (!a) throw new RpcError('annotation-missing', 'No such field');
    try {
      const before = w.readRect(a);
      if (!w.setRect(doc, page, a, object.rect))
        throw new RpcError('annotation-update', 'The field could not be moved');
      const after = w.readRect(a);
      if (Array.isArray(object.flags)) {
        const set = (
          native as unknown as { setAnnotationFlags(p: number, f: unknown): boolean }
        ).setAnnotationFlags.bind(native);
        set(a, object.flags);
      }
      const width = after.right - after.left;
      const height = after.top - after.bottom;
      const resized =
        Math.abs(width - (before.right - before.left)) > 0.01 ||
        Math.abs(height - (before.top - before.bottom)) > 0.01;
      if (resized && width > 0 && height > 0)
        await redraw(mod, native, a, object, Math.abs(width), Math.abs(height));
    } finally {
      rawCall(mod, 'FPDFPage_CloseAnnot', a);
    }
  } finally {
    ref.release();
  }
  return true;
}
