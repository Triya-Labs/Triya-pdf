// Spike S39 (M16-04): the app's engine in Node (spike S34's) with the steps
// the Work worker would run for a print job: open the print copy, flatten,
// lay out, build, and draw.
import { docPtrOf } from '../../src/workers/render/pdfium.ts';
import { engine, type Engine } from '../s34-measure-markups/engine.ts';
import { layoutSheets, type LayoutOptions, type Sheet, type SourcePage } from './layout.ts';
import { renderPage, type Raster } from './preview.ts';
import {
  buildSheetPdf,
  flattenForSheets,
  type BuildOptions,
  type BuildStats,
  type PrintWhat,
} from './sheets.ts';

export { engine, type Engine };

let seq = 0;

/** Opens `bytes` in PDFium (as the Work worker's print copy), runs `fn`, closes. */
export async function opened<T>(
  e: Engine,
  bytes: Uint8Array,
  fn: (docPtr: number, id: string) => T | Promise<T>,
  password?: string,
): Promise<T> {
  const id = `s39-${String(++seq)}`;
  await e.native
    .openDocumentBuffer(
      { id, content: bytes.slice().buffer },
      password === undefined ? {} : { password },
    )
    .toPromise();
  try {
    return await fn(docPtrOf(e.native, id), id);
  } finally {
    await e.native.closeDocument({ id } as never).toPromise();
  }
}

/** Displayed page sizes, as the dialog knows them (`printPages`). */
export async function pageSizes(
  e: Engine,
  bytes: Uint8Array,
  password?: string,
): Promise<SourcePage[]> {
  return opened(
    e,
    bytes,
    (doc) => {
      const out: SourcePage[] = [];
      const n = e.mod.FPDF_GetPageCount(doc);
      for (let i = 0; i < n; i++) {
        const sz = { width: 0, height: 0 };
        const page = e.mod.FPDF_LoadPage(doc, i);
        sz.width = e.mod.FPDF_GetPageWidthF(page);
        sz.height = e.mod.FPDF_GetPageHeightF(page);
        e.mod.FPDF_ClosePage(page);
        out.push({ pageIndex: i, ...sz });
      }
      return out;
    },
    password,
  );
}

export interface Job {
  sheets: Sheet[];
  flat: Uint8Array;
  bytes: Uint8Array;
  stats: BuildStats;
  ms: { layout: number; flatten: number };
  heapMB: number;
}

/** A whole print job: flatten the printed pages, lay out, build the sheet PDF. */
export async function printJob(
  e: Engine,
  bytes: Uint8Array,
  pages: readonly SourcePage[],
  layout: LayoutOptions,
  what: PrintWhat,
  build: Omit<BuildOptions, 'markupsOnly'>,
): Promise<Job> {
  const t0 = performance.now();
  const sheets = layoutSheets(pages, layout);
  const t1 = performance.now();
  const { bytes: flat, ms } = await opened(
    e,
    bytes,
    (doc) =>
      flattenForSheets(
        e.mod,
        doc,
        pages.map((p) => p.pageIndex),
        what,
      ),
    build.password,
  );
  const out = await buildSheetPdf(e.mod, flat, sheets, { ...build, markupsOnly: what === 'only' });
  const heap = (e.mod.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8.length;
  return {
    sheets,
    flat,
    bytes: out.bytes,
    stats: out.stats,
    ms: { layout: t1 - t0, flatten: ms },
    heapMB: heap / 2 ** 20,
  };
}

/** Page `i` of a PDF as PDFium prints it (FPDF_PRINTING) at `k` px per point. */
export function printed(
  e: Engine,
  bytes: Uint8Array,
  i: number,
  k: number,
  password?: string,
): Promise<Raster> {
  return opened(e, bytes, (doc) => renderPage(e.mod, doc, i, k, 0x01 | 0x800), password);
}
