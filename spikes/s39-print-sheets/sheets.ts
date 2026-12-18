// Spike S39 (M16-04, D-97): the sheet PDF. One file whose pages are the
// sheets of a print job, built in the Work worker (rule 1) in three steps:
//
// 1. Flatten (PDFium, today's print-ready flatten, ADR-013 decision 6). On the
//    print copy (the document's bytes, unsaved edits and the layer patch for
//    print, as `printOpen` and `printReady` open it), each page that will be
//    printed has its printable annotations and form fields burned in with
//    FPDFPage_Flatten(FLAT_PRINT), by the Print what choice; then one full
//    rewrite. Encryption stays as it is.
// 2. Sheets (our object layer, ADR-007). Each printed page becomes ONE form
//    XObject (its content, its resources by reference, its crop box as BBox),
//    shared by every sheet that shows it: a tiled A0 page is one form drawn on
//    twenty-five sheets. Each sheet is a new page of the paper's size whose
//    content draws its placements: `q <matrix> cm <clip> re W n <page→display>
//    cm /A Do Q`. Grayscale (route 1) draws all of a sheet's placements in one
//    isolated transparency group, painted with /BM /Luminosity over white.
//    The catalog's page tree is replaced by the sheets.
// 3. Compact. PDFium writes the file once more in full (one xref section,
//    encryption kept), then `prunePrintReady` drops every object nothing
//    reaches any more (the old pages, their annotations, /AcroForm).
//
// An encrypted document stays encrypted with the same keys and permissions:
// new objects are encrypted with their own object keys (as the layer patch
// does). M16-08 moves this into src/workers/work/.
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { RpcError } from '../../src/engine/errors.ts';
import { allows } from '../../src/model/permissions.ts';
import {
  D,
  N,
  PdfName,
  PdfRef,
  PdfStream,
  isDict,
  nameOf,
  numOf,
  serialize,
  serializeIndirect,
  type PdfDict,
  type PdfValue,
} from '../../src/model/pdf/objects.ts';
import { PdfReader, inflateStream } from '../../src/model/pdf/reader.ts';
import type { StandardCrypt } from '../../src/model/pdf/security/standard.ts';
import { prunePrintReady } from '../../src/model/printReady.ts';
import { rawCall } from '../../src/workers/render/pdfium.ts';
import { concatBytes, encodeLatin1, latin1 } from '../../src/workers/render/save/bytes.ts';
import { narrowTail, type ExtraObject } from '../../src/workers/render/save/narrowTail.ts';
import { FPDF_NO_INCREMENTAL, saveWithFlags } from '../../src/workers/render/save/writer.ts';
import { saveBaseOf } from '../../src/workers/render/save/xref.ts';
import { displayFromUser, type Affine, type Sheet, type TileInfo } from './layout.ts';

const FLAT_PRINT = 1;
const FLATTEN_FAIL = 0;
const FLATTEN_SUCCESS = 1;
const FPDF_ANNOT_WIDGET = 20;
/** FPDF_SaveAsCopy flag: write without the document's encryption (the print frame's copy). */
export const FPDF_REMOVE_SECURITY = 3;

export type PrintWhat = 'on' | 'off' | 'only';

// ------------------------------------------------------------ 1. flatten

/** Burns printable annotations into the pages that will print; returns a full rewrite. */
export function flattenForSheets(
  mod: WrappedPdfiumModule,
  docPtr: number,
  pages: readonly number[],
  what: PrintWhat,
): { bytes: Uint8Array<ArrayBuffer>; flattened: number; ms: number } {
  const t0 = performance.now();
  const security = {
    permissions: rawCall(mod, 'FPDF_GetDocPermissions', docPtr) >>> 0,
    revision: rawCall(mod, 'FPDF_GetSecurityHandlerRevision', docPtr),
  };
  if (!allows(security, 'print'))
    throw new RpcError('print-denied', 'The document does not allow printing');
  let flattened = 0;
  for (const i of new Set(pages)) {
    const page = rawCall(mod, 'FPDF_LoadPage', docPtr, i);
    if (!page) throw new RpcError('page-not-loaded', 'The page could not be loaded');
    try {
      if (what !== 'on') {
        // Off: form fields only (they print with the document). Only: markups without fields.
        for (let k = rawCall(mod, 'FPDFPage_GetAnnotCount', page) - 1; k >= 0; k--) {
          const annot = rawCall(mod, 'FPDFPage_GetAnnot', page, k);
          if (!annot) continue;
          const widget = rawCall(mod, 'FPDFAnnot_GetSubtype', annot) === FPDF_ANNOT_WIDGET;
          rawCall(mod, 'FPDFPage_CloseAnnot', annot);
          if (widget === (what === 'only')) rawCall(mod, 'FPDFPage_RemoveAnnot', page, k);
        }
      }
      const r = rawCall(mod, 'FPDFPage_Flatten', page, FLAT_PRINT);
      if (r === FLATTEN_FAIL)
        throw new RpcError('flatten-failed', 'The page could not be flattened');
      if (r === FLATTEN_SUCCESS) flattened++;
    } finally {
      rawCall(mod, 'FPDF_ClosePage', page);
    }
  }
  const bytes = saveWithFlags(mod, docPtr, FPDF_NO_INCREMENTAL);
  return { bytes, flattened, ms: performance.now() - t0 };
}

// ------------------------------------------------------------ 2. sheets

export interface BuildOptions {
  /** Grayscale route 1: the sheet's placements in a Luminosity group over white. */
  gray: boolean;
  /** Print what = markups only: each page keeps only the flattened markups. */
  markupsOnly: boolean;
  /** The tile label, localized by the caller ("Page 5, row 2, column 3"). */
  label?: (t: TileInfo) => string;
  /** The document's open password (encrypted files). */
  password?: string;
  /** The flattened copy already read (the preview keeps it between sheets). */
  reader?: PdfReader;
  /** Skip step 3: the flattened copy with the sheets appended (the preview opens it as it is). */
  raw?: boolean;
}

export interface BuildStats {
  sheets: number;
  forms: number;
  /** Forms whose single Flate content stream was reused as it is (no inflate/deflate). */
  reusedStreams: number;
  contentBytes: number;
  encrypted: boolean;
  ms: {
    read: number;
    forms: number;
    sheets: number;
    compact: number;
    prune: number;
    total: number;
  };
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const s = new Blob([data.slice()]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

const fmt = (n: number): string => {
  const r = Math.round(n * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
};
const mtx = (m: Affine): string => m.map(fmt).join(' ');

/** A page attribute, inherited from the page tree (ISO 32000-1 7.7.3.4). */
async function inherited(r: PdfReader, page: PdfDict, key: string): Promise<PdfValue | undefined> {
  let node: PdfDict | undefined = page;
  for (let depth = 0; node && depth < 64; depth++) {
    const v = node.get(key);
    if (v !== undefined) return v;
    const parent = await r.resolve(node.get('Parent'));
    node = isDict(parent) ? parent : undefined;
  }
  return undefined;
}

async function rectOf(
  r: PdfReader,
  v: PdfValue | undefined,
): Promise<[number, number, number, number] | null> {
  const a = await r.resolve(v);
  if (!Array.isArray(a) || a.length !== 4) return null;
  const n = await Promise.all(a.map((x) => r.resolve(x)));
  if (!n.every((x) => typeof x === 'number')) return null;
  const [x0, y0, x1, y1] = n;
  return [
    Math.min(x0 ?? 0, x1 ?? 0),
    Math.min(y0 ?? 0, y1 ?? 0),
    Math.max(x0 ?? 0, x1 ?? 0),
    Math.max(y0 ?? 0, y1 ?? 0),
  ];
}

/** The text PDFium's flatten appends: `q 1 0 0 1 0 0 cm /FFT… Do Q`. */
const FLAT_STREAM = /^\s*q\s+1 0 0 1 0 0\s+cm\s+\/FFT\w+\s+Do\s+Q\s*$/;

interface PageForm {
  /** The page's own content (null: nothing of it prints, markups only). */
  content: PdfRef | null;
  /** The flattened markups drawn after it (null: none). */
  markups: PdfRef | null;
  toDisplay: Affine;
}

class Writer {
  readonly extra: ExtraObject[] = [];
  next: number;
  private readonly crypt: StandardCrypt | null;
  constructor(crypt: StandardCrypt | null, max: number) {
    this.crypt = crypt;
    this.next = max;
  }

  alloc(): number {
    return ++this.next;
  }

  put(num: number, value: PdfValue): void {
    const v = this.crypt ? this.crypt.mapStrings(value, num, 0, true) : value;
    this.extra.push({ num, gen: 0, bytes: serializeIndirect(num, 0, v) });
  }

  /** A stream object; `encoded` = data already Flate-compressed (and not encrypted). */
  async putStream(num: number, dict: PdfDict, data: Uint8Array, encoded = false): Promise<number> {
    let z = encoded ? data : await deflate(data);
    if (this.crypt) z = this.crypt.encryptStream(num, 0, z);
    const d = new Map(dict);
    d.delete('DecodeParms');
    d.set('Filter', N('FlateDecode'));
    d.set('Length', z.length);
    const dd = this.crypt ? (this.crypt.mapStrings(d, num, 0, true) as PdfDict) : d;
    this.extra.push({
      num,
      gen: 0,
      bytes: concatBytes([
        encodeLatin1(`${String(num)} 0 obj\n${serialize(dd)}\nstream\n`),
        z,
        encodeLatin1('\nendstream\nendobj'),
      ]),
    });
    return z.length;
  }
}

/** Content streams of a page, with the q / Q wrappers PDFium's flatten adds taken off. */
async function contentParts(
  r: PdfReader,
  page: PdfDict,
): Promise<{ own: { ref: PdfRef | null; s: PdfStream }[]; flat: PdfStream | null }> {
  const c = page.get('Contents');
  const arr = await r.resolve(c);
  const refs: PdfValue[] = Array.isArray(arr) ? arr : c === undefined ? [] : [c];
  const list: { ref: PdfRef | null; s: PdfStream }[] = [];
  for (const v of refs) {
    const s = await r.resolve(v);
    if (s instanceof PdfStream) list.push({ ref: v instanceof PdfRef ? v : null, s });
  }
  const text = async (k: number): Promise<string> => {
    const e = list[k];
    return e ? latin1(await r.decode(e.s)) : '';
  };
  let flat: PdfStream | null = null;
  if (list.length >= 2 && FLAT_STREAM.test(await text(list.length - 1))) {
    flat = list.pop()?.s ?? null;
    if (
      list.length >= 2 &&
      (await text(0)).trim() === 'q' &&
      (await text(list.length - 1)).trim() === 'Q'
    ) {
      list.shift();
      list.pop();
    }
  }
  return { own: list, flat };
}

const isPlainFlate = (s: PdfStream): boolean => {
  const f = s.dict.get('Filter');
  const one = Array.isArray(f) ? (f.length === 1 ? f[0] : undefined) : f;
  return one instanceof PdfName && one.name === 'FlateDecode' && !s.dict.has('DecodeParms');
};

/** Step 2 and 3: the sheet PDF from the flattened copy. */
export async function buildSheetPdf(
  mod: WrappedPdfiumModule,
  flat: Uint8Array,
  sheets: readonly Sheet[],
  o: BuildOptions,
  checkpoint: () => Promise<void> = () => Promise.resolve(),
  progress: (p: { done: number; total: number }) => void = () => undefined,
): Promise<{ bytes: Uint8Array<ArrayBuffer>; stats: BuildStats }> {
  const t0 = performance.now();
  const reader =
    o.reader ??
    (await PdfReader.open(
      flat,
      inflateStream,
      o.password === undefined ? {} : { password: o.password },
    ));
  if (reader.encrypted && !reader.crypt)
    throw new RpcError('print-sheets', 'The encrypted document could not be read');
  const pages = await reader.pages();
  const t1 = performance.now();
  const w = new Writer(reader.crypt, reader.maxObjNum());
  const stats: BuildStats = {
    sheets: sheets.length,
    forms: 0,
    reusedStreams: 0,
    contentBytes: 0,
    encrypted: reader.encrypted,
    ms: { read: t1 - t0, forms: 0, sheets: 0, compact: 0, prune: 0, total: 0 },
  };

  // Forms, one per printed page, made on first use.
  const forms = new Map<number, PageForm>();
  const formOf = async (pi: number): Promise<PageForm> => {
    const hit = forms.get(pi);
    if (hit) return hit;
    const pg = pages[pi];
    if (!pg) throw new RpcError('page-out-of-range', 'No such page');
    const media = (await rectOf(reader, await inherited(reader, pg.dict, 'MediaBox'))) ?? [
      0, 0, 612, 792,
    ];
    const cropRaw = (await rectOf(reader, await inherited(reader, pg.dict, 'CropBox'))) ?? media;
    const crop: [number, number, number, number] = [
      Math.max(cropRaw[0], media[0]),
      Math.max(cropRaw[1], media[1]),
      Math.min(cropRaw[2], media[2]),
      Math.min(cropRaw[3], media[3]),
    ];
    const rotate = numOf(await reader.resolve(await inherited(reader, pg.dict, 'Rotate'))) ?? 0;
    const res = (await inherited(reader, pg.dict, 'Resources')) ?? D({});
    const group = pg.dict.get('Group');
    const base: Record<string, PdfValue> = {
      Type: N('XObject'),
      Subtype: N('Form'),
      BBox: [...crop],
      Resources: res,
      ...(group !== undefined ? { Group: group } : {}),
    };
    const { own, flat: flatPart } = await contentParts(reader, pg.dict);
    let content: PdfRef | null = null;
    if (!o.markupsOnly && own.length) {
      const num = w.alloc();
      const one = own.length === 1 ? own[0] : undefined;
      if (one && isPlainFlate(one.s) && (!reader.crypt || one.ref)) {
        // One Flate stream: its bytes as they are (decrypted with its own key, encrypted with the form's).
        const raw =
          reader.crypt && one.ref
            ? reader.crypt.decryptStream(one.ref.num, one.ref.gen, one.s.raw)
            : one.s.raw;
        stats.contentBytes += await w.putStream(num, D(base), raw, true);
        stats.reusedStreams++;
      } else {
        const parts: Uint8Array[] = [];
        for (const p of own) parts.push(await reader.decode(p.s), encodeLatin1('\n'));
        stats.contentBytes += await w.putStream(num, D(base), concatBytes(parts));
      }
      content = new PdfRef(num);
    }
    let markups: PdfRef | null = null;
    if (flatPart) {
      const num = w.alloc();
      stats.contentBytes += await w.putStream(num, D(base), await reader.decode(flatPart));
      markups = new PdfRef(num);
    }
    const f: PageForm = { content, markups, toDisplay: displayFromUser(crop, rotate) };
    forms.set(pi, f);
    stats.forms += (content ? 1 : 0) + (markups ? 1 : 0);
    return f;
  };

  const font = w.alloc();
  w.put(
    font,
    D({
      Type: N('Font'),
      Subtype: N('Type1'),
      BaseFont: N('Helvetica'),
      Encoding: N('WinAnsiEncoding'),
    }),
  );
  const lum = w.alloc();
  w.put(lum, D({ Type: N('ExtGState'), BM: N('Luminosity') }));
  const pagesRoot = w.alloc();
  const kids: PdfRef[] = [];
  let tForms = 0;
  for (let i = 0; i < sheets.length; i++) {
    await checkpoint();
    const sh = sheets[i];
    if (!sh) continue;
    const xo: PdfDict = new Map();
    const draw: string[] = [];
    for (const p of sh.placements) {
      const tf = performance.now();
      const f = await formOf(p.pageIndex);
      tForms += performance.now() - tf;
      const names: string[] = [];
      if (f.content) {
        xo.set(`A${String(p.pageIndex)}`, f.content);
        names.push(`/A${String(p.pageIndex)} Do`);
      }
      if (f.markups) {
        xo.set(`M${String(p.pageIndex)}`, f.markups);
        names.push(`/M${String(p.pageIndex)} Do`);
      }
      if (!names.length) continue;
      const c = p.clip;
      draw.push(
        `q ${mtx(p.matrix)} cm ${fmt(c.x)} ${fmt(c.y)} ${fmt(c.width)} ${fmt(c.height)} re W n ${mtx(f.toDisplay)} cm ${names.join(' ')} Q`,
      );
    }
    const lines: string[] = [];
    const res: PdfDict = new Map();
    if (o.gray) {
      // Route 1: one isolated group per sheet, painted with Luminosity over white.
      const g = w.alloc();
      await w.putStream(
        g,
        D({
          Type: N('XObject'),
          Subtype: N('Form'),
          BBox: [0, 0, sh.width, sh.height],
          Group: D({ S: N('Transparency'), I: true, CS: N('DeviceRGB') }),
          Resources: D({ XObject: xo }),
        }),
        encodeLatin1(draw.join('\n')),
      );
      lines.push(`q 1 g 0 0 ${fmt(sh.width)} ${fmt(sh.height)} re f Q`, 'q /Lum gs /G Do Q');
      res.set('XObject', D({ G: new PdfRef(g) }));
      res.set('ExtGState', D({ Lum: new PdfRef(lum) }));
    } else {
      lines.push(...draw);
      res.set('XObject', xo);
    }
    if (sh.borders.length)
      lines.push(
        `q 0 G 0.5 w ${sh.borders.map((b) => `${fmt(b.x)} ${fmt(b.y)} ${fmt(b.width)} ${fmt(b.height)} re`).join(' ')} S Q`,
      );
    if (sh.cutMarks.length)
      lines.push(
        `q 0 G 0.4 w ${sh.cutMarks.map((l) => `${fmt(l[0])} ${fmt(l[1])} m ${fmt(l[2])} ${fmt(l[3])} l`).join(' ')} S Q`,
      );
    if (sh.label && sh.tile && o.label) {
      const text = o.label(sh.tile).replace(/[\\()]/g, (ch) => `\\${ch}`);
      lines.push(
        `q BT /Lbl ${fmt(sh.label.size)} Tf 0 g ${fmt(sh.label.x)} ${fmt(sh.label.y)} Td (${text}) Tj ET Q`,
      );
      res.set('Font', D({ Lbl: new PdfRef(font) }));
    }
    const contentNum = w.alloc();
    await w.putStream(contentNum, new Map(), encodeLatin1(lines.join('\n')));
    const pageNum = w.alloc();
    w.put(
      pageNum,
      D({
        Type: N('Page'),
        Parent: new PdfRef(pagesRoot),
        MediaBox: [0, 0, sh.width, sh.height],
        Resources: res,
        Contents: new PdfRef(contentNum),
        ...(o.gray ? { Group: D({ S: N('Transparency'), CS: N('DeviceRGB') }) } : {}),
      }),
    );
    kids.push(new PdfRef(pageNum));
    progress({ done: i + 1, total: sheets.length });
  }
  w.put(pagesRoot, D({ Type: N('Pages'), Kids: kids, Count: kids.length }));
  // The catalog: the sheets; layers (as shown, from the print patch), language and output intents kept.
  const rootRef = reader.trailer.get('Root');
  const cat = await reader.resolve(rootRef);
  if (!(rootRef instanceof PdfRef) || !isDict(cat))
    throw new RpcError('print-sheets', 'No catalog');
  const keep: PdfDict = D({ Type: N('Catalog'), Pages: new PdfRef(pagesRoot) });
  for (const k of ['OCProperties', 'Lang', 'OutputIntents']) {
    const v = cat.get(k);
    if (v !== undefined) keep.set(k, v);
  }
  w.put(rootRef.num, keep);
  const t2 = performance.now();
  stats.ms.forms = tForms;
  stats.ms.sheets = t2 - t1 - tForms;

  await checkpoint();
  w.extra.sort((a, b) => a.num - b.num);
  const tail = narrowTail(saveBaseOf(flat), flat, flat.length, [], {
    extra: w.extra,
    onlyExtra: true,
  }).tail;
  const whole = concatBytes([flat, tail]);
  if (o.raw) {
    stats.ms.total = performance.now() - t0;
    return { bytes: whole, stats };
  }
  const compacted = compact(mod, whole, o.password ?? '');
  const t3 = performance.now();
  const bytes = prunePrintReady(compacted).bytes;
  const t4 = performance.now();
  stats.ms.compact = t3 - t2;
  stats.ms.prune = t4 - t3;
  stats.ms.total = t4 - t0;
  return { bytes, stats };
}

interface Heap {
  wasmExports: { malloc(n: number): number; free(p: number): void };
  HEAPU8: Uint8Array;
}

/** Opens bytes in PDFium and writes them once more in full (`flags`), then closes. */
export function compact(
  mod: WrappedPdfiumModule,
  bytes: Uint8Array,
  password: string,
  flags = FPDF_NO_INCREMENTAL,
): Uint8Array<ArrayBuffer> {
  const heap = mod.pdfium as unknown as Heap;
  const p = heap.wasmExports.malloc(bytes.length);
  heap.HEAPU8.set(bytes, p);
  const doc = rawCall(mod, 'FPDF_LoadMemDocument', p, bytes.length, password);
  try {
    if (!doc) throw new RpcError('print-sheets', 'The sheet file could not be reopened');
    return saveWithFlags(mod, doc, flags);
  } finally {
    if (doc) rawCall(mod, 'FPDF_CloseDocument', doc);
    heap.wasmExports.free(p);
  }
}

/**
 * The copy the browser's viewer prints (hidden frame) of a sheet PDF with an open
 * password: the viewer cannot be given the password, so the copy drops ONLY the
 * open password. It is encrypted again with an empty open password, a random
 * owner password and the same permission flags, so the viewer still honours
 * every restriction (rule 9). It lives in memory only; Save as PDF keeps the
 * original security.
 */
export function viewerCopy(
  mod: WrappedPdfiumModule,
  bytes: Uint8Array,
  password: string,
): Uint8Array<ArrayBuffer> {
  const heap = mod.pdfium as unknown as Heap;
  const p = heap.wasmExports.malloc(bytes.length);
  heap.HEAPU8.set(bytes, p);
  const doc = rawCall(mod, 'FPDF_LoadMemDocument', p, bytes.length, password);
  try {
    if (!doc) throw new RpcError('print-sheets', 'The sheet file could not be reopened');
    const flags = rawCall(mod, 'FPDF_GetDocPermissions', doc) >>> 0;
    const owner = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('');
    if (!rawCall(mod, 'EPDF_SetEncryption', doc, '', owner, flags))
      throw new RpcError('print-sheets', 'The viewer copy could not be encrypted');
    return saveWithFlags(mod, doc, FPDF_NO_INCREMENTAL);
  } finally {
    if (doc) rawCall(mod, 'FPDF_CloseDocument', doc);
    heap.wasmExports.free(p);
  }
}

export { nameOf };
