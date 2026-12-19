// Picture stamps (M3-14, §7.3, M3-Q4): Image Stamp places a PNG/JPG, or the
// first page of a PDF as a vector appearance; PDFium writes the appearance
// (B7), and the file's name goes to /Subj and /Contents. Also the pasted
// image's path (M7-08). The review status stamp that M3-14 drew into a PNG
// is a vector Triya stamp since M16-14 (gallery/catalog.ts, D-98).
import type { PluginRegistry } from '@embedpdf/core';
import {
  PdfAnnotationSubtype,
  uuidV4,
  type PdfAnnotationObject,
  type PdfStampAnnoObject,
} from '@embedpdf/models';
import type {
  AnnotationCapability,
  AnnotationTool,
  HandlerFactory,
} from '@embedpdf/plugin-annotation';
import { documentStore } from '../../app/store/documentStore';
import { requestProfile } from '../settings/profile/profileStore';
import { capability, hostStore } from '../view/host';
import { stampStore, type StampImage } from './stampStore';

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

export async function placeImageStamp(
  docId: string,
  pageIndex: number,
  pos?: Pos,
): Promise<string | null> {
  const img = stampStore.getState().image;
  if (!img) return null;
  return placeImage(docId, pageIndex, img, { subject: img.name, contents: img.name }, pos);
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
): Promise<string | null> {
  const page = pageSize(docId, pageIndex);
  if (!page) return null;
  await requestProfile();
  const id = uuidV4();
  const annot = {
    type: PdfAnnotationSubtype.STAMP,
    id,
    pageIndex,
    rect: rectAt(pos ?? { x: page.width / 2, y: page.height / 2 }, img, page),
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

/** A click on the page places the stamp (the plugin's tool plumbing, our placement). */
function clickHandler(
  place: (docId: string, page: number, pos: Pos) => Promise<string | null>,
): HandlerFactory<PdfAnnotationObject> {
  return {
    annotationType: PdfAnnotationSubtype.STAMP,
    create(context) {
      return {
        onClick: (pos) => {
          const docId = documentStore.getState().activeId;
          if (docId) void place(docId, context.pageIndex, pos);
        },
      };
    },
  };
}

const tool = (id: string, place: Parameters<typeof clickHandler>[0]): AnnotationTool =>
  ({
    id,
    name: id,
    labelKey: `annotation.${id}`,
    categories: ['annotation', 'markup'],
    // Existing stamps keep EmbedPDF's own stamp tool for selection and resizing.
    matchScore: () => 0,
    interaction: {
      exclusive: false,
      cursor: 'copy',
      isDraggable: true,
      isResizable: true,
      lockAspectRatio: true,
    },
    defaults: { type: PdfAnnotationSubtype.STAMP },
    pointerHandler: clickHandler(place),
  }) as unknown as AnnotationTool;

/** Called once the plugin registry is up (DocumentHost). */
export function installStampTools(registry: PluginRegistry): void {
  try {
    const cap = capability<AnnotationCapability>(registry, 'annotation');
    cap.addTool(tool('imageStamp', placeImageStamp));
  } catch {
    // The annotation plugin is always registered (plugins.ts).
  }
}
