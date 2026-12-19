// Placing a Triya stamp (M16-13, D-98, plan §13; ADR-039 Amendment 2 route A).
// The My Stamp tool places the stamp picked last: a click at its natural size
// (centred on the click), a drag at the size dragged with its proportions
// kept, Enter at the centre of the current page; the tool stays on (M7-04).
// Its live values (date, time, reviewer, initials, company, file, sheet,
// document number and revision) are filled when it is placed, its blanks from
// the answers given before the first placing, and then fixed in the file.
//
// The stamp is a standard Stamp annotation: EmbedPDF creates it from a blank
// drawing, its `stamp` field (the design and the values) rides the create
// call, and the Render worker draws it (workers/render/stampAppearance.ts).
// Its words go to /Contents, its title to /Subj and, as one name, to /Name
// (a sticky key of the object layer: EmbedPDF writes /Custom). The design and
// values go into the page's Triya data (measure/pageData.ts), so the stamp
// stays one of ours after a save. Values changed later (the Properties pane)
// redraw it as one undo step, keeping the reader's top-left corner and scale.
import type { PluginRegistry } from '@embedpdf/core';
import {
  PdfAnnotationSubtype,
  uuidV4,
  type PdfAnnotationObject,
  type PdfStampAnnoObject,
  type Rect,
} from '@embedpdf/models';
import type {
  AnnotationCapability,
  AnnotationTool,
  HandlerFactory,
} from '@embedpdf/plugin-annotation';
import { recordError } from '../../../app/diagnostics';
import { appStore } from '../../../app/store/appStore';
import { documentStore } from '../../../app/store/documentStore';
import { setDrawnByUs } from '../../../engine/hostedEngine';
import { format, t } from '../../../i18n';
import { BLANK_STAMP_PDF } from '../../../model/measureCurve';
import { withStatusLine } from '../../../model/stamps/builtIn';
import { contentsOf, iconName, subjectOf, type StampDesign } from '../../../model/stamps/design';
import { filledOf, type StampField } from '../../../model/stamps/field';
import { boxAt, dragBox, onPage, redrawnBox, type Size } from '../../../model/stamps/place';
import {
  blanksOf,
  cleanValues,
  fill,
  liveValues,
  needsDocValues,
  type LiveContext,
  type Values,
} from '../../../model/stamps/values';
import { stagePageData, stampOf } from '../../measure/pageData';
import { annotationCapability } from '../../annotate/selection';
import { profileStore, requestProfile } from '../../settings/profile/profileStore';
import { currentSheets, sheetNamesOf } from '../../sheets/sheetStore';
import { capability, hostStore, renderEngine } from '../../view/host';
import { PICTURE_MIME } from '../../../model/stamps/picture';
import { stampByKey, type GalleryStamp } from '../gallery/catalog';
import { pictureUrl } from '../gallery/pictureUrl';
import { placeImage } from '../stampTools';
import { noteStampUsed } from '../gallery/galleryStore';
import { schemeStore } from '../schemes/schemeStore';
import { stampStore } from '../stampStore';
import { myStampsStore, type Placement } from './myStampsStore';

/** The My Stamp tool's id (also the plugin's tool id and interaction mode). */
export const TRIYA_STAMP_TOOL = 'triyaStamp' as const;

interface Pos {
  x: number;
  y: number;
}

// ------------------------------------------------------------------ values

/** What the live values come from on `page` of `docId` now. */
export function liveContext(docId: string, page: number): LiveContext {
  const p = profileStore.getState().profile;
  const sheet = sheetNamesOf(docId)?.[page];
  const info = stampStore.getState().docInfo[docId];
  return {
    now: new Date(),
    profile: p ? { name: p.name, initials: p.initials, company: p.company } : null,
    file: documentStore.getState().docs[docId]?.meta.name ?? '',
    sheet: { number: sheet?.number ?? '', title: sheet?.title ?? '' },
    docNo: info?.docNo ?? '',
    rev: info?.rev ?? '',
  };
}

/** Whether placing `design` asks something first (its blanks, the document's number or revision). */
export const asksFirst = (design: StampDesign): boolean =>
  blanksOf(design).length > 0 || needsDocValues(design);

/** The values a stamp is placed with: the live ones now, and the blanks' answers. */
export function placingValues(
  design: StampDesign,
  docId: string,
  page: number,
  answers: Values,
): Values {
  return cleanValues(design, { ...answers, ...liveValues(design, liveContext(docId, page)) });
}

// ------------------------------------------------------------------ sizes and boxes

/** Natural sizes (points) of filled designs, laid out in their fonts by the Render worker. */
export async function naturalSizes(designs: readonly StampDesign[]): Promise<(Size | null)[]> {
  const { sizes } = await renderEngine().rpc.call('stampSizes', { designs: [...designs] }).promise;
  return sizes;
}

function pageOf(docId: string, page: number): { size: Size; rotation: number } | null {
  const registry = hostStore.getState().registry;
  const p = registry?.getStore().getState().core.documents[docId]?.document?.pages[page];
  return p ? { size: p.size, rotation: ((p.rotation % 4) + 4) % 4 } : null;
}

// ------------------------------------------------------------------ placing

/** /Subj of a stamp of `template` (its title, else the words Date or Stamp). */
export const subjectFor = (template: StampDesign): string =>
  subjectOf(
    template,
    template.layout === 'date' ? t('stamps.my.subjectDate') : t('stamps.my.subjectStamp'),
  );

function annotationScope(docId: string) {
  return annotationCapability()?.forDocument(docId) ?? null;
}

/** The answers to use now for a stamp's blanks, or null when they must be asked first. */
function answersFor(stamp: GalleryStamp): Values | null {
  const s = myStampsStore.getState();
  if (!asksFirst(stamp.design)) return {};
  if (s.answers?.id === stamp.key) return s.answers.values;
  return null;
}

/**
 * The design a stamp is placed from. A review status stamp (D-23) carries the
 * document's number and revision only when the document has them, so it never
 * shows "Rev." alone.
 */
export function templateOf(stamp: GalleryStamp, docId: string): StampDesign {
  if (!stamp.design.status) return stamp.design;
  const info = stampStore.getState().docInfo[docId];
  return withStatusLine(stamp.design, {
    docNo: Boolean(info?.docNo.trim()),
    rev: Boolean(info?.rev.trim()),
  });
}

/** Values Triya PDF fixes itself: a status stamp's date in the UI's own date format (M3-14). */
export const fixedValues = (design: StampDesign): Values =>
  design.status ? { date: format.date(new Date()) } : {};

/**
 * Places a picture stamp (M16-15, ADR-039 Amendment 2 decision 7): a standard
 * Stamp whose appearance PDFium makes from the PNG, the JPG or the PDF page,
 * as Image Stamp always placed pictures; its name is its /Subj and /Contents.
 */
async function placePicture(
  docId: string,
  page: number,
  stamp: GalleryStamp,
  where: Placement,
): Promise<string | null> {
  const pg = pageOf(docId, page);
  const p = stamp.picture;
  if (!pg || !p) return null;
  // Upright as the page is read: across on a page turned a quarter, as the ghost shows.
  const size = onPage({ width: p.width, height: p.height }, pg.rotation);
  const rect =
    where === 'centre'
      ? boxAt({ x: pg.size.width / 2, y: pg.size.height / 2 }, size, pg.size)
      : 'box' in where
        ? where.box
        : boxAt(where.at, size, pg.size);
  return placeImage(
    docId,
    page,
    { data: p.data, mimeType: PICTURE_MIME[p.type], ...size },
    { subject: stamp.name, contents: stamp.name },
    undefined,
    rect,
  );
}

/**
 * Places the current My stamp on `page`. With blanks to ask (and no answers
 * kept), the blanks dialog opens first and places it when answered. Its id,
 * or null when nothing was placed (yet).
 */
export async function placeMyStamp(
  docId: string,
  page: number,
  where: Placement,
): Promise<string | null> {
  const { current } = myStampsStore.getState();
  const stamp = stampByKey(current);
  if (!stamp) return null;
  if (stamp.picture) return placePicture(docId, page, stamp, where);
  const answers = answersFor(stamp);
  if (!answers) {
    myStampsStore.setState({ blanks: { id: stamp.key, then: { docId, page, where } } });
    return null;
  }
  // Used once unless "for every stamp until I change tools" was ticked.
  if (!myStampsStore.getState().answers?.keep) myStampsStore.setState({ answers: null });
  const template = templateOf(stamp, docId);
  return placeDesign(docId, page, template, answers, where, fixedValues(template));
}

/**
 * Places the stamp `key` names with the answers kept for its blanks, asking
 * nothing (Place on Pages in M16-15, the test probe); its id.
 */
export async function placeStampByKey(
  docId: string,
  page: number,
  key: string,
  where: Placement,
): Promise<string | null> {
  const stamp = stampByKey(key);
  if (!stamp) return null;
  if (stamp.picture) return placePicture(docId, page, stamp, where);
  const template = templateOf(stamp, docId);
  return placeDesign(docId, page, template, stamp.blanks, where, fixedValues(template));
}

/** Places `template` filled with the live values and `answers` (one undo step); its id. */
export async function placeDesign(
  docId: string,
  page: number,
  template: StampDesign,
  answers: Values,
  where: Placement,
  fixed: Values = {},
): Promise<string | null> {
  const pg = pageOf(docId, page);
  const scope = annotationScope(docId);
  if (!pg || !scope) return null;
  await requestProfile();
  // The sheet's number and name (D-86) are read once per document version.
  if (/\{\s*sheet(Name)?\s*\}/u.test(JSON.stringify(template)))
    await currentSheets(docId).catch(() => undefined);
  const values = cleanValues(template, {
    ...placingValues(template, docId, page, answers),
    ...fixed,
  });
  const field: StampField = { template, values };
  const filled = filledOf(field);
  let natural: Size | null;
  try {
    [natural = null] = await naturalSizes([filled]);
  } catch (err) {
    recordError('stamps.size', err);
    natural = null;
  }
  if (!natural) return null;
  const size = onPage(natural, pg.rotation);
  const rect =
    where === 'centre'
      ? boxAt({ x: pg.size.width / 2, y: pg.size.height / 2 }, size, pg.size)
      : 'box' in where
        ? where.box
        : boxAt(where.at, size, pg.size);
  const id = uuidV4();
  const annot = {
    type: PdfAnnotationSubtype.STAMP,
    id,
    pageIndex: page,
    rect,
    contents: contentsOf(filled),
    subject: subjectFor(template),
    flags: ['print'],
    created: new Date(),
    stamp: field,
  } as unknown as PdfStampAnnoObject;
  scope.createAnnotation(page, annot, {
    data: BLANK_STAMP_PDF.slice().buffer,
    mimeType: 'application/pdf',
  } as never);
  return id;
}

/**
 * Changes a Triya stamp's values (the Properties pane, Q23): drawn again with
 * the reader's top-left corner and its scale kept, as one undo step.
 */
export async function setStampValues(docId: string, id: string, values: Values): Promise<boolean> {
  const scope = annotationScope(docId);
  const a = scope?.getAnnotationById(id)?.object;
  if (!scope || !a) return false;
  const was = stampOf(docId, a);
  const pg = pageOf(docId, a.pageIndex);
  if (!was || !pg) return false;
  const next: StampField = { template: was.template, values: cleanValues(was.template, values) };
  const before = filledOf(was);
  const after = filledOf(next);
  let sizes: (Size | null)[];
  try {
    sizes = await naturalSizes([before, after]);
  } catch (err) {
    recordError('stamps.size', err);
    return false;
  }
  const [b, n] = sizes;
  if (!b || !n) return false;
  // As it is now (it may have moved while the sizes were worked out).
  const now = scope.getAnnotationById(id)?.object ?? a;
  scope.updateAnnotation(now.pageIndex, id, {
    rect: redrawnBox(now.rect, b, n, pg.rotation),
    contents: contentsOf(after),
    stamp: next,
  } as Partial<PdfAnnotationObject>);
  return true;
}

// ------------------------------------------------------------------ the tool

/** The ghost: the current stamp drawn as a picture, its natural size. */
interface Ghost {
  id: string;
  url: string;
  size: Size;
  /** A picture stamp's own URL, kept with the stamp (never revoked here). */
  kept?: true;
}
let ghost: Ghost | null = null;
let ghostFor: Promise<Ghost | null> | null = null;

function dropGhost(): void {
  if (ghost && !ghost.kept) URL.revokeObjectURL(ghost.url);
  ghost = null;
  ghostFor = null;
}

/** The current stamp's ghost, drawn once per stamp (with today's values and the last answers). */
function currentGhost(docId: string, page: number): Promise<Ghost | null> {
  const stamp = stampByKey(myStampsStore.getState().current);
  if (!stamp) return Promise.resolve(null);
  if (ghost?.id === stamp.key) return Promise.resolve(ghost);
  if (stamp.picture) {
    const url = pictureUrl(stamp.picture);
    dropGhost();
    if (url)
      ghost = {
        id: stamp.key,
        url,
        size: { width: stamp.picture.width, height: stamp.picture.height },
        kept: true,
      };
    return Promise.resolve(ghost);
  }
  if (ghostFor) return ghostFor;
  const answers = myStampsStore.getState().answers?.values ?? stamp.blanks;
  const template = templateOf(stamp, docId);
  const filled = fill(template, {
    ...placingValues(template, docId, page, answers),
    ...fixedValues(template),
  });
  ghostFor = renderEngine()
    .rpc.call('stampPreview', { design: filled, scale: 2 })
    .promise.then((r) => {
      dropGhost();
      ghost = {
        id: stamp.key,
        url: URL.createObjectURL(new Blob([r.png], { type: 'image/png' })),
        size: { width: r.width, height: r.height },
      };
      return ghost;
    })
    .catch((err: unknown) => {
      recordError('stamps.ghost', err);
      return null;
    })
    .finally(() => {
      ghostFor = null;
    });
  return ghostFor;
}

/** A press moved this far (page points at 100 %) is a drag, not a click. */
const DRAG_MIN = 4;

function handlerFactory(): HandlerFactory<PdfAnnotationObject> {
  return {
    annotationType: PdfAnnotationSubtype.STAMP,
    create(context) {
      const { pageIndex, pageSize, onPreview } = context;
      const docId = documentStore.getState().activeId;
      const rotation = docId ? (pageOf(docId, pageIndex)?.rotation ?? 0) : 0;
      let start: Pos | null = null;
      let dragging = false;
      let last: Pos | null = null;
      const show = (box: Rect | null): void => {
        if (!box || !ghost) {
          onPreview(null);
          return;
        }
        // The plugin turns the picture by the page's own turn: its box is the picture's own.
        const c = { x: box.origin.x + box.size.width / 2, y: box.origin.y + box.size.height / 2 };
        const own = onPage(box.size, rotation);
        const rect = {
          origin: { x: c.x - own.width / 2, y: c.y - own.height / 2 },
          size: own,
        };
        onPreview({
          type: PdfAnnotationSubtype.STAMP,
          bounds: box,
          data: { rect, ghostUrl: ghost.url, pageRotation: rotation },
        });
      };
      const aspect = (): number => {
        const s = onPage(ghost?.size ?? { width: 3, height: 1 }, rotation);
        return s.width / Math.max(s.height, 1e-6);
      };
      const hover = (pos: Pos): void => {
        last = pos;
        if (!docId) return;
        if (ghost?.id === myStampsStore.getState().current) {
          show(boxAt(pos, onPage(ghost.size, rotation), pageSize));
          return;
        }
        void currentGhost(docId, pageIndex).then((g) => {
          if (g && last && !start) show(boxAt(last, onPage(g.size, rotation), pageSize));
        });
      };
      return {
        onHandlerActiveStart: () => {
          if (docId) void currentGhost(docId, pageIndex);
        },
        onHandlerActiveEnd: () => {
          onPreview(null);
        },
        onPointerDown: (pos: Pos, evt: { setPointerCapture?: () => void }) => {
          start = pos;
          dragging = false;
          evt.setPointerCapture?.();
        },
        onPointerMove: (pos: Pos) => {
          if (!start) {
            hover(pos);
            return;
          }
          const scale = Math.max(context.scale, 1e-6);
          if (!dragging && Math.hypot(pos.x - start.x, pos.y - start.y) * scale < DRAG_MIN) return;
          dragging = true;
          show(dragBox(start, pos, aspect(), pageSize));
        },
        onPointerUp: (pos: Pos, evt: { releasePointerCapture?: () => void }) => {
          evt.releasePointerCapture?.();
          const from = start;
          start = null;
          if (!from || !docId) return;
          const box = dragging ? dragBox(from, pos, aspect(), pageSize) : null;
          dragging = false;
          onPreview(null);
          void placeMyStamp(docId, pageIndex, box ? { box } : { at: from });
        },
        onPointerLeave: () => {
          if (!start) onPreview(null);
        },
      };
    },
  };
}

/**
 * Turns the tool on with the stamp `id` names (a My stamp, a built-in or a
 * status code: gallery/catalog.ts), asking its blanks first when it has any.
 */
export function pickMyStamp(id: string): void {
  const stamp = stampByKey(id);
  if (!stamp) return;
  noteStampUsed(id);
  const s = myStampsStore.getState();
  if (s.current !== id) dropGhost();
  myStampsStore.setState({
    current: id,
    // Answers belong to the stamp they were given for.
    answers: s.answers?.id === id ? s.answers : null,
  });
  if (asksFirst(stamp.design) && myStampsStore.getState().answers === null) {
    myStampsStore.setState({ blanks: { id, then: null } });
    return;
  }
  appStore.getState().setTool(TRIYA_STAMP_TOOL);
}

/** Enter on the page with the tool on: the stamp at the centre of the current page. */
export async function placeMyStampAtCentre(docId: string): Promise<void> {
  const page = documentStore.getState().docs[docId]?.view.page ?? 0;
  await placeMyStamp(docId, page, 'centre');
}

/** Whether `a` is a Triya stamp (drawn by the annotation tiles, never the plugin's picture). */
export const isTriyaStamp = (docId: string, a: PdfAnnotationObject): boolean =>
  a.type === PdfAnnotationSubtype.STAMP && stampOf(docId, a) !== null;

/** /Name staged per stamp (`doc/id` → name), so an unchanged one stages nothing. */
const named = new Map<string, string>();

async function stageName(docId: string, a: PdfAnnotationObject): Promise<void> {
  const st = stampOf(docId, a);
  if (!st) return;
  const name = iconName(subjectFor(st.template));
  const key = `${docId}/${a.id}`;
  if (named.get(key) === name) return;
  named.set(key, name);
  try {
    await renderEngine().rpc.call('stageObjects', {
      docId,
      target: { page: a.pageIndex, annot: a.id },
      set: { Name: { name } },
    }).promise;
    documentStore.getState().markDirty(docId);
  } catch (err) {
    named.delete(key);
    recordError('stamps.name', err);
  }
}

/** Called once the plugin registry is up (DocumentHost). */
export function installTriyaStamps(registry: PluginRegistry): () => void {
  let cap: AnnotationCapability;
  try {
    cap = capability<AnnotationCapability>(registry, 'annotation');
  } catch {
    return () => undefined;
  }
  cap.addTool({
    id: TRIYA_STAMP_TOOL,
    name: TRIYA_STAMP_TOOL,
    labelKey: `annotation.${TRIYA_STAMP_TOOL}`,
    categories: ['annotation', 'markup'],
    // Placed stamps keep EmbedPDF's own stamp tool for selection and resizing.
    matchScore: () => 0,
    interaction: {
      exclusive: false,
      cursor: 'copy',
      isDraggable: true,
      isResizable: true,
      lockAspectRatio: true,
    },
    defaults: { type: PdfAnnotationSubtype.STAMP },
    pointerHandler: handlerFactory(),
  } as unknown as AnnotationTool);
  // The annotation tiles draw Triya stamps, selected or not (ADR-039 Amendment 2 decision 8).
  setDrawnByUs('stamp', isTriyaStamp);
  const pageAnnots = (docId: string, page: number) => () =>
    cap
      .forDocument(docId)
      .getAnnotations({ pageIndex: page })
      .map((ta) => ta.object);
  const offEvents = cap.onAnnotationEvent((e) => {
    if (e.type !== 'create' && e.type !== 'update' && e.type !== 'delete') return;
    if ('committed' in e && e.committed) return;
    const a = e.annotation;
    if (a.type !== PdfAnnotationSubtype.STAMP || !isTriyaStamp(e.documentId, a)) return;
    // Its design and values ride the page's Triya data; its /Name is ours.
    stagePageData(e.documentId, a.pageIndex, pageAnnots(e.documentId, a.pageIndex));
    if (e.type !== 'delete') void stageName(e.documentId, a);
  });
  // Answers kept "until I change tools" end with the tool; the ghost too.
  const offTool = appStore.subscribe((s, prev) => {
    if (s.tool === prev.tool || prev.tool !== TRIYA_STAMP_TOOL) return;
    myStampsStore.setState({ answers: null });
    dropGhost();
  });
  const offStamps = myStampsStore.subscribe((s, prev) => {
    if (s.current !== prev.current || s.list !== prev.list) dropGhost();
  });
  // A status stamp follows the active scheme and the document's number and revision.
  const offSchemes = schemeStore.subscribe(dropGhost);
  const offInfo = stampStore.subscribe((s, prev) => {
    if (s.docInfo !== prev.docInfo) dropGhost();
  });
  return () => {
    offEvents();
    offTool();
    offStamps();
    offSchemes();
    offInfo();
    setDrawnByUs('stamp', null);
    dropGhost();
  };
}
