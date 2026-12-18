// Hide All Comments and Show All Comments (M16-06, D-95, ADR-039): the View
// tab's switch, the Comments pane's Options menu and Tell Me. Also what shows
// hidden comments again by itself: picking a comment or measure tool.
import { notify, registerCommand } from '../../../app/commands/dispatch';
import { appStore } from '../../../app/store/appStore';
import { documentStore, selectActive } from '../../../app/store/documentStore';
import { msg } from '../../../i18n';
import {
  commentsHidden,
  forgetClosed,
  hideAllStore,
  makesComments,
  setCommentsHidden,
  showForWork,
} from './hideAll';

const activeId = (): string | null => selectActive(documentStore.getState())?.meta.id ?? null;

/** Hides the active document's comments, or shows them again (the View tab's switch). */
export function toggleHideAll(): void {
  const id = activeId();
  if (!id) return;
  const on = !commentsHidden(id);
  setCommentsHidden(id, on);
  // Nothing new is drawn out of sight: a comment or measure tool is put down.
  const app = appStore.getState();
  if (on && makesComments(app.tool)) app.setTool('select');
}

export function registerHideAllCommands(): () => void {
  const offs = [
    registerCommand('view.hideAllComments', {
      requiresDocument: true,
      run: toggleHideAll,
      isPressed: () => commentsHidden(activeId()),
    }),
    registerCommand('comment.showAllComments', {
      requiresDocument: true,
      disabledReason: () => (commentsHidden(activeId()) ? null : msg('hideAll.notHidden')),
      run: () => {
        const id = activeId();
        if (id) setCommentsHidden(id, false);
      },
    }),
    // The switch's state is not in the stores commands watch.
    hideAllStore.subscribe((s, prev) => {
      if (s.hidden !== prev.hidden) notify();
    }),
    // Picking a comment or measure tool shows them again (Q5).
    appStore.subscribe((s, prev) => {
      if (s.tool === prev.tool || !makesComments(s.tool)) return;
      const id = activeId();
      if (id) showForWork(id);
    }),
    documentStore.subscribe((s, prev) => {
      if (s.docs !== prev.docs) forgetClosed(s.docs);
    }),
  ];
  return () => {
    for (const off of offs) off();
  };
}
