// The Button and Image tools of the Form tab (M16-09, D-96): annotation
// plugin tools of ours, after Dropdown. They draw as the Text Field tool does
// (a drag, or a click for the default size, previewed as a dashed box), but
// what they commit goes to the Work worker's field writer instead of the
// plugin, which can't make push buttons (ownFields.ts). They also give the
// plugin a tool for push button and signature widgets read from a file, so
// Select Fields picks those up, moves and resizes them like any other field.
import {
  PDF_FORM_FIELD_TYPE,
  PdfAnnotationSubtype,
  type PdfAnnotationObject,
  type PdfWidgetAnnoObject,
  type Size,
} from '@embedpdf/models';
import type { AnnotationCapability, AnnotationTool } from '@embedpdf/plugin-annotation';
import { documentStore, selectActive } from '../../app/store/documentStore';
import { BUTTON_SIZE, IMAGE_SIZE } from '../../model/formFields/own';
import { wrapFactory, type HandlerContext } from '../annotate/tools/drawTools';
import { type OwnFieldTool } from './fieldModel';
import { isImageField } from './ownFacts';
import { createOwnField } from './ownFields';

const KIND: Record<OwnFieldTool, 'button' | 'image'> = {
  formButton: 'button',
  formImage: 'image',
};

/** A click (not a drag) makes a field of this size (points). */
export const OWN_DEFAULT_SIZE: Record<OwnFieldTool, Size> = {
  formButton: BUTTON_SIZE,
  formImage: IMAGE_SIZE,
};

const widgetType = (a: PdfAnnotationObject): PDF_FORM_FIELD_TYPE | null =>
  a.type === PdfAnnotationSubtype.WIDGET ? a.field.type : null;

/** Which tool a widget belongs to: Image fields, Buttons, and signature fields for now. */
const MATCH: Record<OwnFieldTool, (a: PdfAnnotationObject) => number> = {
  formButton: (a) => {
    const type = widgetType(a);
    if (type === PDF_FORM_FIELD_TYPE.PUSHBUTTON) return isImageField(a.id) ? 0 : 10;
    // Signature fields (M16-10 gives them a tool of their own): moved and resized here.
    return type === PDF_FORM_FIELD_TYPE.SIGNATURE ? 5 : 0;
  },
  formImage: (a) =>
    widgetType(a) === PDF_FORM_FIELD_TYPE.PUSHBUTTON && isImageField(a.id) ? 11 : 0,
};

const LABEL: Record<OwnFieldTool, string> = {
  formButton: 'Button',
  formImage: 'Image',
};

/**
 * Adds the two tools, built on the plugin's own Text Field tool (`textBase`,
 * before forms/fieldTools.ts rewraps it).
 */
export function installOwnFieldTools(cap: AnnotationCapability, textBase: AnnotationTool): void {
  const handler = textBase.pointerHandler;
  if (!handler) return;
  for (const id of Object.keys(KIND) as OwnFieldTool[]) {
    const adapt = (context: HandlerContext): HandlerContext => ({
      ...context,
      onCommit: (anno) => {
        const docId = selectActive(documentStore.getState())?.meta.id;
        if (docId) void createOwnField(docId, KIND[id], anno.pageIndex, anno.rect);
      },
    });
    cap.addTool({
      ...textBase,
      id,
      name: LABEL[id],
      labelKey: `form.${KIND[id]}`,
      categories: ['annotation', 'form'],
      matchScore: MATCH[id],
      defaults: {
        ...textBase.defaults,
        field: {
          ...(textBase.defaults as Partial<PdfWidgetAnnoObject>).field,
          type: PDF_FORM_FIELD_TYPE.PUSHBUTTON,
        },
      } as AnnotationTool['defaults'],
      clickBehavior: { enabled: true, defaultSize: OWN_DEFAULT_SIZE[id] },
      pointerHandler: wrapFactory(id, handler, adapt),
    });
  }
}

/** Keyboard creation (rule 12): Enter puts a field of the default size in the middle of the page. */
export function placeOwnAtCentre(
  docId: string,
  pageIndex: number,
  tool: OwnFieldTool,
  page: Size,
): void {
  const size = OWN_DEFAULT_SIZE[tool];
  void createOwnField(docId, KIND[tool], pageIndex, {
    origin: {
      x: Math.max(0, (page.width - size.width) / 2),
      y: Math.max(0, (page.height - size.height) / 2),
    },
    size,
  });
}
