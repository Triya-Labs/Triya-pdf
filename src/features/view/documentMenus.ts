// The document's context menus (M6-02, ADR-021 D-38 a): their items, which
// menu a right click opens, and the keyboard's way in. The component is
// DocumentMenu.tsx.
import { PdfAnnotationState, type PdfAnnotationObject } from '@embedpdf/models';
import { commandLabelKey } from '../../app/commandLabels';
import { runCommand, type PagePoint } from '../../app/commands/dispatch';
import { ARRANGE_COMMANDS, arrangeTargets } from '../annotate/arrange';
import { fitTargets } from '../annotate/fitText';
import type { ContextMenuEntry, MenuChoice } from '../../ui/components';
import { objectsOf } from '../annotate/comments/commentsStore';
import { selectedAttachment } from '../attachments/attachFile';
import { selectedNote } from '../annotate/notes/openNote';
import { STATUS_KEYS } from '../annotate/comments/statusLabels';
import { setStatus } from '../annotate/comments/threadActions';
import { annotationState } from '../annotate/selection';
import { rootsOf } from '../annotate/transfer/copyPaste';
import { selectionAnchor } from '../select/selectedText';
import { pagesTarget } from '../stamps/sources/placeOnPages';
import { textSelectionOf } from '../select/textSelection';
import { clientPointOf, pageInView, viewOf, type Point } from './pagePoint';

/** The statuses the menu sets (as the Comments pane's thread does). */
const STATUSES = [
  PdfAnnotationState.None,
  PdfAnnotationState.Accepted,
  PdfAnnotationState.Rejected,
  PdfAnnotationState.Cancelled,
  PdfAnnotationState.Completed,
] as const;

const sep = (key: string): ContextMenuEntry => ({ kind: 'separator', key });
const cmd = (id: string): ContextMenuEntry => ({ kind: 'command', id });
/** A pointer tool: one of the page menu's radio group (M11-06). */
const tool = (id: string): ContextMenuEntry => ({ kind: 'command', id, radio: 'tool' });

/** Items another feature adds to a document's comment menu (M12-15: a comparison's). */
const commentExtras = new Set<(docId: string) => ContextMenuEntry[]>();

/** Adds items after the thread's (reply, status); returns the removal. */
export function addCommentMenuItems(fn: (docId: string) => ContextMenuEntry[]): () => void {
  commentExtras.add(fn);
  return () => {
    commentExtras.delete(fn);
  };
}

/** A comment on the page (and its card). */
export function commentMenu(docId: string): ContextMenuEntry[] {
  return [
    // A file attachment's own item first (M6-10, D-38 d), as other viewers put it.
    ...(selectedAttachment(docId) ? [cmd('comment.saveAttachment'), sep('attachment')] : []),
    // A sticky note's own item first too (M7-06, D-44).
    ...(selectedNote(docId) ? [cmd('comment.openPopup'), sep('popup')] : []),
    cmd('edit.cut'),
    cmd('edit.copy'),
    // Duplicate (M16-05, D-94, Q2): below Copy, Ctrl+D.
    cmd('edit.duplicate'),
    cmd('edit.paste'),
    cmd('comment.pasteToOriginal'),
    cmd('comment.delete'),
    sep('thread'),
    cmd('comment.reply'),
    { kind: 'submenu', id: 'comment.setStatus', choices: statusChoices(docId) },
    cmd('comment.toggleMarked'),
    ...[...commentExtras].flatMap((fn) => fn(docId)),
    sep('flags'),
    cmd('comment.toggleLocked'),
    cmd('comment.togglePrintable'),
    // Arrange (Q26) for comments and measurements; Fit Box (Q3) for text boxes (M16-05, D-94).
    sep('arrange'),
    ...(arrangeTargets(docId).length > 0
      ? [{ kind: 'submenu', id: 'comment.arrange', choices: arrangeChoices() } as const]
      : []),
    ...(fitTargets(docId).length > 0 ? [cmd('comment.fitToText')] : []),
    // Place on Pages (M16-15, D-98, Q21): one selected Triya stamp on many pages.
    ...(pagesTarget(docId) ? [cmd('comment.placeOnPages')] : []),
    sep('style'),
    cmd('comment.copyStyle'),
    cmd('comment.applyStyle'),
    cmd('comment.makeDefault'),
    // Flatten (M6-09, D-38 c): the selected comments into the page content.
    sep('flatten'),
    cmd('comment.flattenSelected'),
    sep('properties'),
    cmd('edit.properties'),
  ];
}

/** Arrange's four orders, each with its command's icon and label (M16-05). */
function arrangeChoices(): MenuChoice[] {
  return ARRANGE_COMMANDS.map(([id]) => ({
    key: id,
    label: commandLabelKey(id),
    icon: id,
    onSelect: () => {
      void runCommand(id);
    },
  }));
}

/** A picture of the page content under the pointer (M11-08·O6): its items above the page menu's. */
export const IMAGE_ITEMS: readonly ContextMenuEntry[] = [
  cmd('edit.copyImage'),
  cmd('edit.saveImage'),
  sep('image'),
];

/** The page background. */
export const PAGE_MENU: readonly ContextMenuEntry[] = [
  cmd('edit.paste'),
  // Cross-document paste (M4-21): out of the ribbon since M6-08 (B7a).
  cmd('comment.pasteToOriginal'),
  cmd('edit.selectAll'),
  sep('tools'),
  // The pointer tools, the current one checked (M11-06, D-51): Select first.
  tool('home.select'),
  tool('home.hand'),
  tool('home.selectText'),
  tool('home.selectAnnotations'),
  // Back to the tool before this one (M15-08, D-85, Q26).
  cmd('tool.previous'),
  sep('zoom'),
  cmd('view.zoomIn'),
  cmd('view.zoomOut'),
  cmd('view.zoomToArea'),
  cmd('view.fitPage'),
  cmd('view.fitWidth'),
  sep('rotate'),
  cmd('view.rotateCw'),
  // Markups lying wholly outside their page (M15-08, D-85, Q27), in one undo step.
  sep('offPage'),
  cmd('comment.bringBackOffPage'),
  sep('properties'),
  cmd('edit.properties'),
];

export function selectedComments(docId: string): PdfAnnotationObject[] {
  const st = annotationState(docId);
  if (!st) return [];
  return st.selectedUids
    .map((uid) => st.byUid[uid]?.object)
    .filter((o): o is PdfAnnotationObject => o !== undefined);
}

function statusChoices(docId: string): MenuChoice[] {
  return STATUSES.map((state) => ({
    key: state,
    label: STATUS_KEYS[state],
    onSelect: () => {
      // The thread root of the first selected comment (a selected reply sets its comment's).
      const st = annotationState(docId);
      const all = st ? objectsOf(st.byUid) : [];
      const [root] = rootsOf(selectedComments(docId), all);
      const parent = all.find((a) => a.id === root);
      if (parent) void setStatus(docId, parent, state);
    },
  }));
}

/** Points of slack around a comment's rect for a right click to count as on it. */
const HIT_SLACK = 4;

/** Whether a page point is on one of the selected comments (the plugin selects on pointerdown). Pure. */
export function onSelectedComment(
  at: Pick<PagePoint, 'page' | 'x' | 'y'>,
  selection: readonly Pick<PdfAnnotationObject, 'pageIndex' | 'rect'>[],
): boolean {
  return selection.some(
    (a) =>
      a.pageIndex === at.page &&
      at.x >= a.rect.origin.x - HIT_SLACK &&
      at.x <= a.rect.origin.x + a.rect.size.width + HIT_SLACK &&
      at.y >= a.rect.origin.y - HIT_SLACK &&
      at.y <= a.rect.origin.y + a.rect.size.height + HIT_SLACK,
  );
}

/**
 * Where a keyboard-opened menu appears: on the selected text in view (its
 * menu, M11-08·O1), else on the selected comment in view, else mid-view.
 */
export function keyboardAnchor(docId: string): Point | null {
  for (const s of textSelectionOf(docId)) {
    const text = selectionAnchor([s]);
    if (!text || !pageInView(docId, text.page)) continue;
    const p = clientPointOf(docId, text.page, text);
    if (p) return p;
  }
  for (const a of selectedComments(docId)) {
    if (!pageInView(docId, a.pageIndex)) continue;
    const p = clientPointOf(docId, a.pageIndex, {
      x: a.rect.origin.x + a.rect.size.width / 2,
      y: a.rect.origin.y + a.rect.size.height / 2,
    });
    if (p) return p;
  }
  const r = viewOf(docId)?.getBoundingClientRect();
  return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
}

export const openers = new Map<string, () => void>();

/** Shift+F10 / the Menu key in the document (keymap `menu.context`). */
export function openDocumentMenu(docId: string): void {
  openers.get(docId)?.();
}
