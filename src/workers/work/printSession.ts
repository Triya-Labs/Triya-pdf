// The Print dialog's session in the Work worker (D-97, ADR-039 Amendment 3
// decision 5, M16-08). While the dialog is open the flattened print copy is
// kept here: a change of paper, size or output rebuilds only the sheets; it is
// flattened again only when Print what, the layers or a page not yet
// flattened asks for it (the dialog prepares a new session then). The preview
// builds the one sheet shown; Print and Save as PDF build them all; Print as
// image keeps the sheet file open and draws it in bands.
import type { PdfiumNative } from '@embedpdf/engines/pdfium';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { RpcError } from '../../engine/errors';
import type { PdfReader } from '../../model/pdf/reader';
import type { ListRequest } from '../../model/print/commentList';
import type { Sheet } from '../../model/print/layout';
import type { FaceStore } from '../render/commentFonts/faces';
import { docPtrOf } from '../render/pdfium';
import { layoutList, type LaidList } from './commentList';
import type { WorkDocs } from './docs';
import {
  buildSheetPdf,
  flattenForSheets,
  openMem,
  readFlat,
  renderSheetRows,
  viewerCopy,
  type MemDoc,
  type PrintWhat,
} from './printSheets';
import type { JobSlice } from './scheduler';

/** Where a built sheet file goes. */
export type BuildTarget = 'file' | 'viewer' | 'pictures';

interface Session {
  what: PrintWhat;
  flat: Uint8Array<ArrayBuffer>;
  reader: PdfReader;
  password: string | undefined;
  /** Opened with an open password: the viewer frame gets a copy without it. */
  openPassword: boolean;
  /** The sheet file of Print as image, open while its bands are drawn. */
  pictures: MemDoc | null;
}

/** Laid-out comment lists kept at a time. */
const KEPT_LISTS = 4;

type Progress = (p: { done: number; total: number }) => void;

export class PrintSessions {
  private readonly sessions = new Map<string, Session>();
  /** The comment lists laid out last (M16-12): a sheet names one by its id. */
  private readonly lists = new Map<string, LaidList>();
  private seq = 0;

  private readonly mod: () => WrappedPdfiumModule;
  private readonly native: () => PdfiumNative;
  private readonly docs: WorkDocs;
  /** The shipped fonts tile labels are drawn with (M16-11). */
  private readonly faces: () => FaceStore;

  constructor(
    mod: () => WrappedPdfiumModule,
    native: () => PdfiumNative,
    docs: WorkDocs,
    faces: () => FaceStore,
  ) {
    this.mod = mod;
    this.native = native;
    this.docs = docs;
    this.faces = faces;
  }

  /**
   * Flattens `pages` of the print copy (the current revision, `piece` and
   * the layer `patch` appended) by `what` and keeps it. Progress counts pages.
   */
  async prepare(
    docId: string,
    piece: ArrayBuffer | null,
    patch: ((bytes: Uint8Array) => Promise<Uint8Array<ArrayBuffer>>) | undefined,
    what: PrintWhat,
    pages: readonly number[],
    slice: JobSlice,
    progress: Progress,
  ): Promise<string> {
    const mod = this.mod();
    const { candidateId } = await this.docs.openCandidate(docId, piece, patch);
    let flat: Uint8Array<ArrayBuffer>;
    try {
      flat = await flattenForSheets(
        mod,
        docPtrOf(this.native(), candidateId),
        pages,
        what,
        slice,
        progress,
      );
    } finally {
      await this.docs.closeCandidate(candidateId);
    }
    const password = this.docs.passwordOf(docId);
    const reader = await readFlat(flat, password);
    const printId = `print${String(++this.seq)}`;
    this.sessions.set(printId, {
      what,
      flat,
      reader,
      password,
      openPassword: this.docs.hasOpenPassword(docId),
      pictures: null,
    });
    return printId;
  }

  /**
   * Summarize comments (M16-12): shapes, wraps and paginates the comment list
   * for its paper and keeps it; the sheets of the list are then built and
   * previewed like any other. Only the last few are kept (one per change of
   * paper or pages in the dialog).
   */
  async summarize(req: ListRequest, slice: JobSlice): Promise<{ listId: string; sheets: number }> {
    const laid = await layoutList(this.faces(), req, () => slice.checkpoint());
    const listId = `list${String(++this.seq)}`;
    this.lists.set(listId, laid);
    while (this.lists.size > KEPT_LISTS) {
      const oldest = this.lists.keys().next().value;
      if (oldest === undefined) break;
      this.lists.delete(oldest);
    }
    return { listId, sheets: laid.sheets.length };
  }

  private get(printId: string): Session {
    const s = this.sessions.get(printId);
    if (!s) throw new RpcError('not-open', 'The print copy is not open');
    return s;
  }

  /** Sheet `sheet` as it prints, fitted in `width` × `height` pixels. */
  async preview(
    printId: string,
    sheet: Sheet,
    gray: boolean,
    label: string | null,
    width: number,
    height: number,
  ): Promise<ImageData> {
    const s = this.get(printId);
    const mod = this.mod();
    const bytes = await buildSheetPdf(mod, s.flat, [sheet], {
      gray,
      markupsOnly: s.what === 'only',
      labels: [label],
      faces: this.faces(),
      list: (id) => this.lists.get(id),
      password: s.password,
      reader: s.reader,
      raw: true,
    });
    const k = Math.max(0.01, Math.min(width / sheet.width, height / sheet.height));
    const m = openMem(mod, bytes, s.password ?? '');
    try {
      const rows = Math.max(1, Math.round(sheet.height * k));
      const r = renderSheetRows(mod, m.doc, 0, k, 0, rows);
      return new ImageData(r.data, r.width, r.height);
    } finally {
      m.close();
    }
  }

  /**
   * Builds every sheet. `file`: the compacted file with the document's own
   * security (Save as PDF). `viewer`: the same, without an open password
   * (the hidden viewer frame cannot ask for it). `pictures`: kept open here
   * for `band`; no bytes are returned. Progress counts sheets.
   */
  async build(
    printId: string,
    sheets: readonly Sheet[],
    gray: boolean,
    labels: readonly (string | null)[] | undefined,
    target: BuildTarget,
    slice: JobSlice,
    progress: Progress,
  ): Promise<Uint8Array<ArrayBuffer> | null> {
    const s = this.get(printId);
    const mod = this.mod();
    const bytes = await buildSheetPdf(
      mod,
      s.flat,
      sheets,
      {
        gray,
        markupsOnly: s.what === 'only',
        ...(labels ? { labels } : {}),
        faces: this.faces(),
        list: (id) => this.lists.get(id),
        password: s.password,
        reader: s.reader,
        raw: target === 'pictures',
      },
      () => slice.checkpoint(),
      progress,
    );
    if (target === 'pictures') {
      s.pictures?.close();
      s.pictures = null;
      s.pictures = openMem(mod, bytes, s.password ?? '');
      return null;
    }
    if (target === 'viewer' && s.openPassword) return viewerCopy(mod, bytes, s.password ?? '');
    return bytes;
  }

  /** Rows of a sheet of the open picture file (Print as image), RGBA. */
  band(printId: string, sheet: number, scale: number, top: number, rows: number) {
    const s = this.get(printId);
    if (!s.pictures) throw new RpcError('not-open', 'The sheets are not built');
    return renderSheetRows(this.mod(), s.pictures.doc, sheet, scale, top, rows);
  }

  release(printId: string): void {
    const s = this.sessions.get(printId);
    if (!s) return;
    s.pictures?.close();
    this.sessions.delete(printId);
  }
}
