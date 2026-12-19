// Picture stamps (M3-14, §7.3, M3-Q4): a PNG/JPG, or a PDF page as a vector
// appearance, placed as a standard Stamp; PDFium writes the appearance (B7),
// and its name goes to /Subj and /Contents. Used by picture stamps kept in
// My stamps (M16-15: From File, From Clipboard, From Page Area) and by the
// pasted image (M7-08). The Image Stamp tool of M3-14 became From File.
import { PdfAnnotationSubtype, uuidV4, type PdfStampAnnoObject } from '@embedpdf/models';
import type { AnnotationCapability } from '@embedpdf/plugin-annotation';
import { requestProfile } from '../settings/profile/profileStore';
import { capability, hostStore } from '../view/host';
import type { StampImage } from './stampStore';

interface Pos {
  x: number;
  y: number;
}

function scope(docId: string) {
  const registry = hostStore.getState().registry;
  return registry
    ? capability<AnnotationCapability>(registry, 'annotation').forDocument(docId)
    : null;
}

function pageSize(docId: string, pageIndex: number): { width: number; height: number } | null {
  const registry = hostStore.getState().registry;
  const page = registry?.getStore().getState().core.documents[docId]?.document?.pages[pageIndex];
  return page ? page.size : null;
}

/** A rect of `size` centred on `pos`, kept on the page. */
function rectAt(
  pos: Pos,
  size: { width: number; height: number },
  page: { width: number; height: number },
) {
  const x = Math.min(Math.max(0, pos.x - size.width / 2), Math.max(0, page.width - size.width));
  const y = Math.min(Math.max(0, pos.y - size.height / 2), Math.max(0, page.height - size.height));
  return { origin: { x, y }, size: { width: size.width, height: size.height } };
}

/**
 * An Image Stamp of `img` (its placed size in points) centred on `pos` (the
 * page's middle without one), kept on the page: one undo step. Also the
 * pasted image's path (M7-08, D-45).
 */
export async function placeImage(
  docId: string,
  pageIndex: number,
  img: Pick<StampImage, 'data' | 'mimeType' | 'width' | 'height'>,
  text: { subject: string; contents?: string },
  pos?: Pos,
  /** Its box as given (a picture stamp dragged to a size, M16-15), instead of `pos`. */
  box?: PdfStampAnnoObject['rect'],
): Promise<string | null> {
  const page = pageSize(docId, pageIndex);
  if (!page) return null;
  await requestProfile();
  const id = uuidV4();
  const annot = {
    type: PdfAnnotationSubtype.STAMP,
    id,
    pageIndex,
    rect: box ?? rectAt(pos ?? { x: page.width / 2, y: page.height / 2 }, img, page),
    subject: text.subject,
    ...(text.contents === undefined ? {} : { contents: text.contents }),
    flags: ['print'],
    created: new Date(),
  } as PdfStampAnnoObject;
  // The data is copied: the same image can be placed again.
  scope(docId)?.createAnnotation(pageIndex, annot, {
    data: img.data.slice(0),
    mimeType: img.mimeType,
  });
  return id;
}
