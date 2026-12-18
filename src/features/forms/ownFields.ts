// Button, Image, Signature and Date fields on the main thread (M16-09,
// M16-10, D-96, ADR-039 Amendment 1): making, changing, filling and deleting
// them through the Work worker's field writer (one undo step each, keeping
// the view), and what a click on one does outside the field design tools.
//
// A click on an empty Signature field opens Sign Document for that field: the
// chosen signature is fitted into the field's own appearance (route b) and
// Clear Signature takes it away. A field signed with a certificate is shown,
// never changed. A Date field's format is set here; it is filled as any text
// field is (the Form layer's date control).
//
// A click never reaches PDFium (spike S37 finding 4: it would run a Reset
// Form without asking). Triya reads the action and runs its own: Reset asks
// first, as Reset Form does; Go to a page jumps and is recorded for Previous
// View; a web link asks first, as links do; Print opens the Print dialog.
// Anything else, a script included, does nothing (rule 4). A read-only button
// does nothing either.
import type { Rect } from '@embedpdf/models';
import { uuidV4 } from '@embedpdf/models';
import { recordError } from '../../app/diagnostics';
import { runCommand } from '../../app/commands/dispatch';
import { docCan } from '../../app/store/capabilities';
import { documentStore } from '../../app/store/documentStore';
import { msg, t, type MessageKey } from '../../i18n';
import type { DateFormatId } from '../../model/formFields/markers';
import {
  BUTTON_CAPTION,
  BUTTON_LOOK,
  IMAGE_LOOK,
  SIGNATURE_LOOK,
  type NewKind,
  type OwnFieldFacts,
  type OwnFieldOp,
  type OwnFieldProps,
  type UserRect,
  type VisualMark,
} from '../../model/formFields/own';
import { pickImageFiles } from '../../storage/fileAccess';
import { openSignDialog } from '../sign/signStore';
import { annotationCapability } from '../annotate/selection';
import { boxFromPoints } from '../measure/viewports';
import { runTransfer, showPagesError } from '../pages/pageOps';
import { showStatusToast } from '../snapshot/snapshot';
import { goToPage } from '../view/controller';
import { workClient } from '../view/host';
import { linkStore } from '../view/links';
import { recordJump } from '../view/viewHistory';
import { namePrefix, nextName } from './fieldModel';
import { documentWidgets } from './fieldTools';
import { askReset, fieldsChanged } from './formStore';
import { dropOwnFields, ownFactsNow, releaseField, releaseHeld } from './ownFacts';

/** The largest picture file taken (the Work worker refuses larger ones too). */
export const MAX_PICTURE_FILE = 25 * 1024 * 1024;

/** How long a new or changed field may take to come back into the viewer. */
const PRESENT_WAIT_MS = 10_000;

/** Errors of the field writer that Field Properties shows by its rows. */
export type OwnEditError = 'name-taken' | 'name-invalid' | 'failed';

const DESIGN_DENIED = msg('forms.props.denied');

/** Resolves once the viewer holds annotation `id` again (after the step reloads them). */
function whenPresent(docId: string, id: string): Promise<boolean> {
  const cap = annotationCapability();
  const scope = cap?.forDocument(docId);
  const there = (): boolean => {
    try {
      return !!scope?.getAnnotationById(id);
    } catch {
      return false;
    }
  };
  if (!cap || !scope) return Promise.resolve(false);
  if (there()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (ok: boolean): void => {
      clearTimeout(timer);
      off();
      resolve(ok);
    };
    const timer = setTimeout(() => {
      done(there());
    }, PRESENT_WAIT_MS);
    const off = cap.onAnnotationEvent((e) => {
      if (e.type === 'loaded' && e.documentId === docId && there()) done(true);
    });
  });
}

/** Selects a field once it is back (Field Properties shows it). */
async function reselect(docId: string, page: number, id: string): Promise<void> {
  if (await whenPresent(docId, id))
    annotationCapability()?.forDocument(docId).selectAnnotation(page, id);
}

/** Each document's changes in a row: one starts once the one before is applied. */
const queues = new Map<string, Promise<unknown>>();

/**
 * One change of the field writer as one undo step (the view stays where it
 * is). Resolves true when applied; throws the writer's error codes. Changes
 * made quickly one after another (a label, then On click) wait for each other,
 * so each is written on top of the last.
 */
function edit(docId: string, op: OwnFieldOp, label: MessageKey, page: number): Promise<boolean> {
  const run = (queues.get(docId) ?? Promise.resolve()).then(() => editNow(docId, op, label, page));
  const settled = run.catch(() => undefined);
  queues.set(docId, settled);
  void settled.then(() => {
    if (queues.get(docId) === settled) queues.delete(docId);
  });
  return run;
}

async function editNow(
  docId: string,
  op: OwnFieldOp,
  label: MessageKey,
  page: number,
): Promise<boolean> {
  const filling =
    op.op === 'picture' ||
    op.op === 'clearPicture' ||
    op.op === 'sign' ||
    op.op === 'clearSignature';
  // Designing needs modify + annotate, filling a picture fill-forms (rule 9).
  if (!filling && !docCan(docId, 'annotate')) {
    showPagesError(DESIGN_DENIED);
    return false;
  }
  const ok = await runTransfer(
    docId,
    label,
    async () => {
      const r = await workClient().run('ownFieldEdit', { docId, op }).promise;
      return { objects: r.objects, firstNew: r.firstNew };
    },
    filling
      ? { capability: 'fillForms', restricted: msg('forms.fillDenied'), tag: 'formFields' }
      : { capability: 'modify', restricted: DESIGN_DENIED, tag: 'formFields' },
  );
  if (ok) {
    dropOwnFields(docId);
    fieldsChanged(docId, page);
  }
  return ok;
}

/** Field names in use: every widget the viewer has, and the fields read from the file. */
function takenNames(docId: string): Set<string> {
  const names = new Set(documentWidgets(docId).map((w) => w.field.name));
  for (const f of ownFactsNow(docId) ?? []) names.add(f.name);
  return names;
}

const PREFIX: Record<NewKind, MessageKey> = {
  button: msg('forms.design.prefix.button'),
  image: msg('forms.design.prefix.image'),
  signature: msg('forms.design.prefix.signature'),
  date: msg('forms.design.prefix.date'),
};

const ADDING: Record<NewKind, MessageKey> = {
  button: msg('forms.button.adding'),
  image: msg('forms.image.adding'),
  signature: msg('forms.signature.adding'),
  date: msg('forms.date.adding'),
};

/** The first props of a new field of each kind. */
function newProps(kind: NewKind): OwnFieldProps {
  switch (kind) {
    case 'button':
      return { label: t('forms.button.defaultLabel'), look: BUTTON_LOOK, caption: BUTTON_CAPTION };
    case 'image':
      return { look: IMAGE_LOOK };
    case 'signature':
      return { look: SIGNATURE_LOOK };
    case 'date':
      return {};
  }
}

/** The format a new Date field gets: the last one chosen in Field Properties this session. */
let lastDateFormat: DateFormatId = 'iso';

/**
 * A new Button, Image, Signature or Date field at `rect` (EmbedPDF points on
 * the page), named "Button1", "Signature2" …, then selected. Resolves its id
 * (null: not made).
 */
export async function createOwnField(
  docId: string,
  kind: NewKind,
  page: number,
  rect: Rect,
): Promise<string | null> {
  // Field Properties shows the new field next, not one still held from a change.
  releaseHeld();
  const box = boxFromPoints(docId, page, rect.origin, {
    x: rect.origin.x + rect.size.width,
    y: rect.origin.y + rect.size.height,
  });
  const userRect: UserRect = [box[0], box[1], box[2], box[3]];
  const prefix = namePrefix(t(PREFIX[kind]));
  const taken = takenNames(docId);
  const props = newProps(kind);
  // A name taken in the file but not yet in the viewer: the next number.
  for (let attempt = 0; attempt < 3; attempt++) {
    const name = nextName(prefix, taken);
    const nm = uuidV4();
    try {
      const ok = await edit(
        docId,
        {
          op: 'create',
          kind,
          page,
          rect: userRect,
          nm,
          name,
          props,
          ...(kind === 'date' ? { format: lastDateFormat } : {}),
        },
        ADDING[kind],
        page,
      );
      if (!ok) return null;
      void reselect(docId, page, nm);
      return nm;
    } catch (err) {
      if ((err as { code?: string }).code === 'field-name-taken') {
        taken.add(name);
        continue;
      }
      recordError('forms.ownCreate', err);
      showPagesError(msg('forms.ownFailed'));
      return null;
    }
  }
  return null;
}

/**
 * Duplicate (M16-05, D-94) of Buttons and Image fields: copies at the given
 * boxes (view space, as the originals' moved boxes), one undo step, then
 * selected with `also` (the other copies Duplicate made). Resolves the copies' ids.
 */
export async function duplicateOwnFields(
  docId: string,
  items: readonly { id: string; page: number; name: string; rect: Rect }[],
  also: readonly string[] = [],
): Promise<string[]> {
  const first = items[0];
  if (!first) return [];
  releaseHeld();
  const copies = items.map((i) => {
    const box = boxFromPoints(docId, i.page, i.rect.origin, {
      x: i.rect.origin.x + i.rect.size.width,
      y: i.rect.origin.y + i.rect.size.height,
    });
    const rect: UserRect = [box[0], box[1], box[2], box[3]];
    return { id: i.id, page: i.page, nm: uuidV4(), name: i.name, rect };
  });
  try {
    const ok = await edit(
      docId,
      { op: 'duplicate', items: copies },
      msg('forms.duplicating'),
      first.page,
    );
    if (!ok) return [];
  } catch (err) {
    recordError('forms.ownDuplicate', err);
    showPagesError(msg('forms.ownFailed'));
    return [];
  }
  const ids = copies.map((c) => c.nm);
  if (await whenPresent(docId, ids[0] ?? ''))
    annotationCapability()
      ?.forDocument(docId)
      .setSelection([...ids, ...also]);
  return ids;
}

/** Field Properties' change of a Button or Image field; the field stays selected. */
export async function updateOwnField(
  docId: string,
  f: OwnFieldFacts,
  props: OwnFieldProps,
): Promise<OwnEditError | null> {
  try {
    const ok = await edit(
      docId,
      { op: 'update', id: f.id, page: f.page, props },
      msg('forms.props.changing'),
      f.page,
    );
    if (ok) await reselect(docId, f.page, f.id);
    return ok ? null : 'failed';
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === 'field-name-taken') return 'name-taken';
    if (code === 'field-name') return 'name-invalid';
    recordError('forms.ownUpdate', err);
    showPagesError(msg('forms.ownFailed'));
    return 'failed';
  } finally {
    releaseField(f.id);
  }
}

/** Deletes Button, Image and Signature widgets as one undo step. */
export async function deleteOwnFields(
  docId: string,
  items: readonly { id: string; page: number }[],
): Promise<boolean> {
  const first = items[0];
  if (!first) return false;
  releaseHeld();
  try {
    return await edit(
      docId,
      { op: 'delete', items: items.map((i) => ({ id: i.id, page: i.page })) },
      msg('forms.deleting'),
      first.page,
    );
  } catch (err) {
    recordError('forms.ownDelete', err);
    showPagesError(msg('forms.ownFailed'));
    return false;
  }
}

/** Why an Image field can't take a picture now (null: it can). */
export function pictureBlocked(docId: string, f: OwnFieldFacts): MessageKey | null {
  if (!docCan(docId, 'fillForms')) return msg('forms.fillDenied');
  if (f.readOnly) return msg('forms.readOnly');
  return null;
}

/** Picks a PNG or JPG for an Image field; fitted in the box with its proportions kept. */
export async function choosePicture(docId: string, f: OwnFieldFacts): Promise<boolean> {
  const blocked = pictureBlocked(docId, f);
  if (blocked) {
    showStatusToast(docId, t(blocked), false);
    return false;
  }
  let file: File | undefined;
  try {
    [file] = await pickImageFiles(window, false);
  } catch (err) {
    recordError('forms.pickPicture', err);
    return false;
  }
  if (!file) return false;
  if (file.size > MAX_PICTURE_FILE) {
    showStatusToast(docId, t('forms.image.tooLarge'), false);
    return false;
  }
  const image = await file.arrayBuffer();
  try {
    return await edit(
      docId,
      { op: 'picture', id: f.id, page: f.page, image },
      msg('forms.image.placing'),
      f.page,
    );
  } catch (err) {
    const code = (err as { code?: string }).code;
    showStatusToast(
      docId,
      code === 'picture-unsupported'
        ? t('forms.image.unsupported')
        : code === 'picture-too-large'
          ? t('forms.image.tooLarge')
          : t('forms.ownFailed'),
      false,
    );
    if (code !== 'picture-unsupported' && code !== 'picture-too-large')
      recordError('forms.picture', err);
    return false;
  }
}

/** Clear Image (the field's menu). */
export async function clearPicture(docId: string, f: OwnFieldFacts): Promise<boolean> {
  if (pictureBlocked(docId, f) || !f.hasPicture) return false;
  try {
    return await edit(
      docId,
      { op: 'clearPicture', id: f.id, page: f.page },
      msg('forms.image.clearing'),
      f.page,
    );
  } catch (err) {
    recordError('forms.clearPicture', err);
    showPagesError(msg('forms.ownFailed'));
    return false;
  }
}

// ------------------------------------------------------------------ signatures (M16-10)

/** Why a signature field can't be signed or cleared now (null: it can). */
export function signatureBlocked(docId: string, f: OwnFieldFacts): MessageKey | null {
  if (f.signed) return msg('forms.signature.certified');
  if (!docCan(docId, 'fillForms')) return msg('forms.fillDenied');
  if (f.readOnly) return msg('forms.readOnly');
  return null;
}

/** A click on an empty or visually signed field: Sign Document for that field. */
export function openSignField(docId: string, f: OwnFieldFacts): void {
  const blocked = signatureBlocked(docId, f);
  if (blocked) {
    showStatusToast(docId, t(blocked), false);
    return;
  }
  openSignDialog(docId, { id: f.id, page: f.page, name: f.name });
}

/**
 * Sign Document's choice fitted into the field (route b), one undo step.
 * Resolves null when signed, else why not (Sign Document shows it).
 */
export async function signField(
  docId: string,
  f: { id: string; page: number },
  mark: VisualMark,
): Promise<MessageKey | null> {
  try {
    const ok = await edit(
      docId,
      { op: 'sign', id: f.id, page: f.page, mark },
      msg('forms.signature.signing'),
      f.page,
    );
    return ok ? null : msg('forms.ownFailed');
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === 'field-signed') return msg('forms.signature.certified');
    if (code === 'picture-unsupported') return msg('forms.image.unsupported');
    recordError('forms.sign', err);
    return msg('forms.ownFailed');
  }
}

/** Clear Signature (the field's menu): the empty box comes back. */
export async function clearSignature(docId: string, f: OwnFieldFacts): Promise<boolean> {
  if (signatureBlocked(docId, f) || !f.hasPicture) return false;
  try {
    return await edit(
      docId,
      { op: 'clearSignature', id: f.id, page: f.page },
      msg('forms.signature.clearing'),
      f.page,
    );
  } catch (err) {
    recordError('forms.clearSignature', err);
    showPagesError(msg('forms.ownFailed'));
    return false;
  }
}

// ------------------------------------------------------------------ dates (M16-10)

/**
 * A text field's date format from Field Properties (null: a plain text field
 * again), one undo step. New Date fields take the last format chosen.
 */
export async function setDateFormat(
  docId: string,
  f: { id: string; page: number },
  format: DateFormatId | null,
): Promise<boolean> {
  if (format) lastDateFormat = format;
  try {
    const ok = await edit(
      docId,
      { op: 'dateFormat', id: f.id, page: f.page, format },
      msg('forms.props.changing'),
      f.page,
    );
    if (ok) await reselect(docId, f.page, f.id);
    return ok;
  } catch (err) {
    recordError('forms.dateFormat', err);
    showPagesError(msg('forms.ownFailed'));
    return false;
  }
}

/** The Image or Signature field whose menu is open (the document menu's field menu). */
let menuField: { docId: string; id: string } | null = null;

export function setMenuField(docId: string, id: string | null): void {
  menuField = id ? { docId, id } : null;
}

/** The Image or Signature field the field menu acts on, as last read. */
export function menuFieldFacts(docId: string): OwnFieldFacts | undefined {
  if (menuField?.docId !== docId) return undefined;
  const id = menuField.id;
  return ownFactsNow(docId)?.find((f) => f.id === id);
}

/** Why a button's click does nothing now (null: it runs). */
export function buttonBlocked(docId: string, f: OwnFieldFacts): MessageKey | null {
  if (f.readOnly) return msg('forms.readOnly');
  const a = f.action;
  if ((a.kind === 'reset' || a.kind === 'reset-some') && !docCan(docId, 'fillForms'))
    return msg('forms.fillDenied');
  return null;
}

/** A click on a button outside the field design tools: its action, as Triya runs it. */
export function runButton(docId: string, f: OwnFieldFacts): void {
  if (buttonBlocked(docId, f)) return;
  const a = f.action;
  switch (a.kind) {
    case 'reset':
      askReset(docId);
      return;
    case 'reset-some':
      askReset(docId, { fields: a.fields, exclude: a.exclude });
      return;
    case 'goto': {
      const count = documentStore.getState().docs[docId]?.meta.pageCount ?? 0;
      if (a.page < 0 || a.page >= count) return;
      recordJump();
      goToPage(a.page);
      return;
    }
    case 'uri':
      // Asks first, as a link does; the browser opens it (rule 4: never fetched here).
      linkStore.setState({ pendingUrl: a.uri });
      return;
    case 'print':
      void runCommand('file.print');
      return;
    default:
      // None, or an action Triya keeps but never runs (a script, Submit …).
      return;
  }
}
