// Place on Pages (M16-15, D-98, plan §15, Q21; ADR-039 Amendment 2 decision
// 5): one stamp on many pages as ONE undo step. The Work worker builds the
// objects on the document's current state (one drawing for the pages whose
// stamp reads the same, a wrapper and a standard Stamp per page), with
// progress and Cancel (rules 1, 2); the Render worker joins them
// (`pagesApply`, as any comment transfer: runTransfer). Each stamp's live
// values are filled for its own page (the sheet number and name differ by
// sheet); the box is taken on the page as shown (rotation and crop box).
//
// A design stamp's Triya data (design and values by /NM) is kept as a JSON
// v3 import keeps a stamp's (measure/importedData.ts) and staged with the
// page data, so the Properties pane can change a value later; the new stamps
// go on the layer new markups go to (D-81). Hidden comments are shown again
// first (M16-06).
import { uuidV4, type PdfAnnotationObject } from '@embedpdf/models';
import { recordError } from '../../../app/diagnostics';
import { documentStore } from '../../../app/store/documentStore';
import { isAbortError } from '../../../engine/errors';
import { msg, t } from '../../../i18n';
import type { PdfJson } from '../../../model/pdf/wire';
import type { StampDesign } from '../../../model/stamps/design';
import { spotOf, type Box, type Position, type Spot } from '../../../model/stamps/pagesPlace';
import { stampEntryToPdf } from '../../../model/stamps/triyaData';
import { cleanValues, liveValues, type Values } from '../../../model/stamps/values';
import type { StampSource } from '../../../workers/work/stampPages';
import { showForWork } from '../../annotate/hideAll/hideAll';
import { annotationCapability, annotationState } from '../../annotate/selection';
import { whenPresent } from '../../annotate/transfer/jsonV3Import';
import { announceTransfer } from '../../annotate/transfer/transferAnnounce';
import { placeAdded } from '../../layers/markupLayerStore';
import { setImportedStamps } from '../../measure/importedData';
import { stagePageData, stampOf } from '../../measure/pageData';
import { scalesLoaded } from '../../measure/scaleStore';
import { boxFromPoints, frameOf } from '../../measure/viewports';
import { pagesIdle, runTransfer, showPagesError } from '../../pages/pageOps';
import { profileStore, requestProfile } from '../../settings/profile/profileStore';
import { currentSheets } from '../../sheets/sheetStore';
import { hostStore, workClient } from '../../view/host';
import { FIRST_STAMP, stampByKey } from '../gallery/catalog';
import { galleryStore } from '../gallery/galleryStore';
import { loadMyStamps, myStampsStore } from '../my/myStampsStore';
import { loadSchemes } from '../schemes/schemeStore';
import { fixedValues, liveContext, placingValues, subjectFor, templateOf } from '../my/triyaStamp';
import { openPlaceOnPages, type PagesOpen } from './sourceStore';

/** What Place on Pages places, worked out from a stamp's key or a placed stamp. */
export interface PagesStamp {
  name: string;
  /** A design with its `{token}`s, or a picture. */
  template: StampDesign | null;
  picture: { data: ArrayBuffer; width: number; height: number } | null;
  /** A placed stamp's own values (kept on every page, but for the sheet's own). */
  values: Values | null;
  /** A placed stamp: its page, and its box as the reader sees it. */
  placed: { page: number; spot: Spot } | null;
}

function pageRotation(docId: string, page: number): number {
  const registry = hostStore.getState().registry;
  const p = registry?.getStore().getState().core.documents[docId]?.document?.pages[page];
  return (((p?.rotation ?? 0) % 4) + 4) % 4;
}

/** A placed stamp's box as the reader sees it on its page. */
function shownSpot(docId: string, a: PdfAnnotationObject): Spot {
  const f = frameOf(docId, a.pageIndex);
  const { origin: o, size } = a.rect;
  const rect: Box = boxFromPoints(docId, a.pageIndex, o, {
    x: o.x + size.width,
    y: o.y + size.height,
  });
  return spotOf(
    {
      crop: [f.originX, f.originY, f.originX + f.width, f.originY + f.height],
      rotate: pageRotation(docId, a.pageIndex) * 90,
    },
    rect,
  );
}

/** The stamp the dialog was opened for, or null when it is gone. */
export function pagesStampOf(docId: string, open: PagesOpen): PagesStamp | null {
  if ('key' in open) {
    const s = stampByKey(open.key);
    if (!s) return null;
    return s.picture
      ? {
          name: s.name,
          template: null,
          picture: s.picture,
          values: null,
          placed: null,
        }
      : { name: s.name, template: templateOf(s, docId), picture: null, values: null, placed: null };
  }
  const a = annotationCapability()?.forDocument(open.docId).getAnnotationById(open.annotId)?.object;
  const field = a ? stampOf(open.docId, a) : null;
  if (!a || !field) return null;
  return {
    name: subjectFor(field.template),
    template: field.template,
    picture: null,
    values: field.values,
    placed: { page: a.pageIndex, spot: shownSpot(open.docId, a) },
  };
}

/** A placed stamp of the document that Place on Pages can repeat (a Triya stamp). */
export const canPlaceOnPages = (docId: string, a: PdfAnnotationObject): boolean =>
  stampOf(docId, a) !== null;

/** The one selected stamp Place on Pages can repeat (its id), or null. */
export function pagesTarget(docId: string): string | null {
  const st = annotationState(docId);
  if (st?.selectedUids.length !== 1) return null;
  const a = st.byUid[st.selectedUids[0] ?? '']?.object;
  return a && canPlaceOnPages(docId, a) ? a.id : null;
}

/** Opens Place on Pages: for the selected stamp, else the stamp the Stamp tool has (or had last). */
export async function openPagesFor(docId: string): Promise<void> {
  const annotId = pagesTarget(docId);
  if (annotId) {
    openPlaceOnPages({ docId, annotId });
    return;
  }
  await Promise.all([loadMyStamps(), loadSchemes()]);
  const keys = [myStampsStore.getState().current, ...galleryStore.getState().recent];
  openPlaceOnPages({ key: keys.find((k) => stampByKey(k ?? null)) ?? FIRST_STAMP });
}

const SHEET_TOKENS = /\{\s*sheet(Name)?\s*\}/u;

/**
 * Places the stamp on `pages` (indexes). The number of pages stamped, or
 * null when nothing was placed (cancelled, refused, failed: said to the
 * person).
 */
export async function placeOnPages(
  docId: string,
  stamp: PagesStamp,
  pages: readonly number[],
  position: Position,
  answers: Values,
): Promise<number | null> {
  if (pages.length === 0) return null;
  try {
    await requestProfile();
    const template = stamp.template;
    let source: StampSource;
    const valuesOf: Values[] = [];
    if (template) {
      // The sheet's number and name (D-86) are read once per document version.
      if (SHEET_TOKENS.test(JSON.stringify(template)))
        await currentSheets(docId).catch(() => undefined);
      for (const page of pages) {
        const live = liveValues(template, liveContext(docId, page));
        valuesOf.push(
          cleanValues(
            template,
            stamp.values
              ? // A placed stamp's values as they are; only the sheet's own follow the page.
                { ...stamp.values, sheet: live['sheet'] ?? '', sheetName: live['sheetName'] ?? '' }
              : { ...placingValues(template, docId, page, answers), ...fixedValues(template) },
          ),
        );
      }
      source = { kind: 'design', template, values: valuesOf };
    } else if (stamp.picture) {
      source = { kind: 'picture', ...stamp.picture, name: stamp.name };
    } else return null;
    // A stamp placed is a comment made: hidden comments are shown again (M16-06, D-95).
    showForWork(docId);
    const ids = pages.map(() => uuidV4());
    const subject = template ? subjectFor(template) : stamp.name;
    const author = profileStore.getState().profile?.name ?? '';
    let placed: { id: string; page: number; rect: Box }[] = [];
    const ok = await runTransfer(docId, msg('stamps.pages.placing'), async (progress, onCancel) => {
      const job = workClient().run(
        'stampPages',
        { docId, job: { pages: [...pages], ids, source, position, subject, author } },
        { onProgress: progress },
      );
      onCancel(() => {
        job.cancel();
      });
      const r = await job.promise;
      placed = r.placed;
      return { objects: r.objects, firstNew: r.firstNew };
    });
    if (!ok || placed.length === 0) return null;
    const nms = placed.map((p) => p.id);
    await whenPresent(docId, nms);
    if (template) {
      // Their design and values, by /NM, ride the pages' Triya data from now on.
      const entries = new Map<string, PdfJson>();
      placed.forEach((p) => {
        const at = ids.indexOf(p.id);
        entries.set(p.id, stampEntryToPdf({ template, values: valuesOf[at] ?? {}, rect: p.rect }));
      });
      setImportedStamps(docId, entries);
      const scope = annotationCapability()?.forDocument(docId);
      if (scope)
        for (const page of new Set(placed.map((p) => p.page)))
          stagePageData(docId, page, () =>
            scope.getAnnotations({ pageIndex: page }).map((ta) => ta.object),
          );
    }
    await placeAdded(docId, nms, () => pagesIdle(docId).then(() => scalesLoaded(docId)));
    documentStore.getState().markDirty(docId);
    announceTransfer(docId, t('stamps.pages.done', { count: placed.length }));
    return placed.length;
  } catch (err) {
    if (isAbortError(err)) return null;
    recordError('stamps.pages', err);
    showPagesError(msg('stamps.pages.failed'));
    return null;
  }
}
