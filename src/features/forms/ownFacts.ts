// What the Work worker reads of a document's Button, Image and Signature
// fields (M16-09, D-96): their kind (an Image field is a push button with the
// pick-a-picture marker), label, look, action and tooltip. The annotation
// plugin knows these widgets only as push buttons and signature fields, so the
// Form layer, Field Properties and the design tools ask here. Read from the
// Work worker's copy brought up to date first; marked stale when fields or
// pages change (formStore's caches) and read again by whoever shows them, the
// stale facts showing meanwhile so Field Properties stays put. The same read
// brings the document's Date fields (M16-10): text fields whose two marker
// scripts give a date format, for the Form layer's date control and Field
// Properties.
import type { PdfWidgetAnnoObject } from '@embedpdf/models';
import { useEffect } from 'react';
import { createStore, useStore } from 'zustand';
import { documentStore } from '../../app/store/documentStore';
import type { DateFieldFacts, OwnFieldFacts } from '../../model/formFields/own';
import { syncLive } from '../pages/pageOps';
import { workClient } from '../view/host';

interface OwnFactsState {
  /** By document, as last read (stale once `version` moves past `readAt`). */
  facts: Record<string, OwnFieldFacts[]>;
  /** The Date fields read with them (M16-10). */
  dates: Record<string, DateFieldFacts[]>;
  /** Bumped when a document's fields may have changed. */
  version: Record<string, number>;
  /** The version each document's facts were read at. */
  readAt: Record<string, number>;
  /**
   * The field Field Properties shows while its change reloads the page's
   * annotations (the selection is empty until it is selected again), so the
   * pane, its focus and what is being typed stay.
   */
  held: { docId: string; widget: PdfWidgetAnnoObject } | null;
}

export const ownFactsStore = createStore<OwnFactsState>()(() => ({
  facts: {},
  dates: {},
  version: {},
  readAt: {},
  held: null,
}));

const WORK_COPY_WAIT_MS = 10_000;
const loads = new Map<string, Promise<OwnFieldFacts[]>>();

const without = <T>(rec: Record<string, T>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(rec).filter(([k]) => k !== key));

const versionOf = (docId: string): number => ownFactsStore.getState().version[docId] ?? 0;

/** The document's Button, Image and Signature fields (read once, until they change). */
export function ownFieldsOf(docId: string): Promise<OwnFieldFacts[]> {
  const have = ownFactsStore.getState().facts[docId];
  if (have && !isStale(docId)) return Promise.resolve(have);
  const running = loads.get(docId);
  if (running) return running;
  const version = versionOf(docId);
  const p = workClient()
    .whenAdded(docId, WORK_COPY_WAIT_MS)
    .then(() => syncLive(docId).catch(() => undefined))
    .then(() => workClient().run('ownFields', { docId }).promise)
    .then(({ fields, dates }) => {
      if (documentStore.getState().docs[docId] && versionOf(docId) === version)
        ownFactsStore.setState((s) => ({
          facts: { ...s.facts, [docId]: fields },
          dates: { ...s.dates, [docId]: dates },
          readAt: { ...s.readAt, [docId]: version },
        }));
      return fields;
    })
    .finally(() => {
      if (loads.get(docId) === p) loads.delete(docId);
    });
  loads.set(docId, p);
  return p;
}

const isStale = (docId: string): boolean => {
  const s = ownFactsStore.getState();
  return (s.readAt[docId] ?? -1) !== (s.version[docId] ?? 0);
};

/** Fields were made, changed or deleted, or pages changed: read again when next shown. */
export function dropOwnFields(docId: string): void {
  loads.delete(docId);
  ownFactsStore.setState((s) => ({
    version: { ...s.version, [docId]: (s.version[docId] ?? 0) + 1 },
  }));
}

/** Field Properties keeps showing `widget` until it is selected again (see `held`). */
export function holdField(docId: string, widget: PdfWidgetAnnoObject): void {
  ownFactsStore.setState({ held: { docId, widget } });
}

export function releaseField(id: string): void {
  if (ownFactsStore.getState().held?.widget.id === id) releaseHeld();
}

export function releaseHeld(): void {
  ownFactsStore.setState({ held: null });
}

/** The facts as they are now, perhaps stale (undefined: not read yet). */
export const ownFactsNow = (docId: string): OwnFieldFacts[] | undefined =>
  ownFactsStore.getState().facts[docId];

/** One field's facts by its annotation id. */
export const ownFactOf = (docId: string, id: string): OwnFieldFacts | undefined =>
  ownFactsNow(docId)?.find((f) => f.id === id);

/** Whether a text field is a Date field, as last read (M16-10). */
export const isDateField = (docId: string, id: string): boolean =>
  ownFactsStore.getState().dates[docId]?.some((d) => d.id === id) ?? false;

/** Whether an annotation id is an Image field in any open document's facts. */
export function isImageField(id: string): boolean {
  for (const list of Object.values(ownFactsStore.getState().facts))
    if (list.some((f) => f.id === id && f.kind === 'image')) return true;
  return false;
}

/**
 * The document's facts, read when `enabled` and not read yet or stale (null
 * until first read; the stale ones show until the new ones are in).
 */
export function useOwnFields(docId: string, enabled = true): OwnFieldFacts[] | null {
  const facts = useStore(ownFactsStore, (s) => s.facts[docId] ?? null);
  const version = useStore(ownFactsStore, (s) => s.version[docId] ?? 0);
  const readAt = useStore(ownFactsStore, (s) => s.readAt[docId] ?? -1);
  useEffect(() => {
    if (enabled && (!facts || readAt !== version)) ownFieldsOf(docId).catch(() => undefined);
  }, [docId, enabled, facts, version, readAt]);
  return facts;
}

/** The document's Date fields, read with the others (null until first read). */
export function useDateFields(docId: string, enabled = true): DateFieldFacts[] | null {
  useOwnFields(docId, enabled);
  return useStore(ownFactsStore, (s) => s.dates[docId] ?? null);
}

documentStore.subscribe((s, prev) => {
  if (s.docs === prev.docs) return;
  for (const id of Object.keys(prev.docs))
    if (!(id in s.docs)) {
      loads.delete(id);
      ownFactsStore.setState((st) => ({
        facts: without(st.facts, id),
        dates: without(st.dates, id),
        readAt: without(st.readAt, id),
        held: st.held?.docId === id ? null : st.held,
      }));
    }
});
