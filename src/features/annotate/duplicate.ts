// Duplicate (M16-05, D-94, owner Q2): Ctrl+D and the comment menu copy the
// selection onto the same page, 10 pt right and down as displayed (the other
// way on an axis where that would leave the page), select the copies, and
// are one undo step. Each copy is made as its kind is made (rule 9: the same
// capabilities): the annotation plugin's create, the object moved by the
// plugin's own move (vertices, ink, callout lines, a curve's points and an
// area's cutouts follow), a new /NM.
//
// - Comments keep their layer (D-81, D-88) and their author, as a paste does.
// - A stamp's look is the original's (the Render worker exports it upright);
//   a measurement's appearance is drawn again from its Triya data, which
//   follows the new id; a Count takes its group's next number. A Triya stamp
//   (M16-13) is drawn again from its design and values, which follow the new id.
// - An Attach File comment carries a copy of its file.
// - Form fields (the design tools) take the next free name; a radio button's
//   copy joins its group as a new choice.
// - Links keep their target.
// - Buttons, Image and Signature fields (M16-09, M16-10) are copied by the
//   Work worker's field writer, a step of their own (the plugin can't make
//   them); a Signature field's copy is empty. Date fields too (M16-10): the
//   plugin's copy would lose the date format.
import {
  PDF_FORM_FIELD_TYPE,
  PdfAnnotationSubtype,
  uuidV4,
  type PdfAnnotationObject,
  type PdfWidgetAnnoObject,
  type Rect,
} from '@embedpdf/models';
import { docCan } from '../../app/store/capabilities';
import { recordError } from '../../app/diagnostics';
import { msg, type MessageKey } from '../../i18n';
import { BLANK_STAMP_PDF } from '../../model/measureCurve';
import { metaOf } from '../../model/measureMarkup';
import { fieldCopy, fieldCopyNames } from '../forms/fieldTools';
import { isOwnWidget } from '../forms/fields';
import { isDateField, ownFieldsOf } from '../forms/ownFacts';
import { duplicateOwnFields } from '../forms/ownFields';
import { placeLikeOriginal } from '../layers/markupLayerStore';
import { countsOf, nextCountNumber } from '../measure/countGroups';
import { withFileMeta } from '../measure/measurements';
import { stampOf } from '../measure/pageData';
import { renderEngine } from '../view/host';
import { pageSizeOf, turnsOf } from '../view/pagePoint';
import { copyFieldName, DUPLICATE_STEP, duplicateOffset } from './duplicateModel';
import { joinStep } from './historyJoin';
import { annotationCapability, annotationState } from './selection';
import { boundsOf } from './transfer/copyPaste';

const isWidget = (a: PdfAnnotationObject): a is PdfWidgetAnnoObject =>
  a.type === PdfAnnotationSubtype.WIDGET;

/** A Button, Image, Signature or Date field: copied by the field writer, not the plugin. */
const byWriter =
  (docId: string) =>
  (a: PdfAnnotationObject): a is PdfWidgetAnnoObject =>
    isWidget(a) && (isOwnWidget(a) || isDateField(docId, a.id));

/** What Duplicate copies: the selected annotations (never a pop-up or a reply on its own). */
export function duplicateTargets(docId: string): PdfAnnotationObject[] {
  const st = annotationState(docId);
  if (!st) return [];
  return st.selectedUids
    .map((uid) => st.byUid[uid]?.object)
    .filter(
      (o): o is PdfAnnotationObject =>
        !!o && o.type !== PdfAnnotationSubtype.POPUP && !o.inReplyToId,
    );
}

/** Why Duplicate can't run now (null: it can). */
export function duplicateBlocked(docId: string | null): MessageKey | null {
  const targets = docId ? duplicateTargets(docId) : [];
  if (!docId || targets.length === 0) return msg('annotate.noneSelected');
  // A field's copy is a new field: designing fields needs modify too (ADR-022 d4, rule 9).
  if (targets.some(isWidget) && !docCan(docId, 'modify')) return msg('protect.restricted');
  return null;
}

/** The create call's context: what the copy's appearance or file is made from. */
async function contextFor(docId: string, a: PdfAnnotationObject): Promise<unknown> {
  if (a.type === PdfAnnotationSubtype.FILEATTACHMENT) {
    const { name, data } = await renderEngine().rpc.call('fileAttachment', {
      docId,
      pageIndex: a.pageIndex,
      id: a.id,
    }).promise;
    return { attachFile: { name, data } };
  }
  if (a.type !== PdfAnnotationSubtype.STAMP) return undefined;
  // A measurement's appearance is ours, drawn again from its Triya data (M14-05, M14-07);
  // so is a Triya stamp's, from its design and values (M16-13).
  if (metaOf(withFileMeta(docId, a)) || stampOf(docId, a))
    return { data: BLANK_STAMP_PDF.slice().buffer, mimeType: 'application/pdf' };
  const { data } = await renderEngine().rpc.call('stampLook', {
    docId,
    pageIndex: a.pageIndex,
    id: a.id,
  }).promise;
  return { data, mimeType: 'application/pdf' };
}

/** The move per page: the copies of one page move together. */
function offsets(docId: string, targets: readonly PdfAnnotationObject[]) {
  const rects = new Map<number, Rect[]>();
  for (const a of targets) rects.set(a.pageIndex, [...(rects.get(a.pageIndex) ?? []), a.rect]);
  const out = new Map<number, { dx: number; dy: number }>();
  for (const [page, list] of rects) {
    const bounds = boundsOf(list);
    const size = pageSizeOf(docId, page);
    out.set(
      page,
      bounds && size
        ? duplicateOffset(bounds, size, turnsOf(docId, page))
        : { dx: DUPLICATE_STEP, dy: DUPLICATE_STEP },
    );
  }
  return out;
}

/** Duplicates the selection (one undo step) and selects the copies; their ids. */
export async function duplicateSelected(docId: string): Promise<string[]> {
  const cap = annotationCapability();
  const scope = cap?.forDocument(docId);
  const picked = duplicateTargets(docId);
  if (!cap || !scope || picked.length === 0 || duplicateBlocked(docId)) return [];
  let contexts: unknown[];
  try {
    contexts = await Promise.all(picked.map((a) => contextFor(docId, a)));
  } catch (err) {
    recordError('annotate.duplicate', err);
    return [];
  }
  // As they are now: one deleted while its look was read is left out.
  const st = annotationState(docId);
  const targets = picked
    .map((a, i) => ({ a: st?.byUid[a.id]?.object, ctx: contexts[i] }))
    .filter((x): x is { a: PdfAnnotationObject; ctx: unknown } => !!x.a);
  if (targets.length === 0) return [];
  const moves = offsets(
    docId,
    targets.map((x) => x.a),
  );
  const names = targets.some((x) => isWidget(x.a)) ? fieldCopyNames(docId) : null;
  // Which text fields are Date fields: read first when not read yet.
  if (targets.some((x) => isWidget(x.a) && x.a.field.type === PDF_FORM_FIELD_TYPE.TEXTFIELD))
    await ownFieldsOf(docId).catch(() => undefined);
  // Buttons, Image, Signature and Date fields: the field writer's copies, after the plugin's.
  const isOwn = byWriter(docId);
  const own = targets
    .map((x) => x.a)
    .filter(isOwn)
    .map((a) => {
      const { dx, dy } = moves.get(a.pageIndex) ?? { dx: DUPLICATE_STEP, dy: DUPLICATE_STEP };
      const name = copyFieldName(a.field.name, names?.names ?? new Set<string>());
      names?.names.add(name);
      return {
        id: a.id,
        page: a.pageIndex,
        name,
        rect: { origin: { x: a.rect.origin.x + dx, y: a.rect.origin.y + dy }, size: a.rect.size },
      };
    });
  const counts = targets.some((x) => metaOf(withFileMeta(docId, x.a))?.tool === 'count')
    ? countsOf(docId)
    : [];
  const nextIn = new Map<string, number>();
  const now = new Date();
  const copies = targets
    .filter((x) => !isOwn(x.a))
    .map(({ a: original, ctx }) => {
      const a = withFileMeta(docId, original);
      const { dx, dy } = moves.get(a.pageIndex) ?? { dx: DUPLICATE_STEP, dy: DUPLICATE_STEP };
      const rect: Rect = {
        origin: { x: a.rect.origin.x + dx, y: a.rect.origin.y + dy },
        size: a.rect.size,
      };
      // The plugin's own move: vertices, ink, callout lines and turned boxes follow the rect.
      const moved = cap.transformAnnotation(a, { type: 'move', changes: { rect } });
      let copy = {
        ...a,
        ...moved,
        id: uuidV4(),
        created: now,
        modified: now,
      } as PdfAnnotationObject;
      const meta = metaOf(copy);
      if (meta?.tool === 'count') {
        // A Count joins its group with the next number (Q11, Q14).
        const group = meta.group ?? '';
        const n = nextIn.get(group) ?? nextCountNumber(docId, group, counts);
        nextIn.set(group, n + 1);
        copy = { ...copy, measure: { ...meta, n } } as unknown as PdfAnnotationObject;
      }
      if (isWidget(original) && names)
        copy = fieldCopy(original, copy as PdfWidgetAnnoObject, names);
      // A Triya stamp's design and values go with its copy, under the new /NM (M16-13).
      const stamp = stampOf(docId, original);
      if (stamp) copy = { ...copy, stamp } as unknown as PdfAnnotationObject;
      return { copy, ctx, from: original.id };
    });
  copies.forEach(({ copy, ctx, from }, i) => {
    placeLikeOriginal(docId, copy.id, from);
    const create = (): void => {
      scope.createAnnotation(copy.pageIndex, copy, ctx as never);
    };
    if (i === 0) create();
    else joinStep(create);
  });
  const ids = copies.map((c) => c.copy.id);
  if (own.length === 0) {
    scope.setSelection(ids);
    return ids;
  }
  return [...ids, ...(await duplicateOwnFields(docId, own, ids))];
}
