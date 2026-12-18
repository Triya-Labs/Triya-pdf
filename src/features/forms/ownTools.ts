// The Button, Image, Signature and Date tools of the Form tab (M16-09,
// M16-10, D-96): annotation plugin tools of ours, after Dropdown. They draw as
// the Text Field tool does (a drag, or a click for the default size,
// previewed as a dashed box), but what they commit goes to the Work worker's
// field writer instead of the plugin, which can't make push buttons or
// signature fields, nor give a text field its date scripts (ownFields.ts).
// They also give the plugin a tool for push button and signature widgets
// read from a file, so Select Fields picks those up, moves and resizes them
// like any other field. A Date field is a text field to the plugin: the Text
// Field tool moves and resizes it.
import {
  PDF_FORM_FIELD_TYPE,
  PdfAnnotationSubtype,
  type PdfAnnotationObject,
  type PdfWidgetAnnoObject,
  type Size,
} from '@embedpdf/models';
import type { AnnotationCapability, AnnotationTool } from '@embedpdf/plugin-annotation';
import { documentStore, selectActive } from '../../app/store/documentStore';
import {
  BUTTON_SIZE,
  DATE_SIZE,
  IMAGE_SIZE,
  SIGNATURE_SIZE,
  type NewKind,
} from '../../model/formFields/own';
import { wrapFactory, type HandlerContext } from '../annotate/tools/drawTools';
import { type OwnFieldTool } from './fieldModel';
import { isImageField } from './ownFacts';
import { createOwnField } from './ownFields';

const KIND: Record<OwnFieldTool, NewKind> = {
  formButton: 'button',
  formImage: 'image',
  formSignature: 'signature',
  formDate: 'date',
};

/** A click (not a drag) makes a field of this size (points). */
export const OWN_DEFAULT_SIZE: Record<OwnFieldTool, Size> = {
  formButton: BUTTON_SIZE,
  formImage: IMAGE_SIZE,
  formSignature: SIGNATURE_SIZE,
  formDate: DATE_SIZE,
};

const widgetType = (a: PdfAnnotationObject): PDF_FORM_FIELD_TYPE | null =>
  a.type === PdfAnnotationSubtype.WIDGET ? a.field.type : null;

/** Which tool a widget belongs to: Image fields, Buttons and Signature fields (Date: Text Field's). */
const MATCH: Record<OwnFieldTool, (a: PdfAnnotationObject) => number> = {
  formButton: (a) =>
    widgetType(a) === PDF_FORM_FIELD_TYPE.PUSHBUTTON && !isImageField(a.id) ? 10 : 0,
  formImage: (a) =>
    widgetType(a) === PDF_FORM_FIELD_TYPE.PUSHBUTTON && isImageField(a.id) ? 11 : 0,
  formSignature: (a) => (widgetType(a) === PDF_FORM_FIELD_TYPE.SIGNATURE ? 10 : 0),
  formDate: () => 0,
};

// The plugin's own tool names (not shown: the ribbon's labels are i18n keys).
const LABEL: Record<OwnFieldTool, string> = {
  formButton: 'Button', // i18n-ignore: the plugin's tool name
  formImage: 'Image', // i18n-ignore: the plugin's tool name
  formSignature: 'Signature', // i18n-ignore: the plugin's tool name
  formDate: 'Date', // i18n-ignore: the plugin's tool name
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
