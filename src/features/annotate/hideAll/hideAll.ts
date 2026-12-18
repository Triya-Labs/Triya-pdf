// Hide all comments (M16-06, D-95, ADR-039; plan M16 §6). One switch per open
// document's tab hides everything the Comments pane lists — comments, text
// comments, stamps, visual signatures and measurements — on the pages and in
// the loupe. Form fields, links, redaction marks, page marks and imported
// layers stay. A view only: never written into the file and not kept on the
// device, so reopening the file shows everything. Hidden markups go the hidden
// markup layer's way (D-81, layers/markupLayerStore.ts): left out of the
// annotation tiles and out of reach of the annotation plugin.
//
// Work on comments shows them again, with a short note: picking a comment or
// measure tool, pasting or importing comments, placing the measurement summary,
// or going to a comment from a pane. Print, the CRS and the exports never look
// at the switch (they follow their own choice of document, markups or both).
import { PdfAnnotationSubtype as S, type PdfAnnotationObject } from '@embedpdf/models';
import { createStore, useStore } from 'zustand';
import { isDrawTool } from '../tools/drawModel';
import { MARKUP_TOOLS } from '../tools/markupModel';
import { isFieldTool } from '../../forms/fieldModel';

// ---- the rules (pure) ----------------------------------------------------------

/** What the switch never hides: what the Comments pane does not list (and its links). */
const STAYS: ReadonlySet<S> = new Set([S.LINK, S.WIDGET, S.XFAWIDGET, S.REDACT]);

/** An annotation the switch hides: a markup the Comments pane lists, its replies and pop-up. */
export const isHideable = (a: Pick<PdfAnnotationObject, 'type'>): boolean => !STAYS.has(a.type);

/** Drawing-tab tools that make no comment: a link, a scale and a scale viewport. */
const MAKES_NONE: ReadonlySet<string> = new Set(['link', 'calibrate', 'scaleViewport']);

/**
 * A tool that makes comments or measurements: picking it shows hidden comments
 * again (Q5), so nothing new is drawn out of sight. Form field tools, Select,
 * Hand, Snapshot, the redaction and page tools are not.
 */
export function makesComments(tool: string): boolean {
  if ((MARKUP_TOOLS as readonly string[]).includes(tool)) return true;
  if (tool === 'attachFile') return true;
  return isDrawTool(tool) && !isFieldTool(tool) && !MAKES_NONE.has(tool);
}

// ---- the switch ------------------------------------------------------------------

const without = (
  hidden: Readonly<Record<string, true>>,
  ids: readonly string[],
): Record<string, true> =>
  Object.fromEntries(Object.entries(hidden).filter(([id]) => !ids.includes(id)));

interface State {
  /** The open documents whose comments are hidden. */
  hidden: Readonly<Record<string, true>>;
  /** "Comments shown again" after work showed them (one document; `seq` restarts its timer). */
  note: { docId: string; seq: number } | null;
}

export const hideAllStore = createStore<State>()(() => ({ hidden: {}, note: null }));

export function commentsHidden(docId: string | null | undefined): boolean {
  return !!docId && hideAllStore.getState().hidden[docId] === true;
}

export function useCommentsHidden(docId: string | null | undefined): boolean {
  return useStore(hideAllStore, (s) => !!docId && s.hidden[docId] === true);
}

/** Hides or shows every comment of the document (the View tab, the Comments pane, Show). */
export function setCommentsHidden(docId: string, on: boolean): void {
  if (commentsHidden(docId) === on) return;
  hideAllStore.setState((s) => {
    const hidden = on ? { ...s.hidden, [docId]: true as const } : without(s.hidden, [docId]);
    // Hiding again takes away a note that says they are shown.
    const note = on && s.note?.docId === docId ? null : s.note;
    return { hidden, note };
  });
}

const NOTE_MS = 6000;
let noteTimer: ReturnType<typeof setTimeout> | undefined;
let seq = 0;

export function closeShownNote(): void {
  clearTimeout(noteTimer);
  if (hideAllStore.getState().note) hideAllStore.setState({ note: null });
}

/**
 * Work on the document's comments (a comment or measure tool, a paste, an
 * import, Go to from a pane): hidden comments are shown again, with a short
 * note that says so. Returns whether they were hidden.
 */
export function showForWork(docId: string): boolean {
  if (!commentsHidden(docId)) return false;
  setCommentsHidden(docId, false);
  clearTimeout(noteTimer);
  hideAllStore.setState({ note: { docId, seq: ++seq } });
  noteTimer = setTimeout(closeShownNote, NOTE_MS);
  return true;
}

export function useShownNote(docId: string): boolean {
  return useStore(hideAllStore, (s) => s.note?.docId === docId);
}

/** Closed documents are forgotten (reopening a file shows everything). */
export function forgetClosed(open: Readonly<Record<string, unknown>>): void {
  const s = hideAllStore.getState();
  const gone = Object.keys(s.hidden).filter((id) => !(id in open));
  const noteGone = s.note !== null && !(s.note.docId in open);
  if (gone.length === 0 && !noteGone) return;
  hideAllStore.setState({ hidden: without(s.hidden, gone), note: noteGone ? null : s.note });
}
