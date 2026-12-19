// Markup layers in the app (M15-05, D-81, ADR-036 Amendment 1): each open
// document's markup layer tree, which markup is on which layer (by /NM), and
// the active layer new items go on. Pane commands each make one undo step;
// every change is staged in the Render worker (`stageMarkupLayers`), which
// writes the layers, the markups' /OC and their wrapped appearances at the
// next Ctrl+S (rule 7). Showing and hiding a layer is the reader's view, as
// for drawing layers (layerViewStore.ts); the app hides the markups of a
// hidden layer itself (annotation tiles draw every markup, S35) and keeps a
// locked layer's markups out of reach.
import type { PluginRegistry } from '@embedpdf/core';
import { PdfAnnotationSubtype, type PdfAnnotationObject } from '@embedpdf/models';
import type { AnnotationCapability } from '@embedpdf/plugin-annotation';
import type { HistoryCapability } from '@embedpdf/plugin-history';
import { createStore, useStore } from 'zustand';
import { recordError } from '../../app/diagnostics';
import { documentStore } from '../../app/store/documentStore';
import { t } from '../../i18n';
import { effectiveStates } from '../../model/layerView';
import {
  AUTO_MARKUPS,
  AUTO_MEASUREMENTS,
  EMPTY_TREE,
  addLayer,
  ancestry,
  asLayers,
  assignmentDelta,
  descendantsOf,
  indentLayer,
  isLockedLayer,
  layerForOc,
  layerOf,
  mergeLayer,
  moveLayer,
  outdentLayer,
  placeAmongSiblings,
  placeByPath,
  reassign,
  removeLayer,
  removedKeys,
  renameLayer,
  setLocked,
  setPrint,
  topLayerNamed,
  treeFromFile,
  uniqueName,
  withNumbers,
  type Assignments,
  type LayerSpec,
  type MarkupLayerTree,
  type PrintUsage,
} from '../../model/markupLayers';
import type { Layer } from '../../model/ocg';
import type { LayerInfo } from '../annotate/comments/commentsModel';
import { isLastStepUndone, isReplaying, joinStep } from '../annotate/historyJoin';
import { setMarkupLockSource } from '../collab/authors';
import { trackEdit } from '../save/pendingEdits';
import { kindOf } from '../measure/measurements';
import { isSummary } from '../measure/summary/summary';
import { capability, hostStore, renderEngine, workClient } from '../view/host';
import {
  docLayers,
  layersOf,
  layerViewStore,
  loadLayers,
  setLayersShown,
  setMarkupLayersSource,
} from './layerViewStore';
import { autoLayersStore } from './layerSettings';
import { commentsHidden, hideAllStore, isHideable } from '../annotate/hideAll/hideAll';

export interface DocMarkup {
  tree: MarkupLayerTree;
  /** Which layer each markup is on (by /NM); null or absent: on no layer. */
  assign: Assignments;
  /** Where new items go (null: the automatic layers, or none). */
  active: string | null;
  status: 'loading' | 'ready' | 'failed';
  /** Set when staging failed (an encrypted file without its key, say). */
  error: string | null;
}

interface State {
  docs: Record<string, DocMarkup>;
}

export const markupLayerStore = createStore<State>()(() => ({ docs: {} }));

const EMPTY: DocMarkup = {
  tree: EMPTY_TREE,
  assign: {},
  active: null,
  status: 'loading',
  error: null,
};

export function docMarkup(docId: string): DocMarkup {
  return markupLayerStore.getState().docs[docId] ?? EMPTY;
}

export function useDocMarkup(docId: string | null): DocMarkup {
  return useStore(markupLayerStore, (s) => (docId ? (s.docs[docId] ?? EMPTY) : EMPTY));
}

function patch(docId: string, fn: (d: DocMarkup) => DocMarkup): void {
  markupLayerStore.setState((s) => ({ docs: { ...s.docs, [docId]: fn(s.docs[docId] ?? EMPTY) } }));
}

/** The markup layers as the switch model sees them (layers with an object number). */
function markupLayersOf(docId: string): Layer[] | null {
  const d = markupLayerStore.getState().docs[docId];
  return d?.status === 'ready' ? asLayers(d.tree) : null;
}

setMarkupLayersSource(markupLayersOf);

// ---- reading ---------------------------------------------------------------

const loading = new Map<string, Promise<void>>();

/** Reads the file's markup layers and which markups are on them, once per document. */
export function ensureMarkupLayers(docId: string): Promise<void> {
  const cur = markupLayerStore.getState().docs[docId];
  if (cur?.status === 'ready') return Promise.resolve();
  const had = loading.get(docId);
  if (had) return had;
  if (!cur) patch(docId, (d) => d);
  const run = (async (): Promise<void> => {
    try {
      await workClient().whenAdded(docId, 10_000);
      await loadLayers(docId);
      const list = docLayers(docId).list;
      if (!documentStore.getState().docs[docId]) return;
      if (!list) throw new Error('layers not read');
      const tree = treeFromFile(list.layers);
      const assign: Record<string, string | null> = {};
      for (const m of list.markups ?? []) assign[m.nm] = layerForOc(tree, m.groups);
      patch(docId, (d) => ({ ...d, tree, assign, status: 'ready' }));
      bump(docId);
    } catch (err) {
      recordError('layers.markup', err);
      patch(docId, (d) => ({ ...d, status: 'failed' }));
    }
  })();
  loading.set(docId, run);
  void run.finally(() => {
    if (loading.get(docId) === run) loading.delete(docId);
  });
  return run;
}

// ---- what the view shows -----------------------------------------------------

/** Every layer's state as the view shows it (nesting applied), drawing and markup layers. */
function shownStates(docId: string): Record<number, boolean> {
  const v = docLayers(docId);
  return effectiveStates(layersOf(docId), v.switches);
}

/** The layer a markup is on (its key), or null. */
export function layerOfMarkup(docId: string, nm: string): string | null {
  return docMarkup(docId).assign[nm] ?? null;
}

/** The layers (keys) the view hides and the locked ones, read once per change of either store. */
interface Reach {
  hidden: ReadonlySet<string>;
  locked: ReadonlySet<string>;
}

const reachCache = new WeakMap<DocMarkup, { view: unknown; reach: Reach }>();

function reachOf(docId: string): Reach | null {
  const d = markupLayerStore.getState().docs[docId];
  if (d?.status !== 'ready' || d.tree.layers.length === 0) return null;
  const view = layerViewStore.getState().docs[docId];
  const had = reachCache.get(d);
  if (had !== undefined && had.view === view) return had.reach;
  const states = shownStates(docId);
  const reach: Reach = {
    hidden: new Set(
      d.tree.layers.filter((l) => l.num !== undefined && states[l.num] === false).map((l) => l.key),
    ),
    locked: new Set(d.tree.layers.filter((l) => isLockedLayer(d.tree, l.key)).map((l) => l.key)),
  };
  reachCache.set(d, { view, reach });
  return reach;
}

/** Whether a layer is shown in the view (its own switch and its parents'). */
export function isLayerShown(docId: string, key: string): boolean {
  return !reachOf(docId)?.hidden.has(key);
}

/** The markup is on a layer the view hides. */
export function isMarkupHidden(docId: string, nm: string): boolean {
  const key = layerOfMarkup(docId, nm);
  return key !== null && !isLayerShown(docId, key);
}

/** The markup is on a locked layer (or one nested under a locked layer). */
export function isMarkupLocked(docId: string, nm: string): boolean {
  const key = layerOfMarkup(docId, nm);
  return key !== null && (reachOf(docId)?.locked.has(key) ?? false);
}

/** The markup can't be picked up: on a hidden or a locked layer (called per markup per draw). */
export function isMarkupOutOfReach(docId: string, nm: string): boolean {
  const key = layerOfMarkup(docId, nm);
  if (key === null) return false;
  const r = reachOf(docId);
  return !!r && (r.hidden.has(key) || r.locked.has(key));
}

const NONE: ReadonlySet<string> = new Set();

/** The markup layers (keys) the view hides, nesting applied (M15-07). */
export function hiddenMarkupLayers(docId: string): ReadonlySet<string> {
  return reachOf(docId)?.hidden ?? NONE;
}

/** The ids of the markups on layers the view hides (M15-07: a CRS of visible layers only). */
export function hiddenMarkupIds(docId: string): ReadonlySet<string> {
  const hidden = hiddenMarkupLayers(docId);
  if (hidden.size === 0) return NONE;
  const out = new Set<string>();
  for (const [nm, key] of Object.entries(docMarkup(docId).assign))
    if (key != null && hidden.has(key)) out.add(nm);
  return out;
}

/**
 * Where each markup sits among the markup layers, for the Comments pane's
 * dimming and Layer filter and the CRS (M15-07); null without markup layers.
 */
export function markupLayerInfo(docId: string): LayerInfo | null {
  const d = markupLayerStore.getState().docs[docId];
  if (d?.status !== 'ready' || d.tree.layers.length === 0) return null;
  const hidden = hiddenMarkupLayers(docId);
  const chains = new Map<string, string[]>();
  const chain = (key: string): string[] => {
    let c = chains.get(key);
    if (!c) {
      c = ancestry(d.tree, key).map((l) => l.key);
      chains.set(key, c);
    }
    return c;
  };
  return {
    layers: (id) => {
      const key = d.assign[id];
      return key == null || !layerOf(d.tree, key) ? [] : chain(key);
    },
    hidden: (id) => {
      const key = d.assign[id];
      return key != null && hidden.has(key);
    },
  };
}

/** Shows these markup layers and the layers they are nested under (the pane note's Show them). */
export function showMarkupLayers(docId: string, keys: readonly string[]): void {
  const tree = docMarkup(docId).tree;
  const nums = new Set<number>();
  for (const key of keys)
    for (const l of ancestry(tree, key)) if (l.num !== undefined) nums.add(l.num);
  if (nums.size) setLayersShown(docId, [...nums], true);
}

/** Bumped whenever what is hidden or locked may have changed (tiles and hit areas follow). */
const reachStore = createStore<{ version: number }>()(() => ({ version: 0 }));

function bump(docId: string): void {
  reachStore.setState((s) => ({ version: s.version + 1 }));
  const ids = docId ? [docId] : Object.keys(markupLayerStore.getState().docs);
  for (const id of ids) refreshPlugin(id);
}

export const useLayerReachVersion = (): number => useStore(reachStore, (s) => s.version);

// The view's switches changed (a layer shown or hidden).
layerViewStore.subscribe((s, prev) => {
  if (s.docs !== prev.docs) bump('');
});

// Hide all comments switched for a document (M16-06, D-95): the same way as a hidden layer.
hideAllStore.subscribe((s, prev) => {
  if (s.hidden === prev.hidden) return;
  for (const id of new Set([...Object.keys(s.hidden), ...Object.keys(prev.hidden)]))
    if (s.hidden[id] !== prev.hidden[id]) bump(id);
});

/**
 * Out of sight as a view (called per markup per draw): Hide all comments is on
 * and the Comments pane lists it (M16-06, D-95), or it is on a hidden or locked
 * markup layer (D-81).
 */
export function isOutOfReach(docId: string, a: PdfAnnotationObject): boolean {
  return (commentsHidden(docId) && isHideable(a)) || isMarkupOutOfReach(docId, a.id);
}

/**
 * The ids of a page's markups the view hides (left out of the annotation tiles
 * and the loupe): every listed markup while Hide all comments is on (M16-06),
 * else those on hidden markup layers.
 */
export function hiddenOnPage(docId: string, pageIndex: number): string[] {
  if (commentsHidden(docId))
    return annotationsOf(docId)
      .filter((a) => a.pageIndex === pageIndex && isHideable(a))
      .map((a) => a.id)
      .sort();
  const hidden = reachOf(docId)?.hidden;
  if (!hidden?.size) return [];
  const assign = docMarkup(docId).assign;
  const out: string[] = [];
  for (const a of annotationsOf(docId)) {
    if (a.pageIndex !== pageIndex) continue;
    const k = assign[a.id];
    if (k != null && hidden.has(k)) out.push(a.id);
  }
  return out.sort();
}

// ---- the plugin --------------------------------------------------------------

function scope(docId: string) {
  const registry = hostStore.getState().registry;
  if (!registry) return null;
  try {
    return capability<AnnotationCapability>(registry, 'annotation').forDocument(docId);
  } catch {
    return null;
  }
}

function historyOf(docId: string): ReturnType<HistoryCapability['forDocument']> | null {
  const registry = hostStore.getState().registry;
  if (!registry) return null;
  try {
    return capability<HistoryCapability>(registry, 'history').forDocument(docId);
  } catch {
    return null;
  }
}

/** The document's annotations (a missing state reads as none). */
export function annotationsOf(docId: string): PdfAnnotationObject[] {
  try {
    const st = scope(docId)?.getState();
    // A markup deleted and not yet committed is gone already.
    return st
      ? Object.values(st.byUid)
          .filter((ta) => ta.commitState !== 'deleted')
          .map((ta) => ta.object)
      : [];
  } catch {
    return [];
  }
}

/** Markups a layer can hold: not links, form fields, pop-ups, redaction marks or replies. */
export function isLayerable(a: PdfAnnotationObject): boolean {
  switch (a.type) {
    case PdfAnnotationSubtype.LINK:
    case PdfAnnotationSubtype.WIDGET:
    case PdfAnnotationSubtype.POPUP:
    case PdfAnnotationSubtype.REDACT:
    case PdfAnnotationSubtype.XFAWIDGET:
      return false;
    case PdfAnnotationSubtype.TEXT:
      return !a.inReplyToId;
    default:
      return true;
  }
}

/**
 * The plugin draws its layer again (who is interactive changed) and lets go of
 * selected markups now on a hidden or locked layer: setting its lock mode
 * again does both.
 */
function refreshPlugin(docId: string): void {
  const sc = scope(docId);
  if (!sc) return;
  try {
    sc.setLocked(sc.getLocked());
  } catch {
    // No state yet.
  }
}

// ---- staging -----------------------------------------------------------------

/** What the Render worker last staged for each document (its assignments). */
const sent = new Map<string, Assignments>();
const queues = new Map<string, Promise<void>>();

/** Stages the document's layers and changed assignments, in order, one call at a time. */
function flush(docId: string): Promise<void> {
  const prev = queues.get(docId) ?? Promise.resolve();
  const next = prev.then(async () => {
    const d = markupLayerStore.getState().docs[docId];
    if (d?.status !== 'ready' || !documentStore.getState().docs[docId]) return;
    const before = sent.get(docId) ?? {};
    const delta = assignmentDelta(before, d.assign);
    const pages = new Map(annotationsOf(docId).map((a) => [a.id, a.pageIndex]));
    const assign = Object.entries(delta).flatMap(([nm, layer]) => {
      const page = pages.get(nm);
      return page === undefined ? [] : [{ page, nm, layer }];
    });
    const snapshot = d.assign;
    try {
      const { nums } = await renderEngine().rpc.call('stageMarkupLayers', {
        docId,
        layers: d.tree.layers.map((l) => ({
          key: l.key,
          ...(l.num === undefined ? {} : { num: l.num }),
          ...(l.ocmd === undefined ? {} : { ocmd: l.ocmd }),
          name: l.name,
          on: l.on,
          locked: l.locked,
          ...(l.print ? { print: l.print } : {}),
          ...(l.parent ? { parent: l.parent } : {}),
        })),
        removed: [...d.tree.removed],
        assign,
      }).promise;
      // Markups whose page is unknown now (deleted) are sent once they are back.
      const done: Record<string, string | null> = { ...before };
      for (const a of assign) done[a.nm] = a.layer;
      for (const [nm, layer] of Object.entries(snapshot)) if (pages.has(nm)) done[nm] = layer;
      sent.set(docId, done);
      patch(docId, (x) => ({ ...x, tree: withNumbers(x.tree, nums), error: null }));
      documentStore.getState().markDirty(docId);
      bump(docId);
    } catch (err) {
      recordError('layers.stage', err);
      patch(docId, (x) => ({ ...x, error: (err as { code?: string }).code ?? 'failed' }));
    }
  });
  queues.set(
    docId,
    next.catch(() => undefined),
  );
  // A Ctrl+S, a print or an export waits for it (save/pendingEdits.ts).
  void trackEdit(next).catch(() => undefined);
  return next;
}

/** Waits until every staged change has reached the Render worker (before a save or a test). */
export function settledMarkupLayers(docId: string): Promise<void> {
  return queues.get(docId) ?? Promise.resolve();
}

interface Snapshot {
  tree: MarkupLayerTree;
  assign: Assignments;
}

function setState(docId: string, s: Snapshot): Promise<void> {
  patch(docId, (d) => {
    const active = d.active && layerOf(s.tree, d.active) ? d.active : null;
    return { ...d, tree: s.tree, assign: s.assign, active };
  });
  bump(docId);
  return flush(docId);
}

/**
 * One pane command as one undo step: `after` from the current state, applied
 * now; Undo puts the state before back, Redo the state after (with the object
 * numbers it got). `also`: plugin calls that join the same step (deleting
 * markups).
 */
function command(
  docId: string,
  make: (d: DocMarkup) => Snapshot | null,
  also?: () => void,
): Promise<void> {
  const d = docMarkup(docId);
  if (d.status !== 'ready') return Promise.resolve();
  const after0 = make(d);
  if (!after0) return Promise.resolve();
  const before: Snapshot = { tree: d.tree, assign: d.assign };
  let after = after0;
  const h = historyOf(docId);
  if (!h) {
    const p = setState(docId, after);
    also?.();
    return p;
  }
  const first: { p: Promise<void> | null } = { p: null };
  h.register(
    {
      execute: () => {
        const p = setState(docId, after);
        first.p ??= p;
      },
      undo: () => {
        // Redo goes back to the state as it is now (its object numbers kept).
        const now = docMarkup(docId);
        after = { tree: now.tree, assign: now.assign };
        void setState(docId, before);
      },
    },
    'annotations',
  );
  if (also) joinStep(also);
  return first.p ?? Promise.resolve();
}

// ---- commands ------------------------------------------------------------------

/** New layer (or sub-layer of `parent`): a unique name; returns its key. */
export function newLayer(
  docId: string,
  opts: { parent?: string; name?: string } = {},
): string | null {
  let key: string | null = null;
  // In the tree at once (its name can be typed straight away); staged in the background.
  void command(docId, (d) => {
    const base = opts.name ?? (opts.parent ? t('layers.newSubName') : t('layers.newName'));
    const r = addLayer(
      d.tree,
      uniqueName(d.tree, base),
      opts.parent ? { parent: opts.parent } : {},
    );
    key = r.key;
    return { tree: r.tree, assign: d.assign };
  });
  return key;
}

export function renameMarkupLayer(docId: string, key: string, name: string): Promise<void> {
  return command(docId, (d) => {
    const tree = renameLayer(d.tree, key, name);
    return tree === d.tree || layerOf(tree, key)?.name === layerOf(d.tree, key)?.name
      ? null
      : { tree, assign: d.assign };
  });
}

export function lockMarkupLayer(docId: string, key: string, locked: boolean): Promise<void> {
  return command(docId, (d) =>
    layerOf(d.tree, key)?.locked === locked
      ? null
      : { tree: setLocked(d.tree, key, locked), assign: d.assign },
  );
}

export function printMarkupLayer(
  docId: string,
  key: string,
  print: PrintUsage | undefined,
): Promise<void> {
  return command(docId, (d) =>
    layerOf(d.tree, key)?.print === print
      ? null
      : { tree: setPrint(d.tree, key, print), assign: d.assign },
  );
}

/** The markups of a layer and its sub-layers (ids, of the document's current markups). */
export function markupsOnLayer(docId: string, key: string, deep = true): PdfAnnotationObject[] {
  const d = docMarkup(docId);
  const keys = new Set(deep ? removedKeys(d.tree, key) : [key]);
  return annotationsOf(docId).filter((a) => {
    const k = d.assign[a.id];
    return k != null && keys.has(k);
  });
}

/** Markups on no layer. */
export function markupsOnNoLayer(docId: string): PdfAnnotationObject[] {
  const d = docMarkup(docId);
  return annotationsOf(docId).filter((a) => isLayerable(a) && d.assign[a.id] == null);
}

/**
 * Where Delete's "move" puts the markups: onto "Markups", or onto no layer
 * when "Markups" itself is among the layers deleted.
 */
export function deleteMovesTo(tree: MarkupLayerTree, key: string): 'markups' | 'none' {
  const target = topLayerNamed(tree, AUTO_MARKUPS);
  return target && removedKeys(tree, key).includes(target.key) ? 'none' : 'markups';
}

/**
 * Delete: the layer and its sub-layers go; their markups are deleted too
 * (`markups: 'delete'`) or moved to "Markups" (made when there is none), or
 * onto no layer when "Markups" itself goes.
 */
export function deleteMarkupLayer(
  docId: string,
  key: string,
  markups: 'delete' | 'move',
): Promise<void> {
  const victims = markupsOnLayer(docId, key);
  return command(
    docId,
    (d) => {
      const gone = new Set(removedKeys(d.tree, key));
      let tree = removeLayer(d.tree, key);
      let to: string | null = null;
      if (markups === 'move' && deleteMovesTo(d.tree, key) === 'markups') {
        const target = topLayerNamed(tree, AUTO_MARKUPS);
        if (target) to = target.key;
        else if (victims.length) {
          const r = addLayer(tree, AUTO_MARKUPS);
          tree = r.tree;
          to = r.key;
        }
      }
      return { tree, assign: reassign(d.assign, gone, to) };
    },
    markups === 'delete' && victims.length
      ? () => {
          const sc = scope(docId);
          for (const a of victims) sc?.deleteAnnotation(a.pageIndex, a.id);
        }
      : undefined,
  );
}

export function moveMarkupLayer(docId: string, key: string, dir: 'up' | 'down'): Promise<void> {
  return command(docId, (d) => {
    const tree = moveLayer(d.tree, key, dir);
    return tree === d.tree ? null : { tree, assign: d.assign };
  });
}

export function nestMarkupLayer(docId: string, key: string, dir: 'in' | 'out'): Promise<void> {
  return command(docId, (d) => {
    const tree = dir === 'in' ? indentLayer(d.tree, key) : outdentLayer(d.tree, key);
    return tree === d.tree ? null : { tree, assign: d.assign };
  });
}

/** Drag and drop: under `parent` (undefined: the top level) at sibling `index`. */
export function placeMarkupLayer(
  docId: string,
  key: string,
  parent: string | undefined,
  index: number,
): Promise<void> {
  return command(docId, (d) => {
    const tree = placeAmongSiblings(d.tree, key, parent, index);
    return tree === d.tree ? null : { tree, assign: d.assign };
  });
}

/** Merge into: `from`'s markups and sub-layers go to `into`, and `from` goes. */
export function mergeMarkupLayer(docId: string, from: string, into: string): Promise<void> {
  return command(docId, (d) => {
    const tree = mergeLayer(d.tree, from, into);
    if (tree === d.tree) return null;
    return { tree, assign: reassign(d.assign, new Set([from]), into) };
  });
}

/** Moves markups (by id) onto a layer, or onto none (null). One undo step. */
export function moveMarkupsTo(
  docId: string,
  ids: readonly string[],
  key: string | null,
): Promise<void> {
  return command(docId, (d) => {
    if (key !== null && !layerOf(d.tree, key)) return null;
    const next: Record<string, string | null> = { ...d.assign };
    let changed = false;
    for (const id of ids) {
      if ((next[id] ?? null) === key) continue;
      next[id] = key;
      changed = true;
    }
    return changed ? { tree: d.tree, assign: next } : null;
  });
}

/** Where new items go (null: the automatic layers). Not a change of the file. */
export function setActiveLayer(docId: string, key: string | null): void {
  patch(docId, (d) => ({ ...d, active: key && layerOf(d.tree, key) ? key : null }));
}

/** Hide others: every other markup layer hidden; this one, its parents and sub-layers shown. */
export function hideOtherLayers(docId: string, key: string): void {
  const d = docMarkup(docId);
  const up = ancestry(d.tree, key).map((l) => l.key);
  const keep = new Set([...up, ...descendantsOf(d.tree, key).map((l) => l.key)]);
  const nums = (pick: (k: string) => boolean): number[] =>
    d.tree.layers.flatMap((l) => (l.num !== undefined && pick(l.key) ? [l.num] : []));
  setLayersShown(
    docId,
    nums((k) => !keep.has(k)),
    false,
  );
  setLayersShown(
    docId,
    nums((k) => up.includes(k)),
    true,
  );
}

/** Select all on a layer (and its sub-layers): those the view shows and that are not locked. */
export function selectAllOnLayer(docId: string, key: string | null): number {
  const sc = scope(docId);
  if (!sc) return 0;
  const list = key === null ? markupsOnNoLayer(docId) : markupsOnLayer(docId, key);
  const ids = list.filter((a) => !isMarkupOutOfReach(docId, a.id)).map((a) => a.id);
  sc.setSelection(ids);
  return ids.length;
}

/**
 * Imported markups onto their layers (a JSON v3 import, M15-15, ADR-036
 * Amendment 3): each layer found by its path of names or made with the
 * state the file gives it, as part of the import's undo step (the last one).
 * Undo and Redo send these markups' layers to the Render worker again: the
 * import's own undo puts the worker's staged layers back as they were.
 */
export async function placeImported(
  docId: string,
  placements: readonly { nm: string; path: readonly LayerSpec[] }[],
  /** The topic of the step it joins (an import from a file is a page step). */
  topic = 'pages',
  /**
   * Awaited before a Redo stages the layers again: the step's own redo (the
   * copy) runs first, and its markups must be there to be staged.
   */
  ready: () => Promise<void> = () => Promise.resolve(),
): Promise<void> {
  if (placements.length === 0) return;
  await ensureMarkupLayers(docId);
  const d = docMarkup(docId);
  if (d.status !== 'ready') return;
  let tree = d.tree;
  const assign: Record<string, string | null> = { ...d.assign };
  for (const p of placements) {
    const r = placeByPath(tree, p.path);
    if (!r) continue;
    tree = r.tree;
    assign[p.nm] = r.key;
  }
  // Always staged, even when the store already lists them there (a file's own data
  // can name a markup /NM that is now a new copy without /OC).
  const nms = new Set(placements.map((p) => p.nm));
  const resend = (): void => {
    const was = sent.get(docId);
    if (!was) return;
    sent.set(docId, Object.fromEntries(Object.entries(was).filter(([nm]) => !nms.has(nm))));
  };
  const before: Snapshot = { tree: d.tree, assign: d.assign };
  let after: Snapshot = { tree, assign };
  const h = historyOf(docId);
  if (!h) {
    await setState(docId, after);
    return;
  }
  const first: { p: Promise<void> | null } = { p: null };
  joinStep(() => {
    h.register(
      {
        execute: () => {
          if (first.p) {
            // Not an edit while it waits: the step's own redo waits for edits first.
            void ready().then(() => {
              resend();
              return trackEdit(setState(docId, after));
            });
            return;
          }
          resend();
          first.p = setState(docId, after);
        },
        undo: () => {
          const now = docMarkup(docId);
          after = { tree: now.tree, assign: now.assign };
          resend();
          void setState(docId, before);
        },
      },
      topic,
    );
  });
  await (first.p ?? Promise.resolve());
}

/**
 * Markups a page step added (Place on Pages, M16-15) go where a new markup
 * goes: on the active layer, else on the automatic Markups layer when that is
 * on, else on none. Part of that step, as an import's layers are.
 */
export async function placeAdded(
  docId: string,
  nms: readonly string[],
  ready: () => Promise<void> = () => Promise.resolve(),
): Promise<void> {
  if (nms.length === 0) return;
  await ensureMarkupLayers(docId);
  const d = docMarkup(docId);
  if (d.status !== 'ready') return;
  const spec = (name: string): LayerSpec => ({ name, on: true, locked: false });
  const path =
    d.active && layerOf(d.tree, d.active)
      ? ancestry(d.tree, d.active)
          .reverse()
          .map((l) => spec(l.name))
      : autoLayersStore.getState().on
        ? [spec(AUTO_MARKUPS)]
        : null;
  if (!path) return;
  await placeImported(
    docId,
    nms.map((nm) => ({ nm, path })),
    'pages',
    ready,
  );
}

/** Assignments not yet sent for markups the document has now (after a reload, e.g. a Redo). */
function hasUnsent(docId: string): boolean {
  const d = markupLayerStore.getState().docs[docId];
  const was = sent.get(docId);
  // Nothing staged in this session yet: the file's own layers need no sending.
  if (d?.status !== 'ready' || !was) return false;
  const delta = assignmentDelta(was, d.assign);
  if (Object.keys(delta).length === 0) return false;
  const ids = new Set(annotationsOf(docId).map((a) => a.id));
  return Object.keys(delta).some((nm) => ids.has(nm));
}

// ---- new items -----------------------------------------------------------------

/** Duplicates waiting for their create (M16-05): `${docId}/${copy id}` → the original's id. */
const copiedFrom = new Map<string, string>();

/**
 * A duplicate about to be created goes on its original's layer (D-81, D-88),
 * whatever layer is active; one whose original is on none stays on none.
 */
export function placeLikeOriginal(docId: string, copyId: string, originalId: string): void {
  copiedFrom.set(`${docId}/${copyId}`, originalId);
}

/**
 * Where a new item goes: the active layer; else, with automatic layers on,
 * "Markups" for a comment and "Measurements" for a measurement (made on first
 * use); else none.
 */
function placeNew(docId: string, a: PdfAnnotationObject): void {
  const from = copiedFrom.get(`${docId}/${a.id}`);
  copiedFrom.delete(`${docId}/${a.id}`);
  const d = docMarkup(docId);
  if (d.status !== 'ready' || a.id in d.assign) return;
  if (!isLayerable(a)) return;
  let tree = d.tree;
  // A duplicate goes on its original's layer, or on none with it (M16-05, D-94).
  const own = from === undefined ? null : (d.assign[from] ?? null);
  let key: string | null =
    from !== undefined
      ? own && layerOf(tree, own)
        ? own
        : null
      : d.active && layerOf(tree, d.active)
        ? d.active
        : null;
  if (key === null && from === undefined && autoLayersStore.getState().on) {
    const name = kindOf(docId, a) || isSummary(a) ? AUTO_MEASUREMENTS : AUTO_MARKUPS;
    const found = topLayerNamed(tree, name);
    if (found) key = found.key;
    else {
      const r = addLayer(tree, name);
      tree = r.tree;
      key = r.key;
    }
  }
  if (key === null) return;
  const placed: Snapshot = { tree, assign: { ...d.assign, [a.id]: key } };
  // Part of the step that made the markup: Undo takes the markup and its new layer away.
  const h = historyOf(docId);
  if (!h) {
    void setState(docId, placed);
    return;
  }
  const before: Snapshot = { tree: d.tree, assign: d.assign };
  joinStep(() => {
    let after = placed;
    h.register(
      {
        execute: () => {
          void setState(docId, after);
        },
        undo: () => {
          const now = docMarkup(docId);
          after = { tree: now.tree, assign: now.assign };
          void setState(docId, before);
        },
      },
      'annotations',
    );
  });
}

/** Called once the plugin registry is up (DocumentHost); returns the unsubscribe. */
export function installMarkupLayers(registry: PluginRegistry): () => void {
  let cap: AnnotationCapability;
  try {
    cap = capability<AnnotationCapability>(registry, 'annotation');
  } catch {
    return () => undefined;
  }
  // A markup on a hidden or locked layer, or hidden with every comment (M16-06),
  // can't be picked up (selected, moved, changed).
  const plugin = registry.getPlugin('annotation') as unknown as {
    isAnnotationInteractive?: (a: PdfAnnotationObject, documentId: string) => boolean;
  } | null;
  if (plugin && typeof plugin.isAnnotationInteractive === 'function') {
    const interactive = plugin.isAnnotationInteractive.bind(plugin);
    plugin.isAnnotationInteractive = (a, doc) => interactive(a, doc) && !isOutOfReach(doc, a);
  }
  setMarkupLockSource(isMarkupLocked);
  const offEvents = cap.onAnnotationEvent((e) => {
    if (e.type === 'loaded') {
      const docId = e.documentId;
      // Markups back after a reload (Redo of an import) get their layers staged again.
      void ensureMarkupLayers(docId).then(() => {
        if (hasUnsent(docId)) void flush(docId);
      });
      return;
    }
    if (e.type !== 'create' || !e.committed || isReplaying()) return;
    // Undo brought it back (Undo of a delete or a cut): not a new item, and placing
    // it would be a new step that clears Redo.
    if (isLastStepUndone(e.documentId)) return;
    if (!documentStore.getState().docs[e.documentId]?.meta) return;
    placeNew(e.documentId, e.annotation);
  });
  // A closed document is forgotten.
  const offDocs = documentStore.subscribe((s, prev) => {
    if (s.docs === prev.docs) return;
    const gone = Object.keys(markupLayerStore.getState().docs).filter((id) => !(id in s.docs));
    if (gone.length === 0) return;
    for (const id of gone) {
      sent.delete(id);
      queues.delete(id);
      loading.delete(id);
    }
    markupLayerStore.setState((st) => ({
      docs: Object.fromEntries(Object.entries(st.docs).filter(([id]) => !gone.includes(id))),
    }));
  });
  return () => {
    offEvents();
    offDocs();
  };
}
