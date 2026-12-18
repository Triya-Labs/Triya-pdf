// Arrange (M16-05, D-94, owner Q26; spike S38 §5): Bring to Front, Send to
// Back, Bring Forward and Send Backward for the selected comments and
// measurements. The order is the page's /Annots order (later = on top): the
// Render worker moves them with PDFium's own call and records the page for
// Ctrl+S; the annotation plugin's page list (what it draws and hit-tests, in
// that order) follows. One undo step: the inverse move. Form fields and links
// are not arranged, and pop-ups go with their note.
import type { PluginRegistry } from '@embedpdf/core';
import { PdfAnnotationSubtype, type PdfAnnotationObject } from '@embedpdf/models';
import type { HistoryCapability } from '@embedpdf/plugin-history';
import { recordError } from '../../app/diagnostics';
import { documentStore } from '../../app/store/documentStore';
import { msg, type MessageKey } from '../../i18n';
import { arrangePlan, type Arrange } from '../../model/arrange';
import { settleEdits } from '../pages/pageOps';
import { capability, hostStore, renderEngine } from '../view/host';
import { annotationState } from './selection';

/** Arrange's four orders, as the submenu lists them. */
export const ARRANGE_COMMANDS: readonly (readonly [string, Arrange])[] = [
  ['comment.bringToFront', 'front'],
  ['comment.bringForward', 'forward'],
  ['comment.sendBackward', 'backward'],
  ['comment.sendToBack', 'back'],
];

const PAGE_ORDER = 'TRIYA/ANNOTATION_PAGE_ORDER';

interface PageOrderAction {
  type: typeof PAGE_ORDER;
  payload: { documentId: string; pageIndex: number; order: readonly string[] };
}

interface PluginDocs {
  documents?: Record<string, { pages?: Record<number, string[]> } | undefined>;
}

type Reducer = (state: unknown, action: { type: string; payload?: unknown }) => unknown;

/** The plugin's page list in the new order; ids it doesn't list keep their places. Pure. */
export function withPageOrder(
  uids: readonly string[],
  order: readonly string[],
): readonly string[] {
  const rank = new Map(order.map((k, i) => [k, i]));
  const listed = uids
    .filter((u) => rank.has(u))
    .sort((p, q) => (rank.get(p) ?? 0) - (rank.get(q) ?? 0));
  let i = 0;
  const next = uids.map((u) => (rank.has(u) ? (listed[i++] ?? u) : u));
  return next.every((u, k) => u === uids[k]) ? uids : next;
}

function reorder(state: unknown, a: PageOrderAction['payload']): unknown {
  const s = state as PluginDocs;
  const doc = s.documents?.[a.documentId];
  const uids = doc?.pages?.[a.pageIndex];
  if (!doc || !uids) return state;
  const next = withPageOrder(uids, a.order);
  if (next === uids) return state;
  return {
    ...s,
    documents: {
      ...s.documents,
      [a.documentId]: { ...doc, pages: { ...doc.pages, [a.pageIndex]: next } },
    },
  };
}

/**
 * Called once the plugin registry is up (DocumentHost): the annotation
 * plugin's reducer learns one more action, the page list in a new order (the
 * plugin has no call for it; the engine's order is read only on load).
 */
export function installArrange(registry: PluginRegistry): () => void {
  const store = registry.getStore() as unknown as { pluginReducers?: Record<string, Reducer> };
  const reducers = store.pluginReducers;
  const base = reducers?.['annotation'];
  if (!reducers || !base) return () => undefined;
  const wrapped: Reducer = (state, action) =>
    action.type === PAGE_ORDER
      ? reorder(state, (action as PageOrderAction).payload)
      : base(state, action);
  reducers['annotation'] = wrapped;
  return () => {
    if (reducers['annotation'] === wrapped) reducers['annotation'] = base;
  };
}

function pageOrder(docId: string, pageIndex: number, order: readonly string[]): void {
  const store = hostStore.getState().registry?.getStore();
  const action: PageOrderAction = {
    type: PAGE_ORDER,
    payload: { documentId: docId, pageIndex, order },
  };
  store?.dispatchToPlugin('annotation', action);
}

const isArranged = (a: PdfAnnotationObject): boolean =>
  a.type !== PdfAnnotationSubtype.LINK &&
  a.type !== PdfAnnotationSubtype.WIDGET &&
  a.type !== PdfAnnotationSubtype.POPUP &&
  !a.inReplyToId;

/** The selected comments and measurements (form fields and links are not arranged). */
export function arrangeTargets(docId: string): PdfAnnotationObject[] {
  const st = annotationState(docId);
  if (!st) return [];
  return st.selectedUids
    .map((uid) => st.byUid[uid]?.object)
    .filter((o): o is PdfAnnotationObject => !!o && isArranged(o));
}

/** Why Arrange can't run on the selection (null: it can). */
export function arrangeBlocked(docId: string | null): MessageKey | null {
  return docId && arrangeTargets(docId).length > 0 ? null : msg('annotate.arrangeNone');
}

interface PagePlan {
  page: number;
  before: string[];
  after: string[];
  units: string[][];
}

async function place(docId: string, plans: readonly PagePlan[], which: 'before' | 'after') {
  let moved = false;
  for (const p of plans) {
    try {
      const r = await renderEngine().rpc.call('arrangeAnnots', {
        docId,
        pageIndex: p.page,
        order: p[which],
        units: p.units,
      }).promise;
      if (!r.moved) continue;
      moved = true;
      pageOrder(docId, p.page, r.order);
    } catch (err) {
      recordError('annotate.arrange', err);
    }
  }
  // The annotation tiles draw the new order; Ctrl+S writes it.
  if (moved && documentStore.getState().docs[docId]) documentStore.getState().markDirty(docId);
}

/** Arranges the selected markups (one undo step); false when nothing moves. */
export async function arrangeSelected(docId: string, how: Arrange): Promise<boolean> {
  const targets = arrangeTargets(docId);
  if (targets.length === 0) return false;
  // Edits on their way (a markup just drawn) reach the Render worker first.
  await settleEdits(docId);
  const plans: PagePlan[] = [];
  for (const page of [...new Set(targets.map((a) => a.pageIndex))]) {
    const { order } = await renderEngine().rpc.call('annotOrder', { docId, pageIndex: page })
      .promise;
    const picked = new Set(targets.filter((a) => a.pageIndex === page).map((a) => a.id));
    const plan = arrangePlan(order, picked, how);
    if (plan)
      plans.push({ page, before: order.map((e) => e.key), after: plan.order, units: plan.units });
  }
  if (plans.length === 0) return false;
  const registry = hostStore.getState().registry;
  let history: ReturnType<HistoryCapability['forDocument']> | null = null;
  try {
    history = registry
      ? capability<HistoryCapability>(registry, 'history').forDocument(docId)
      : null;
  } catch {
    history = null;
  }
  const run = (which: 'before' | 'after') => (): void => {
    void place(docId, plans, which);
  };
  if (history)
    history.register(
      {
        execute: run('after'),
        undo: run('before'),
        metadata: { annotationIds: targets.map((a) => a.id) },
      },
      'annotations',
    );
  else run('after')();
  return true;
}
