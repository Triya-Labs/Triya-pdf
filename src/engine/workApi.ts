// Work worker API (ARCHITECTURE §3.1, D-10): PDFium #2 with a read-only copy of
// each document. M1 uses it for save verification (M1-21); M2 adds search.
import type { PdfAnnotationObject, PageTextSlice, PdfPageGeometry } from '@embedpdf/models';
import type { DocDigest } from '../workers/render/save/digest';
import type { AttachmentInfo, AttachmentRef } from '../workers/work/attachments';
import type { FormFacts } from '../model/formFacts';
import type { DateFieldFacts, OwnFieldFacts, OwnFieldOp } from '../model/formFields/own';
import type { CombineOptions, FieldRename } from '../model/combine';
import type { SourceFacts } from '../workers/work/combineSources';
import type { ImagePageSize } from '../model/imagePages';
import type { PageVp } from '../workers/work/viewports';
import type { ListRequest } from '../model/print/commentList';
import type { Sheet } from '../model/print/layout';
import type { BuildTarget } from '../workers/work/printSession';
import type { PrintWhat } from '../workers/work/printSheets';
import type { StampPagesJob, StampedPage } from '../workers/work/stampPages';
import type { PictureSource, SourceProblem } from '../workers/work/stampSource';
import type {
  CollectionProblem,
  CollectionRead,
  CollectionStamp,
} from '../model/stamps/myStamps';
import type { LayerList } from '../model/ocg';
import type { LayerStates } from '../workers/shared/layerCopy';
import type { VectorOverlayRequest, VectorOverlayStats } from '../workers/work/vectorOverlay';
import type {
  ComparisonContents,
  CompareFileRequest,
  CompareFileResult,
} from '../workers/work/comparisonFile/jobs';
import type { Detected } from '../workers/work/comparisonFile/read';
import type { DocProperties } from '../workers/work/properties';
import type { SignatureInfo } from '../workers/work/signatures';
import type {
  ExtraHit,
  ExtrasRequest,
  HitRect,
  SearchBatch,
  SearchRequest,
  SearchSummary,
} from '../workers/work/search';
import type { Hit, SearchOptions } from '../workers/work/searchCore';
import type { VerifyResult } from '../workers/work/verifySave';
import type { SecurityCheck, SecurityVerifyResult } from '../workers/work/verifySecurity';
import type { GridIndex } from '../model/snapIndex';
import type { SnapshotRegion } from '../workers/work/crs';
import type { WorkbookSpec } from '../workers/work/crsWorkbook';
import type { MeasureBookSpec, PictureRegion } from '../model/measureExport';
import type { TemplateFillSpec } from '../workers/work/crsTemplate/fill';
import type { TemplateInspection, TemplateProbe } from '../workers/work/crsTemplate/inspect';
import type { PreviewRequest, SheetPreview } from '../workers/work/crsTemplate/preview';
import type { TemplateShot } from '../workers/work/crsTemplate/job';
import type { CrsTemplate, StatusWord } from '../model/crs/template';
import type { TemplateFileRead } from '../model/crs/templateFile';
import type { ExtractOptions } from '../workers/work/extract';
import type {
  SourceSummary,
  TransferCounts,
  TransferName,
  TransferObject,
  TransferSource,
  TransferSpec,
} from '../workers/work/transferJobs';
import type { TableData, TableGrid } from '../model/tableGrid';
import type {
  ClipItem,
  OutlineEdit,
  OutlineExpect,
  OutlineItem,
  OutlinePath,
} from '../model/outline';
import type { PageOcr } from '../model/ocr/types';
import type { LayerResult } from '../workers/work/ocrLayer';
import type { RedactProgress, SkipStep } from '../workers/work/redact/apply';
import type { RecutReport } from '../workers/work/redact/pathRecut';
import type { Leak } from '../workers/work/redact/verify';
import type { PageTables } from '../workers/work/tables/detect';
import type { TemplateRequest } from '../workers/work/template';
import type { PageBox, SheetName, Size } from '../model/sheetNames';
import type { BoxRead } from '../workers/work/sheetNames';
import type { MarkKind, MarkSet } from '../model/pageMarks';
import type { MarkWords } from '../workers/work/pageMarks';
import type { ImportZ, LayerChoice, Size as PointSize, Tint } from '../model/importLayer';
import type { PlacedImport } from '../workers/work/importLayer';
import type { Placement } from '../workers/work/pageContent/placement';
import type { LinkCheck } from '../workers/work/linkCheck';
import type { PageAddresses } from '../workers/work/linkAddresses';
import type { TableExportResult, TableFormat, TablePackaging } from '../workers/work/tables/job';
import type {
  Affine,
  PageFrame,
  PageSignature,
  PageText,
  RasterBand,
} from '../model/compare/material';
import type { MethodSpec } from './protocol';

export type WorkPriority = 'interactive' | 'save-verify' | 'geometry' | 'compare' | 'background';

export interface WorkApi {
  init: MethodSpec<{ wasmUrl: string }, { ms: number; wasmBytes: number }>;
  /** `original` is transferred (the worker keeps it); `tail` is the incremental tail so far. */
  open: MethodSpec<
    {
      docId: string;
      original: ArrayBuffer;
      tail?: ArrayBuffer;
      password?: string;
      /** Owner password given in this session: the copy is unlocked after every (re)load. */
      ownerPassword?: string;
    },
    { pageCount: number; wasmBytes: number }
  >;
  /** Owner-password unlock of the kept copy (§7.12, ADR-013 decision 3). */
  unlock: MethodSpec<{ docId: string; ownerPassword: string }, { unlocked: boolean }>;
  /** Replaces the document's tail (bytes appended since the original). Applied lazily (ADR-001 B11). */
  refresh: MethodSpec<{ docId: string; tail: ArrayBuffer }, { pending: boolean }>;
  /**
   * Unsaved changes the jobs must see (M4-09 page operations): a section after
   * the saved tail, dropped when a save is appended. Drops the document's
   * search, snap-geometry and Oxide caches (pages may have moved).
   */
  setLive: MethodSpec<{ docId: string; live: ArrayBuffer | null }, null>;
  /**
   * Extract Pages (M4-11; Combine Files has its own method, M15-09): a new, unencrypted document from pages
   * of open documents (their Work copies, unsaved changes included) and of
   * picked files, in order; `outline`: one bookmark per part (merge). Refused
   * for an encrypted source without full access (M4-Q2).
   */
  assemble: MethodSpec<
    {
      parts: (
        | { docId: string; pages: number[]; title: string }
        | { bytes: ArrayBuffer; password?: string; pages: number[]; title: string }
      )[];
      outline: boolean;
    },
    { bytes: ArrayBuffer },
    { done: number; total: number }
  >;
  /**
   * Combine Files (M15-09, D-84): opens a PDF file or an image (one page) and
   * keeps it while the dialog is open, under `key`. Refused with `pdfium:4`
   * when it needs a password (or the password is wrong).
   */
  combineSource: MethodSpec<
    { key: string; bytes: ArrayBuffer; password?: string; image?: boolean },
    SourceFacts
  >;
  /** An open document's top-level form field names (Combine Files' rename list). */
  combineFields: MethodSpec<{ docId: string }, { fields: string[] }>;
  /** Thumbnails `height` pixels high of an open document's or a kept source's pages. */
  combineThumbs: MethodSpec<
    { docId?: string; key?: string; pages: number[]; height: number },
    { thumbs: { page: number; bitmap: ImageBitmap }[] }
  >;
  /** Closes kept sources (the dialog closed). */
  combineRelease: MethodSpec<{ keys: string[] }, null>;
  /**
   * Combine Files (M15-09, D-84): a new, unencrypted document from pages of
   * open documents (their Work copies, unsaved changes included) and kept
   * sources, in order. Refused for a source without full access (M4-Q2).
   */
  combine: MethodSpec<
    {
      parts: (({ docId: string } | { key: string }) & { pages: number[]; title: string })[];
      options: CombineOptions;
    },
    { bytes: ArrayBuffer; renamed: FieldRename[] },
    { done: number; total: number }
  >;
  /**
   * Split Document (M11-08·O7, D-55): one new, unencrypted document per part
   * of the Work copy (unsaved changes included); `zip` one archive of the
   * files, `folder` the files for writing into a folder. Refused without full
   * access (M4-Q2), as Extract Pages. Cancellable between slices.
   */
  split: MethodSpec<
    {
      docId: string;
      parts: { pages: number[]; name: string }[];
      packaging: 'zip' | 'folder';
    },
    { blob?: Blob; files?: { path: string; blob: Blob }[] },
    { done: number; total: number }
  >;
  /**
   * Create Blank PDF (M10-08·O4, D-49): a new, unencrypted document of `count`
   * empty pages of `width` × `height` points, or of `sizes` (one per page, a
   * comparison's notes, M12-12). Refused outside the dialog's limits.
   */
  createBlank: MethodSpec<
    {
      width: number;
      height: number;
      count: number;
      sizes?: readonly { width: number; height: number }[];
      /**
       * An engineering template drawn on every page (M15-13, D-87): grids,
       * engineering paper, an isometric grid or a sketch sheet with a title
       * block of form fields. Not with `sizes`.
       */
      template?: TemplateRequest;
    },
    { bytes: ArrayBuffer },
    { done: number; total: number }
  >;
  /**
   * Images to PDF (M11-08·O8, D-55): a new, unencrypted document with one JPG
   * or PNG per page (`fit`: the image's size; A4 or Letter turned to match
   * each image). An image that can't be read rejects with
   * `images-unreadable:<index>`.
   */
  imagesToPdf: MethodSpec<
    { images: ArrayBuffer[]; size: ImagePageSize; margin: boolean },
    { bytes: ArrayBuffer },
    { done: number; total: number }
  >;
  /**
   * Import Comments (M4-20, ADR-018): a source PDF's comments for the dialog's
   * summary. Wrong or missing password: `pdfium:4`. `copyAllowed` false: the
   * source's permissions forbid copying (rule 9) and nothing else is read.
   */
  commentSource: MethodSpec<TransferSource, SourceSummary>;
  /**
   * Copies the source's comments into the document's current state (its live
   * section must be current): the objects for the Render worker's `pagesApply`
   * and the counts; with `dryRun`, the counts only (the dialog's preview).
   */
  transferComments: MethodSpec<
    { docId: string; source: TransferSource; spec: TransferSpec },
    {
      objects: TransferObject[];
      firstNew: number;
      counts: TransferCounts;
      /** Each copied markup's id in the source → its /NM and placement in the target (M15-15). */
      names: TransferName[];
    },
    { done: number; total: number }
  >;
  /**
   * OCR (M5, ADR-020 d3, d5): the page as displayed, 8-bit gray at `dpi`, from
   * the document as it is now (live section current); `hasText` and no pixels
   * when the page has a text layer already (rendered anyway with `force`). Needs modify (rule 9).
   */
  ocrRaster: MethodSpec<
    {
      docId: string;
      pageIndex: number;
      dpi: number;
      force?: boolean;
      /** Only this part of the page (the viewer's page space; a title-block box, M15-10). */
      region?: PageBox;
    },
    { hasText: boolean; width: number; height: number; data: ArrayBuffer }
  >;
  /**
   * The recognized pages as text-layer objects for the Render worker's
   * `pagesApply` (ADR-020 d4), built on the document's current state.
   */
  ocrLayer: MethodSpec<{ docId: string; pages: PageOcr[] }, LayerResult>;
  /**
   * Bookmarks (M6-11, §7.15): the outline as the Bookmarks pane shows it, read
   * by our object layer from the current state (live section synced first).
   */
  readOutline: MethodSpec<{ docId: string }, { items: OutlineItem[] }>;
  /**
   * Check links (M15-06, D-83): every link of the current state (live section
   * synced first) read by our object layer; the ones that go to a page or a
   * named destination that is not there, or do nothing.
   */
  checkLinks: MethodSpec<{ docId: string }, LinkCheck, { done: number; total: number }>;
  /**
   * Auto-link (M15-06, D-83): the web and email addresses in the page text
   * (the search's text), each with its rectangles in the viewer's page space.
   */
  linkAddresses: MethodSpec<
    { docId: string },
    { pages: PageAddresses[] },
    { done: number; total: number }
  >;
  /**
   * Sticky note pop-ups (M7-06, spike S23): whether each pop-up object (by
   * number, from the Render worker's list) is open — /Open is a boolean
   * PDFium can't read.
   */
  popupStates: MethodSpec<{ docId: string; objs: number[] }, { open: boolean[] }>;
  /** Copy / Cut of bookmarks: the items with every key (`bookmark-stale` if moved since). */
  copyOutline: MethodSpec<
    { docId: string; paths: OutlinePath[]; expect: OutlineExpect[] },
    { items: ClipItem[] }
  >;
  /**
   * A bookmark edit (ADR-022 decision 5, route B): the outline objects to write
   * for the Render worker's `pagesApply` (capability modify). `bookmark-stale`:
   * the outline changed since it was shown; `bookmark-invalid`: a bad edit.
   */
  editOutline: MethodSpec<
    { docId: string; edit: OutlineEdit; expect: OutlineExpect[] },
    { objects: TransferObject[]; firstNew: number }
  >;
  /**
   * The in-app clipboard (M4-21): the chosen comments as a small PDF. Needs copy.
   * With `base64`, the PDF comes back as base64 in `base64` (a JSON v2 comment
   * export, ADR-025) and `bytes` is empty.
   */
  copyComments: MethodSpec<
    { docId: string; ids: string[]; withReplies: boolean; base64?: boolean },
    {
      bytes: ArrayBuffer;
      pages: number[];
      count: number;
      base64?: string;
      /** Each copied annotation's id in the document → its /NM in the copy (M15-15). */
      names: Record<string, string>;
    }
  >;
  /**
   * Tables (M4-12, §7.7): detected per page — ruled and unruled candidates,
   * merged headers rebuilt, cells filled — or an OCR note for a page without
   * text. Copy permission (rule 9); cancellable between pages.
   */
  detectTables: MethodSpec<
    { docId: string; pages: number[] },
    { pages: PageTables[] },
    { done: number; total: number }
  >;
  /** The cells of given grids (review edits, templates): text by word centre. */
  tableCells: MethodSpec<{ docId: string; grids: TableGrid[] }, { tables: TableData[] }>;
  /**
   * Express Extract (M4-13) / Review & Extract export (M4-14): the tables of
   * `pages` (detected) or of `grids` → one workbook or CSV files; `tables: 0`
   * when there are none.
   */
  exportTables: MethodSpec<
    {
      docId: string;
      pages?: number[];
      grids?: TableGrid[];
      /** Tables already read (Express Extract's detection result). */
      tables?: TableData[];
      format: TableFormat;
      packaging: TablePackaging;
      baseName: string;
    },
    TableExportResult,
    { done: number; total: number }
  >;
  /**
   * Apply redactions (M4-17/18, §7.9): the /Redact marks of the current state
   * applied on a copy, sanitized, fully rewritten (encryption kept) and
   * verified by location, string and structure. `bytes` may be written only
   * when `leaks` is empty (rule 8). Modify permission (rule 9); cancellable
   * between pages. `skip` exists for the e2e failure-path test only.
   */
  redact: MethodSpec<
    { docId: string; skip?: SkipStep },
    {
      bytes: ArrayBuffer;
      marks: number;
      pages: number[];
      removedAnnotations: number;
      recut: RecutReport;
      removed: string[];
      outlineItemsRemoved: number;
      fieldsRemoved: number;
      leaks: Leak[];
    },
    RedactProgress
  >;
  /** Appends a saved tail piece to the document's tail (after a committed save). */
  append: MethodSpec<{ docId: string; piece: ArrayBuffer }, { tailBytes: number }>;
  /**
   * Save verification (M1-21, ADR-005 decision 2): reopens original + tail +
   * `piece` and compares it with the Render worker's `expected` digest.
   */
  verify: MethodSpec<{ docId: string; piece: ArrayBuffer; expected: DocDigest }, VerifyResult>;
  /**
   * Password Security's check (M6-12, §7.12): the new file reopened with no
   * password, the open password and the permissions password (or, after a
   * removal, without one) and compared with the Render worker's digest.
   * Progress: pages digested.
   */
  verifySecurity: MethodSpec<
    { bytes: ArrayBuffer; check: SecurityCheck; expected: DocDigest },
    SecurityVerifyResult,
    { done: number; total: number }
  >;
  /** Digest of pages of the kept copy (hashes and counts only; tests and diagnostics). */
  digest: MethodSpec<{ docId: string; pages: number[]; priority?: WorkPriority }, DocDigest>;
  close: MethodSpec<{ docId: string }, { wasmBytes: number }>;
  /** Current and peak WASM memory (ADR-004 decision 4). */
  memory: MethodSpec<null, { wasmBytes: number; peakWasmBytes: number }>;
  /** State of one document: pages and the tail length actually loaded. */
  docState: MethodSpec<
    { docId: string; priority?: WorkPriority },
    { pageCount: number; appliedTailBytes: number }
  >;
  /**
   * Extracts every page's text inside the worker and returns counts only (the
   * text stays in the worker). Cancellable between pages; the base of M2's
   * background indexing, and the "large job" of the memory tests.
   */
  /**
   * A page's text geometry (glyph runs) for the text layer and selection
   * (M2-04, ADR-012 decision 1): served here so it never waits in, or blocks,
   * the Render worker's one-call-at-a-time queue.
   */
  pageGeometry: MethodSpec<
    { docId: string; pageIndex: number; priority?: WorkPriority },
    PdfPageGeometry
  >;
  /** Text of glyph ranges (selection → clipboard). */
  /**
   * Every annotation, by page, for plugin-annotation's store (M3-05, ADR-014
   * decision 2); ids for /NM-less annotations are stable (`obj-<n>`). The
   * pages arrive with the progress, one batch at a time, so no single message
   * (and its copy on the main thread) holds them all; the result is the count.
   */
  annotations: MethodSpec<
    { docId: string },
    { pages: number },
    { done: number; total: number; pages: Record<number, PdfAnnotationObject[]> }
  >;
  textSlices: MethodSpec<
    { docId: string; slices: PageTextSlice[]; priority?: WorkPriority },
    string[]
  >;
  /**
   * Search (D-08, §6, ADR-006): runs at interactive priority, streams
   * `SearchBatch`es (≥ 50 ms apart; all delivered), resolves with the summary.
   * Cancel it to stop between pages. Query errors reject with `search-*` codes.
   */
  search: MethodSpec<SearchRequest, SearchSummary, SearchBatch>;
  /** Hits with context for pages past the 5,000-hit context cap (ADR-006 decision 2). */
  searchContext: MethodSpec<
    { docId: string; query: string; options: SearchOptions; pages: number[] },
    Hit[]
  >;
  /** Annotation text and bookmark title hits (Advanced Search, M2-09, M2-Q3). */
  searchExtras: MethodSpec<ExtrasRequest, ExtraHit[]>;
  /**
   * Embedded files (M2-11): document-level and FileAttachment annotations.
   * Walks the pages (progress, cancellable).
   */
  listAttachments: MethodSpec<{ docId: string }, AttachmentInfo[], { done: number; total: number }>;
  /**
   * Signatures with an offline integrity check (D-24, M2-13): one at a time,
   * progress per signature, cancellable between them. Never fetches anything.
   */
  checkSignatures: MethodSpec<{ docId: string }, SignatureInfo[], { done: number; total: number }>;
  /** Document Properties and Security Info facts (M2-12). */
  docProperties: MethodSpec<{ docId: string }, DocProperties>;
  /** Optional content groups: names and default visibility (list-only, ADR-012 d5). */
  listLayers: MethodSpec<{ docId: string }, LayerList>;
  /** Each page's /VP (as plain PDF data) and MediaBox (M3-15, ADR-007). */
  pageViewports: MethodSpec<{ docId: string }, PageVp[]>;
  /**
   * A page's snap index (M3-18, ADR-008): its vector geometry extracted whole
   * (cached per page), indexed, and transferred — the main thread hands it on
   * to the Snap worker untouched. Geometry priority: below interactive search,
   * above background indexing. `minLen` (points) drops shorter segments on
   * dense pages (decision 3); `dense` says the page needed it.
   */
  snapGeometry: MethodSpec<
    { docId: string; pageIndex: number; minLen: number },
    { index: GridIndex; segments: number; dense: boolean; ms: number }
  >;
  /**
   * CRS export (M3-19, D-15, ADR-015): the workbook built here (ExcelJS,
   * lazy), with a snapshot per row when `snapshots` is given — rendered from
   * a copy of the current revision plus `piece` (unsaved edits). Progress per
   * row; cancellable between rows; the file's bytes come back transferred.
   */
  crs: MethodSpec<
    { docId: string; piece?: ArrayBuffer; spec: WorkbookSpec; snapshots: SnapshotRegion[] | null },
    { bytes: ArrayBuffer },
    { done: number; total: number }
  >;
  /**
   * The measurements export (M14-10, D-76, ADR-035): the measurements and
   * totals sheets (ExcelJS, lazy) with, when `pictures` is given, each row's
   * picture rendered from a copy of the current revision plus `piece` (unsaved
   * edits). Progress per row; cancellable between rows; the file's bytes come
   * back transferred.
   */
  measureExport: MethodSpec<
    {
      docId: string;
      piece?: ArrayBuffer;
      spec: MeasureBookSpec;
      pictures: (PictureRegion | null)[] | null;
    },
    { bytes: ArrayBuffer },
    { done: number; total: number }
  >;
  /**
   * CRS export into a project template (M13-07, D-71): the template's
   * workbook filled (ExcelJS, lazy), one sheet per group; a snapshot per row
   * where `shots` names one, rendered from a copy of that document (`docs`,
   * each with its unsaved edits as `piece`). Progress per row; cancellable
   * between rows; the file's bytes come back transferred.
   */
  crsTemplate: MethodSpec<
    {
      template: ArrayBuffer;
      spec: TemplateFillSpec;
      docs: { docId: string; piece?: ArrayBuffer }[];
      shots: (TemplateShot | null)[][] | null;
    },
    { bytes: ArrayBuffer; names: string[] },
    { done: number; total: number }
  >;
  /**
   * A picked CRS template (M13-07): its kind from the bytes, whether it
   * loads, its sheets, the parts it would lose, and with `probe` the last
   * pre-drawn row (C3). Names and counts only.
   */
  crsTemplateInspect: MethodSpec<
    { bytes: ArrayBuffer; probe: TemplateProbe | null },
    TemplateInspection
  >;
  /**
   * The set-up's live sheet preview (M13-08, C13): the sheet's first rows as
   * Excel draws them and the last pre-drawn row for the probe. `key` names the
   * workbook: while it stays the same the loaded workbook is reused (one kept).
   * Null when the sheet is missing; the inspection's refusal when it can't load.
   */
  crsTemplatePreview: MethodSpec<
    { key: string; bytes: ArrayBuffer; request: PreviewRequest },
    { ok: true; preview: SheetPreview | null } | { ok: false }
  >;
  /** The template file (C14): one JSON file with the workbook and the settings. */
  crsTemplateFileWrite: MethodSpec<
    { template: Omit<CrsTemplate, 'id' | 'created' | 'modified'> },
    { bytes: ArrayBuffer }
  >;
  /** Reads a template file; its workbook must be an .xlsx or .xltx that loads. */
  crsTemplateFileRead: MethodSpec<
    { bytes: ArrayBuffer; appStatus: Record<StatusWord, string> },
    TemplateFileRead
  >;
  /** The PDF's page labels (/PageLabels) of `pages`, null where a page has none (M13-07). */
  pageLabels: MethodSpec<{ docId: string; pages: number[] }, (string | null)[]>;
  /**
   * Sheet names (M15-10, D-86): each page's sheet number (its page label) and
   * title (Triya data), read from the current state (live section synced first).
   */
  readSheetNames: MethodSpec<{ docId: string }, { names: SheetName[] }>;
  /**
   * The objects that give the document `names` (one per page): /PageLabels and
   * the titles, for the Render worker's `pagesApply` (capability assemble).
   */
  writeSheetNames: MethodSpec<
    { docId: string; names: SheetName[] },
    { objects: TransferObject[]; firstNew: number }
  >;
  /**
   * Read from the title block (M15-10): the text inside the number box (and
   * the title box) on each of `pages`, the boxes drawn on a page of size
   * `from` (the viewer's page space). Cancellable between pages.
   */
  readSheetBoxes: MethodSpec<
    { docId: string; pages: number[]; from: Size; numberBox: PageBox; titleBox: PageBox | null },
    { pages: BoxRead[] },
    { done: number; total: number }
  >;
  /**
   * Page Marks (M15-12, D-86): the document's marks as stored in its Triya
   * data, read from the current state (live section synced first), with a
   * PNG of each stored image for the dialog's preview.
   */
  readPageMarks: MethodSpec<
    { docId: string },
    { sets: MarkSet[]; date: string; file: string; images: Partial<Record<MarkKind, ArrayBuffer>> }
  >;
  /**
   * The objects that give the document `sets` (a kind left out is removed),
   * for the Render worker's `pagesApply` (capability modify). `images`: newly
   * picked JPG or PNG files by kind. `refresh`: take today's date and the file
   * name now (else the stored ones). `pages`: the pages whose drawing changed.
   * Cancellable between pages.
   */
  writePageMarks: MethodSpec<
    {
      docId: string;
      sets: MarkSet[];
      words: MarkWords;
      images: Partial<Record<MarkKind, ArrayBuffer>>;
      refresh: boolean;
    },
    { objects: TransferObject[]; firstNew: number; pages: number[] },
    { done: number; total: number }
  >;
  /**
   * Import as layer (M15-11, D-82): one source page drawn `height` pixels
   * high for the on-page preview, and its displayed size in points. The
   * source is an open document or a file kept by `combineSource`.
   */
  importPreview: MethodSpec<
    { docId?: string; key?: string; page: number; height: number },
    { bitmap: ImageBitmap; size: PointSize }
  >;
  /**
   * Import as layer (M15-11, D-82, ADR-036 Amendment 2 decision 3): the
   * objects that place pages of the source on the document's pages as page
   * content on a layer (new or an earlier import's), the source's layers as
   * sub-layers, for the Render worker's `pagesApply` (capability modify).
   * Refused for a source without full access. Cancellable between pages.
   */
  importLayer: MethodSpec<
    {
      docId: string;
      source: { docId: string } | { key: string };
      sourcePages: number[];
      targets: { page: number; source: number }[];
      place: Placement;
      z: ImportZ;
      opacity: number;
      tint: Tint;
      layer: LayerChoice;
    },
    { objects: TransferObject[]; firstNew: number; pages: number[]; layer: number },
    { done: number; total: number }
  >;
  /** Every import on an import layer, page by page (Move or resize imported content). */
  importRead: MethodSpec<{ docId: string; layer: number }, { imports: PlacedImport[] }>;
  /**
   * Move or resize imported content: every import on `layer` moved as the
   * preview was moved (`from` → `to`); only the pages' Triya streams change.
   */
  importMove: MethodSpec<
    { docId: string; layer: number; from: Placement; to: Placement },
    { objects: TransferObject[]; firstNew: number; pages: number[] }
  >;
  /** Deletes an import layer: its content, the layer and its sub-layers. */
  importDelete: MethodSpec<
    { docId: string; layer: number },
    { objects: TransferObject[]; firstNew: number; pages: number[] }
  >;
  /** Form facts EmbedPDF doesn't give: /Tabs per page, /DV per field (M2-14). */
  formFacts: MethodSpec<{ docId: string }, FormFacts>;
  /**
   * Button, Image and Signature fields (M16-09, D-96, ADR-039 Amendment 1):
   * label, look, action and picture, which EmbedPDF doesn't read, from the
   * current state (live section synced first); and the text fields marked as
   * dates, with their pattern (M16-10).
   */
  ownFields: MethodSpec<{ docId: string }, { fields: OwnFieldFacts[]; dates: DateFieldFacts[] }>;
  /**
   * One change to a Button, Image, Signature or Date field (make, change,
   * picture, visual signature, date format, delete), written by our object
   * layer for the Render worker's `pagesApply` (capability annotate; a picture
   * or a visual signature needs fillForms). `page`: the page it is on.
   */
  ownFieldEdit: MethodSpec<
    { docId: string; op: OwnFieldOp },
    { objects: TransferObject[]; firstNew: number; page: number }
  >;
  /**
   * Place on Pages (M16-15, D-98, ADR-039 Amendment 2 decision 5): one stamp
   * on many pages, as objects for the Render worker's `pagesApply`
   * (capability annotate): one drawing for the pages whose stamp reads the
   * same, a small wrapper form and a Stamp annotation per page. `placed`:
   * each new stamp's id, page and /Rect. Cancellable between pages.
   */
  stampPages: MethodSpec<
    { docId: string; job: Omit<StampPagesJob, 'now'> },
    { objects: TransferObject[]; firstNew: number; placed: StampedPage[] },
    { done: number; total: number }
  >;
  /**
   * A picture stamp's source (M16-15, D-98, ADR-039 Amendment 2 decision 7):
   * one page of a PDF file (refused when it needs a password or forbids
   * copying), or an area of an open document's page (user space; a trimmed
   * vector copy, or a picture at 300 dpi; `permission-denied` without the
   * copy permission, rule 9). `pages`: the file's page count.
   */
  stampSource: MethodSpec<
    | { file: { data: ArrayBuffer; page: number } }
    | { area: { docId: string; page: number; box: [number, number, number, number] } },
    { source: PictureSource | null; pages: number; problem: SourceProblem | null }
  >;
  /**
   * A stamp collection file's text (M16-15, docs/formats/triya-stamps-v1.md):
   * designs, and pictures as base64.
   */
  stampCollectionBuild: MethodSpec<
    { name: string; stamps: CollectionStamp[] },
    { data: ArrayBuffer }
  >;
  /**
   * A stamp collection file read as data only and checked against the format
   * and its limits; nothing in it is run (rule 4). `problem`: why it is not
   * one this version reads.
   */
  stampCollectionRead: MethodSpec<
    { data: ArrayBuffer },
    { collection: CollectionRead | null; problem: CollectionProblem | 'tooLarge' | null }
  >;
  /**
   * The Print dialog's sheets (M16-08, D-97, ADR-039 Amendment 3). Prepare:
   * a separate copy of the current revision with the Render worker's unsaved
   * edits (`piece`, a narrow tail) appended, the drawing layers as shown
   * (`layers`, M15-03, D-80; absent: the file's default), `pages` flattened by
   * Print what and kept until printRelease. Progress counts pages; rule 9:
   * `print-denied` when the document forbids printing.
   */
  printPrepare: MethodSpec<
    {
      docId: string;
      piece?: ArrayBuffer;
      layers?: Record<number, boolean>;
      what: PrintWhat;
      pages: number[];
    },
    { printId: string },
    { done: number; total: number }
  >;
  /** One sheet as it prints, fitted in `width` × `height` pixels (the dialog's preview). */
  printPreview: MethodSpec<
    {
      printId: string;
      sheet: Sheet;
      gray: boolean;
      label: string | null;
      width: number;
      height: number;
    },
    { bitmap: ImageBitmap }
  >;
  /**
   * Every sheet as one PDF: `file` (Save as PDF, the document's security),
   * `viewer` (the browser's viewer: no open password), or `pictures` (kept
   * open for printBand; no bytes). Progress counts sheets.
   */
  printBuild: MethodSpec<
    {
      printId: string;
      sheets: Sheet[];
      gray: boolean;
      labels?: (string | null)[];
      target: BuildTarget;
    },
    { bytes: ArrayBuffer | null },
    { done: number; total: number }
  >;
  /**
   * Summarize comments (M16-12, D-97): the comment list shaped in the shipped
   * font, wrapped to its paper and cut into sheets, kept under `listId` for
   * the sheets that name it (`Sheet.list`). No comments: no sheets.
   */
  printSummary: MethodSpec<ListRequest, { listId: string; sheets: number }>;
  /** Rows of a built sheet (Print as image), RGBA, transferred. */
  printBand: MethodSpec<
    { printId: string; sheet: number; scale: number; top: number; rows: number },
    { data: Uint8ClampedArray<ArrayBuffer>; width: number; height: number }
  >;
  printRelease: MethodSpec<{ printId: string }, null>;
  /**
   * An attachment's content as a Blob made here (never parsed or run): the
   * main thread gets a handle, never a copy of a large file (rule 1).
   */
  readAttachment: MethodSpec<{ docId: string; ref: AttachmentRef }, { blob: Blob }>;
  /** Highlight rectangles for hits on one page, in the viewer's page space. */
  hitRects: MethodSpec<
    { docId: string; pageIndex: number; hits: { start: number; length: number }[] },
    HitRect[][]
  >;
  /**
   * Background text indexing after open (M2-06, ADR-006 decision 3): fills
   * the search cache page by page, viewport order first. Background priority;
   * pauses while `activity` reports scrolling or zooming.
   */
  indexText: MethodSpec<
    { docId: string; visible: number[] },
    { pages: number; extracted: number; pausedMs: number; ms: number },
    { done: number; total: number }
  >;
  /**
   * PDF Oxide warm-up (M4-04, ADR-009 decision 2): loads Oxide and runs one
   * throwaway extraction, at background priority, so the first export does not
   * pay the ~0.7 s first call. Idempotent.
   */
  oxideWarm: MethodSpec<null, { warmUpMs: number; oxideBytes: number }>;
  /**
   * An extraction through PDF Oxide (M4-04, M4-05, §7.6) of `pages` (0-based,
   * document order) of the current revision. PDFium's permission check comes
   * first (copy, rule 9): refused with `permission-denied:copy`. Built in the
   * worker: `single` returns the main file, `zip` one archive of every file,
   * `folder` the files for writing into a folder (M4-Q5). Cancellable between
   * pages.
   */
  extract: MethodSpec<
    {
      docId: string;
      pages: number[];
      options: ExtractOptions;
      packaging: 'single' | 'zip' | 'folder';
    },
    {
      blob?: Blob;
      name?: string;
      files?: { path: string; blob: Blob }[];
      pages: number;
      chars: number;
      images: number;
    },
    { done: number; total: number }
  >;
  /**
   * Export Images (M4-06): every distinct image of `pages` as a file (JPEG
   * passed through, the rest PNG), copy permission first; `zip` one archive,
   * `folder` the files. Cancellable between pages.
   */
  exportImages: MethodSpec<
    { docId: string; pages: number[]; baseName: string; packaging: 'zip' | 'folder' },
    {
      blob?: Blob;
      name?: string;
      files?: { path: string; blob: Blob }[];
      pages: number;
      images: number;
      duplicates: number;
      skipped: number;
    },
    { done: number; total: number }
  >;
  /**
   * Copy Image / Save Image As (M11-08·O6, ADR-028): the picture of the page
   * content under page point (x, y) (points from the visible page's top-left
   * corner, unrotated) as a PNG at its own resolution, from the document as it
   * is now (live section synced first); null when no image is there. Copy
   * permission first (rule 9). Cancellable before the PNG is made.
   */
  pageImage: MethodSpec<
    { docId: string; pageIndex: number; x: number; y: number },
    { blob: Blob; width: number; height: number } | null
  >;
  /** The user is scrolling or zooming: background work backs off for `quietMs`. */
  activity: MethodSpec<{ quietMs?: number }, null>;
  /**
   * A comparison's material (M12-07, D-66): a page's signature for pairing
   * (S28: a 32 × 32 ink picture and its words), in displayed space. Viewing
   * only, so no permission is needed (D-58). Scheduled at `compare` priority.
   */
  compareSignature: MethodSpec<{ docId: string; pageIndex: number }, PageSignature>;
  /**
   * A page's line geometry for alignment (M12-10, D-60): the snap geometry's
   * segments (reused when snapping already read them) in displayed space,
   * with the page's frame. The segments are transferred.
   */
  compareGeometry: MethodSpec<
    { docId: string; pageIndex: number },
    { frame: PageFrame; segments: Float32Array }
  >;
  /**
   * A page's positioned characters in displayed space, typed arrays
   * transferred (S30). With `structure` (a text comparison, M12-18): its
   * figures, its tables and how much of it pictures cover.
   */
  compareText: MethodSpec<{ docId: string; pageIndex: number; structure?: boolean }, PageText>;
  /**
   * A scanned page for OCR at compare time (M12-18, D-63, Q29): 8-bit grey at
   * `dpi` in PDFium's layout of the page, and `turn` from that layout (pt, y
   * down) to the displayed page. Reading only: the file is not changed. The
   * raster is transferred.
   */
  compareOcrRaster: MethodSpec<
    { docId: string; pageIndex: number; dpi: number },
    { width: number; height: number; data: ArrayBuffer; frame: PageFrame; turn: Affine }
  >;
  /**
   * Rows of a page's analysis raster (S28: ink, page content only), drawn
   * through `place` (this page's displayed space → the frame, pt) into a
   * `width` × `height` px frame at `dpi`. Rendered in sub-bands with a
   * checkpoint between them; the band is transferred.
   */
  compareRaster: MethodSpec<
    {
      docId: string;
      pageIndex: number;
      dpi: number;
      width: number;
      height: number;
      top: number;
      rows: number;
      place?: Affine;
      aliased?: boolean;
      /**
       * A window (the second look, M16-07): columns `left` … `left + cols − 1`
       * only; the band's `width` is then `cols`.
       */
      left?: number;
      cols?: number;
      /** Layer switches (D-59, Q24): drawn from a copy with these layers shown or hidden. */
      layers?: LayerStates;
    },
    RasterBand
  >;
  /**
   * The document's current bytes plus an update that makes `layers` its default
   * layer visibility (comparison layer switches, D-59, Q24): the Render worker
   * draws the overlay from it. The file is not changed; the bytes are transferred.
   */
  compareLayerCopy: MethodSpec<{ docId: string; layers: LayerStates }, { bytes: ArrayBuffer }>;
  /** Closes the layer copies of these documents kept for the analysis rasters. */
  compareLayersRelease: MethodSpec<{ docIds: string[] }, null>;
  /**
   * The vector overlay PDF of a PDF overlay's sheets (M12-16, D-59, ADR-032
   * route 2): one page per sheet, A recoloured and aligned, B multiplied over
   * it, the layers merged as the overlay shows them. `exported`: the file
   * leaves the app (Export Overlay…), so every file's content-copying
   * permission is required (rule 9); the beta display mode is viewing.
   * Progress counts sheets; the bytes are transferred.
   */
  compareVectorOverlay: MethodSpec<
    VectorOverlayRequest & { exported: boolean },
    { bytes: ArrayBuffer; stats: VectorOverlayStats },
    { done: number; total: number }
  >;
  /**
   * The comparison file (M12-20, D-65, ADR-032): Save comparison…, and Save
   * review in a reopened comparison file. Every input's content-copying
   * permission (and, for text, commenting in B) is required (rule 9). Progress
   * counts sheets (overlay) or steps (text); the bytes are transferred.
   */
  compareFileSave: MethodSpec<
    CompareFileRequest,
    CompareFileResult,
    { done: number; total: number }
  >;
  /** Whether an open document is a comparison file (reads its catalog only). */
  compareFileProbe: MethodSpec<{ docId: string }, Detected | null>;
  /** A comparison file taken apart: its data, every input byte for byte, its overlay notes. */
  compareFileRead: MethodSpec<{ docId: string }, ComparisonContents>;
  /** A reopened comparison's blank notes pages with the file's overlay notes copied onto them. */
  compareNotesSeed: MethodSpec<{ blank: ArrayBuffer; notes: ArrayBuffer }, { bytes: ArrayBuffer }>;
  /** A document's file as saved (Export Document A / B of a reopened comparison file). */
  compareFileInput: MethodSpec<{ docId: string }, { bytes: ArrayBuffer }>;
  textStats: MethodSpec<
    { docId: string; priority?: WorkPriority },
    { pages: number; chars: number; ms: number },
    { done: number; total: number }
  >;
}
