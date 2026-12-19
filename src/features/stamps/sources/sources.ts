// Stamps from other sources, and collection files (M16-15, D-98, plan §15,
// Q17, Q20; ADR-039 Amendment 2 decision 7).
//
//  - From File: a PNG, a JPG or one page of a PDF (a file that needs a
//    password or forbids copying is refused, rule 9; 20 MB at most).
//  - From Clipboard: the picture on the system clipboard (read on the click;
//    the browser may ask the person to allow it).
//  - From Page Area: an area dragged on the open page with the Snapshot
//    tool's rectangle (mouse or keyboard); needs the document's copy
//    permission (rule 9). The Work worker keeps a trimmed vector copy, or a
//    picture at 300 dpi.
//
// Each gets a name and lands in My stamps on this device. The main thread
// reads only a file's first bytes; decoding, copying pages and reading or
// writing a collection file happen in the Work worker (rule 1). A collection
// is read as data only and checked field by field (rule 4); nothing leaves
// the device.
import { getImageMetadata, type Rect } from '@embedpdf/models';
import { recordError } from '../../../app/diagnostics';
import { metaCan } from '../../../app/store/capabilities';
import { documentStore } from '../../../app/store/documentStore';
import { msg, t, type MessageKey } from '../../../i18n';
import { fitWithin, IMAGE_STAMP_MAX, IMAGE_STAMP_MAX_BYTES } from '../../../model/stamp';
import {
  COLLECTION_MAX_BYTES,
  cleanStampName,
  collectionFileName,
  uniqueStampName,
  type CollectionStamp,
} from '../../../model/stamps/myStamps';
import { sniffPicture, withoutThumb, type StampPicture } from '../../../model/stamps/picture';
import { downloadBytes } from '../../../storage/fileAccess';
import type { SourceProblem } from '../../../workers/work/stampSource';
import { preparePastedImage, readClipboardImage } from '../../annotate/transfer/pasteImage';
import { boxFromPoints } from '../../measure/viewports';
import { syncLive } from '../../pages/pageOps';
import { showStatusToast, takeArea } from '../../snapshot/snapshot';
import { workClient } from '../../view/host';
import { SET_NAMES, BUILT_IN_SETS } from '../../../model/stamps/builtIn';
import {
  catalog,
  importedSetId,
  MY_SET,
  type GallerySet,
  type GalleryStamp,
} from '../gallery/catalog';
import { closePalette, openPalette } from '../gallery/galleryStore';
import {
  importedSets,
  importStampSet,
  loadMyStamps,
  myStampsStore,
  savePictureStamp,
} from '../my/myStampsStore';
import { pickMyStamp } from '../my/triyaStamp';
import { noteSource, selectInPalette, sourceStore } from './sourceStore';

const PROBLEMS: Record<SourceProblem | 'tooLarge' | 'unsupported', MessageKey> = {
  tooLarge: msg('stamps.error.tooLarge'),
  unsupported: msg('stamps.error.unsupported'),
  pdfLocked: msg('stamps.error.pdfLocked'),
  pdfNoCopy: msg('stamps.error.pdfNoCopy'),
  pdfBroken: msg('stamps.error.pdfBroken'),
};

/** How long the Work worker's copy of a document is waited for. */
const WORK_COPY_WAIT_MS = 15_000;

/** A file's name without its extension, as a stamp's first name. */
const baseName = (file: string): string => file.replace(/\.[^.]+$/u, '').trim();

// ------------------------------------------------------------------ From File

/** Opens the From File dialog (also what Image Stamp in Tell Me opens). */
export function openFromFile(): void {
  sourceStore.setState({
    naming: { from: 'file', picture: null, name: '' },
    problem: null,
    busy: false,
  });
}

async function pdfPage(
  data: ArrayBuffer,
  page: number,
): Promise<{ picture: StampPicture; pages: number } | { problem: MessageKey }> {
  // A structured copy goes to the worker: the file stays here for another page.
  const r = await workClient().run('stampSource', { file: { data, page } }).promise;
  if (!r.source) return { problem: PROBLEMS[r.problem ?? 'pdfBroken'] };
  const size = fitWithin(r.source, IMAGE_STAMP_MAX);
  return { picture: { ...r.source, ...size }, pages: r.pages };
}

/** The chosen file read as the dialog's picture, or its problem shown. */
export async function readSourceFile(file: File): Promise<void> {
  const fail = (problem: MessageKey): void => {
    sourceStore.setState({ busy: false, problem });
  };
  if (file.size > IMAGE_STAMP_MAX_BYTES) {
    fail(PROBLEMS.tooLarge);
    return;
  }
  sourceStore.setState({ busy: true, problem: null });
  try {
    const data = await file.arrayBuffer();
    const type = sniffPicture(new Uint8Array(data, 0, Math.min(data.byteLength, 1024)));
    const name = cleanStampName(baseName(file.name)) || t('stamps.source.defaultName');
    if (type === 'pdf') {
      const r = await pdfPage(data, 0);
      if ('problem' in r) {
        fail(r.problem);
        return;
      }
      sourceStore.setState({
        busy: false,
        naming: {
          from: 'file',
          picture: r.picture,
          name,
          ...(r.pages > 1 ? { pdf: { data, pages: r.pages, page: 0 } } : {}),
        },
      });
      return;
    }
    const meta = type ? getImageMetadata(data) : null;
    if (!type || (meta?.mimeType !== 'image/png' && meta?.mimeType !== 'image/jpeg')) {
      fail(PROBLEMS.unsupported);
      return;
    }
    const size = fitWithin({ width: meta.width, height: meta.height }, IMAGE_STAMP_MAX);
    sourceStore.setState({
      busy: false,
      naming: { from: 'file', picture: { type, data, ...size }, name },
    });
  } catch (err) {
    recordError('stamps.source', err);
    fail(PROBLEMS.pdfBroken);
  }
}

/** Another page of the chosen PDF (1-based, as typed). */
export async function chooseSourcePage(page: number): Promise<void> {
  const n = sourceStore.getState().naming;
  if (!n?.pdf) return;
  const at = Math.min(Math.max(1, Math.round(page)), n.pdf.pages) - 1;
  if (at === n.pdf.page) return;
  sourceStore.setState({ busy: true, problem: null });
  try {
    const r = await pdfPage(n.pdf.data, at);
    const now = sourceStore.getState().naming;
    if (!now?.pdf) return;
    if ('problem' in r) sourceStore.setState({ busy: false, problem: r.problem });
    else
      sourceStore.setState({
        busy: false,
        naming: { ...now, picture: r.picture, pdf: { ...now.pdf, page: at } },
      });
  } catch (err) {
    recordError('stamps.source', err);
    sourceStore.setState({ busy: false, problem: PROBLEMS.pdfBroken });
  }
}

// ------------------------------------------------------------------ From Clipboard

/** The picture on the system clipboard, named and kept. False: there was none (said in the palette). */
export async function fromClipboard(): Promise<boolean> {
  const read = await readClipboardImage();
  if ('refused' in read) {
    noteSource(t('stamps.source.clipboardRefused'));
    return false;
  }
  if (!read.image) {
    noteSource(t('stamps.source.clipboardEmpty'));
    return false;
  }
  const img = await preparePastedImage(read.image);
  if ('problem' in img) {
    noteSource(t(img.problem));
    return false;
  }
  const size = fitWithin(img, IMAGE_STAMP_MAX);
  sourceStore.setState({
    busy: false,
    problem: null,
    naming: {
      from: 'clipboard',
      picture: { type: img.mimeType === 'image/png' ? 'png' : 'jpeg', data: img.data, ...size },
      name: t('stamps.source.clipboardName'),
    },
  });
  return true;
}

// ------------------------------------------------------------------ From Page Area

/** Why an area of the document can't become a stamp (null: it can; rule 9). */
export function pageAreaBlocked(docId: string | null): MessageKey | null {
  const d = docId ? documentStore.getState().docs[docId] : undefined;
  if (!d) return msg('stamps.source.areaNoDocument');
  if (!metaCan(d.meta, 'copy')) return msg('stamps.source.areaRestricted');
  return null;
}

async function areaTaken(docId: string, page: number, rect: Rect): Promise<void> {
  const blocked = pageAreaBlocked(docId);
  if (blocked) {
    showStatusToast(docId, t(blocked), false);
    return;
  }
  const box = boxFromPoints(docId, page, rect.origin, {
    x: rect.origin.x + rect.size.width,
    y: rect.origin.y + rect.size.height,
  });
  sourceStore.setState({
    busy: true,
    problem: null,
    naming: { from: 'area', picture: null, name: t('stamps.source.areaName') },
  });
  try {
    await workClient().whenAdded(docId, WORK_COPY_WAIT_MS);
    // The area as the page is now, unsaved changes included.
    await syncLive(docId);
    const r = await workClient().run('stampSource', { area: { docId, page, box } }).promise;
    const now = sourceStore.getState().naming;
    if (now?.from !== 'area') return; // the dialog was closed meanwhile
    if (!r.source) throw new Error('no area');
    sourceStore.setState({ busy: false, naming: { ...now, picture: r.source } });
  } catch (err) {
    recordError('stamps.area', err);
    const denied = (err as { code?: string }).code?.startsWith('permission-denied');
    sourceStore.setState({
      busy: false,
      problem: denied ? msg('stamps.source.areaRestricted') : msg('stamps.source.areaFailed'),
    });
  }
}

/** Starts From Page Area: the palette closes and the next area dragged on a page is taken. */
export function fromPageArea(): boolean {
  const docId = documentStore.getState().activeId;
  const blocked = pageAreaBlocked(docId);
  if (blocked || !docId) {
    noteSource(t(blocked ?? msg('stamps.source.areaNoDocument')));
    return false;
  }
  closePalette();
  takeArea(docId, (d, page, rect) => {
    void areaTaken(d, page, rect);
  });
  showStatusToast(docId, t('stamps.source.areaHint'), true);
  return true;
}

// ------------------------------------------------------------------ keeping it

export function closeNaming(): void {
  sourceStore.setState({ naming: null, busy: false, problem: null });
}

/**
 * Keeps the named picture in My stamps; with `place`, the Stamp tool then
 * places it, else the palette shows it selected. False when it could not be
 * kept (the dialog says why).
 */
export async function saveNamed(name: string, place: boolean): Promise<boolean> {
  const n = sourceStore.getState().naming;
  if (!n?.picture) return false;
  const clean = cleanStampName(name);
  if (!clean) {
    sourceStore.setState({ problem: msg('stamps.maker.error.name') });
    return false;
  }
  const id = await savePictureStamp(n.picture, clean);
  if (!id) {
    sourceStore.setState({ problem: msg('stamps.maker.error.save') });
    return false;
  }
  closeNaming();
  if (place) {
    closePalette();
    pickMyStamp(id);
  } else {
    openPalette(MY_SET);
    selectInPalette(id);
    noteSource(t('stamps.source.kept', { name: clean }));
  }
  return true;
}

// ------------------------------------------------------------------ collections

const collectionStamp = (s: GalleryStamp): CollectionStamp => {
  if (s.picture) return { name: s.name, picture: withoutThumb(s.picture) };
  const design = { ...s.design };
  // A status stamp exported is a plain stamp: the scheme is not part of a collection.
  delete design.status;
  return { name: s.name, design };
};

/** Saves `stamps` as `name.triya-stamps.json` (a download); false when it failed. */
export async function exportCollection(
  name: string,
  stamps: readonly GalleryStamp[],
): Promise<boolean> {
  if (stamps.length === 0) return false;
  try {
    const { data } = await workClient().run('stampCollectionBuild', {
      name,
      stamps: stamps.map(collectionStamp),
    }).promise;
    downloadBytes(new Blob([data], { type: 'application/json' }), collectionFileName(name));
    return true;
  } catch (err) {
    recordError('stamps.export', err);
    return false;
  }
}

/** The names sets go by now (My stamps, the imported, the built-in, Review status). */
function setNames(sets: readonly GallerySet[]): string[] {
  return [
    ...sets.map((s) => s.name),
    ...importedSets(myStampsStore.getState().list),
    ...BUILT_IN_SETS.map((s) => t(SET_NAMES[s])),
  ];
}

/**
 * Reads a collection file and adds it as a set of its own, named as the file
 * says (a name in use gets a number). A PDF picture is opened once more to
 * check it and draw its small PNG. The palette says what happened.
 */
export async function importCollectionFile(file: File): Promise<boolean> {
  const fail = (key: MessageKey): false => {
    noteSource(t(key));
    return false;
  };
  if (file.size > COLLECTION_MAX_BYTES) return fail(msg('stamps.collection.tooLarge'));
  try {
    await loadMyStamps();
    const data = await file.arrayBuffer();
    const r = await workClient().run('stampCollectionRead', { data }, { transfer: [data] }).promise;
    if (!r.collection) {
      return fail(
        r.problem === 'version'
          ? msg('stamps.collection.version')
          : r.problem === 'empty'
            ? msg('stamps.collection.empty')
            : r.problem === 'tooLarge'
              ? msg('stamps.collection.tooLarge')
              : msg('stamps.collection.notCollection'),
      );
    }
    let skipped = r.collection.skipped;
    const stamps: CollectionStamp[] = [];
    for (const s of r.collection.stamps) {
      if (s.picture?.type !== 'pdf') {
        stamps.push(s);
        continue;
      }
      // A PDF picture is a file like any other: checked and copied as From File does.
      const page = await pdfPage(s.picture.data, 0).catch(() => null);
      if (page && 'picture' in page)
        stamps.push({
          name: s.name,
          picture: { ...page.picture, width: s.picture.width, height: s.picture.height },
        });
      else skipped++;
    }
    if (stamps.length === 0) return fail(msg('stamps.collection.empty'));
    const wanted =
      r.collection.name || cleanStampName(baseName(file.name.replace(/\.triya-stamps$/iu, '')));
    const set = uniqueStampName(wanted || t('stamps.collection.defaultName'), setNames(catalog()));
    const kept = await importStampSet(set, stamps);
    if (kept === 0) return fail(msg('stamps.collection.full'));
    skipped += stamps.length - kept;
    openPalette(importedSetId(set));
    noteSource(
      skipped > 0
        ? t('stamps.collection.importedSome', { count: kept, set, skipped })
        : t('stamps.collection.imported', { count: kept, set }),
    );
    return true;
  } catch (err) {
    recordError('stamps.import', err);
    return fail(msg('stamps.collection.notCollection'));
  }
}
