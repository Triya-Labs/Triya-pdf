// Spike S37 (M16-02): what the app's engine, a second engine and an
// independent certificate signer make of the new fields. Acrobat Reader, the
// second desktop editor and the Chrome or Edge viewer are the owner's check.
//
//   PDFium   the app's engine: what the form plugin is told about each widget,
//            the date marker through PDFium's own reader, a click, the page
//            with its fields (FFLDraw), Ctrl+S, the print-ready flatten, redaction
//   Poppler  pdftoppm, a second renderer
//   pyHanko  an independent certificate signer (MIT, run from a local virtual
//            environment only, never a dependency): signs the fields, validates
/* eslint-disable @typescript-eslint/no-non-null-assertion -- spike code: pack entries known to exist */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDF_FORM_FIELD_TYPE, type PdfWidgetAnnoObject } from '@embedpdf/models';
import { D, N, PdfRef, S, isDict, nameOf, type PdfValue } from '../../src/model/pdf/objects.ts';
import { PdfReader, inflateStream } from '../../src/model/pdf/reader.ts';
import { docPtrOf, rawCall, withWideString } from '../../src/workers/render/pdfium.ts';
import { flattenForSheets } from '../../src/workers/work/printSheets.ts';
import { renderBand } from '../../src/workers/work/print.ts';
import { combine, type CombinePart } from '../../src/workers/work/combine.ts';
import { COMBINE_DEFAULTS } from '../../src/model/combine.ts';
import { applyRedactions } from '../../src/workers/work/redact/apply.ts';
import type { JobSlice } from '../../src/workers/work/scheduler.ts';
import { checkSignatures } from '../../src/workers/work/signatures.ts';
import type { Engine } from '../s34-measure-markups/engine.ts';
import { ownStreams } from '../s36-page-content/check.ts';
import { dictCopy } from '../s36-page-content/edit.ts';
import { Session } from '../s36-page-content/session.ts';
import { hasPoppler, popplerRaster, type Raster } from '../s35-layers/viewers.ts';
import type { Pack } from './pack.ts';
import { pdfiumPage } from './raster.ts';
import { readFields } from './readback.ts';

export const slice: JobSlice = {
  checkpoint: () => Promise.resolve(),
  signal: new AbortController().signal,
};

let seq = 0;
async function opened<T>(
  e: Engine,
  bytes: Uint8Array,
  fn: (id: string) => Promise<T> | T,
): Promise<T> {
  const id = `s37-c${String(++seq)}`;
  await e.native.openDocumentBuffer({ id, content: bytes.slice().buffer }, {}).toPromise();
  try {
    return await fn(id);
  } finally {
    await e.native.closeDocument({ id } as never).toPromise();
  }
}

// ------------------------------------------------------------ what PDFium says

export interface WidgetFact {
  page: number;
  name: string;
  type: string;
  flag: number;
  tooltip: string;
  value: string;
  /** PDFium's own reading of the format (/AA /F) and keystroke (/AA /K) scripts. */
  format?: string;
  keystroke?: string;
  /** The field PDFium finds at the widget's centre (its hit test). */
  hit?: string | null;
}

const FORMAT = 13; // FPDF_ANNOT_AACTION_FORMAT
const KEYSTROKE = 12; // FPDF_ANNOT_AACTION_KEY_STROKE

/** Each widget as EmbedPDF's engine reports it to the form plugin, plus PDFium's script and hit readers. */
export async function engineFacts(e: Engine, bytes: Uint8Array): Promise<WidgetFact[]> {
  return opened(e, bytes, async (id) => {
    const native = e.native;
    const m = e.mod;
    const out: WidgetFact[] = [];
    const meta = await native
      .openDocumentBuffer({ id: `${id}-m`, content: bytes.slice().buffer }, {})
      .toPromise();
    try {
      for (const page of meta.pages) {
        const ws: PdfWidgetAnnoObject[] = await native.getPageAnnoWidgets(meta, page).toPromise();
        const docPtr = docPtrOf(native, meta.id);
        const pg = rawCall(m, 'FPDF_LoadPage', docPtr, page.index);
        const info = rawCall(m, 'PDFiumExt_OpenFormFillInfo');
        const form = rawCall(m, 'PDFiumExt_InitFormFillEnvironment', docPtr, info);
        rawCall(m, 'FORM_OnAfterLoadPage', pg, form);
        const heap = m.pdfium as unknown as {
          HEAPU8: Uint8Array;
          wasmExports: { malloc(n: number): number; free(p: number): void };
        };
        const js = (annot: number, ev: number): string => {
          const n = rawCall(
            m,
            'FPDFAnnot_GetFormAdditionalActionJavaScript',
            form,
            annot,
            ev,
            0,
            0,
          );
          if (n <= 2) return '';
          const buf = heap.wasmExports.malloc(n);
          rawCall(m, 'FPDFAnnot_GetFormAdditionalActionJavaScript', form, annot, ev, buf, n);
          const s = new TextDecoder('utf-16le').decode(heap.HEAPU8.slice(buf, buf + n - 2));
          heap.wasmExports.free(buf);
          return s;
        };
        for (const w of ws) {
          const fact: WidgetFact = {
            page: page.index,
            name: w.field.name,
            type: PDF_FORM_FIELD_TYPE[w.field.type],
            flag: w.field.flag,
            tooltip: w.field.alternateName,
            value: w.field.value,
          };
          const annot = withWideString(m, w.id, (p) =>
            rawCall(m, 'EPDFPage_GetAnnotByName', pg, p),
          );
          if (annot) {
            if (w.field.type === PDF_FORM_FIELD_TYPE.TEXTFIELD) {
              fact.format = js(annot, FORMAT);
              fact.keystroke = js(annot, KEYSTROKE);
            }
            rawCall(m, 'FPDFPage_CloseAnnot', annot);
          }
          // Hit test at the widget's centre (page space, y up).
          const r = w.rect;
          const cx = r.origin.x + r.size.width / 2;
          const cy = page.size.height - (r.origin.y + r.size.height / 2);
          const pt = heap.wasmExports.malloc(8);
          new Float32Array(heap.HEAPU8.buffer, pt, 2).set([cx, cy]);
          const hit = rawCall(m, 'FPDFAnnot_GetFormFieldAtPoint', form, pg, pt);
          heap.wasmExports.free(pt);
          if (hit) {
            const n = rawCall(m, 'FPDFAnnot_GetFormFieldName', form, hit, 0, 0);
            const buf = heap.wasmExports.malloc(n);
            rawCall(m, 'FPDFAnnot_GetFormFieldName', form, hit, buf, n);
            fact.hit = new TextDecoder('utf-16le').decode(heap.HEAPU8.slice(buf, buf + n - 2));
            heap.wasmExports.free(buf);
            rawCall(m, 'FPDFPage_CloseAnnot', hit);
          } else fact.hit = null;
          out.push(fact);
        }
        rawCall(m, 'FORM_OnBeforeClosePage', pg, form);
        rawCall(m, 'PDFiumExt_ExitFormFillEnvironment', form);
        rawCall(m, 'PDFiumExt_CloseFormFillInfo', info);
        rawCall(m, 'FPDF_ClosePage', pg);
      }
    } finally {
      await native.closeDocument(meta).toPromise();
    }
    return out;
  });
}

/**
 * A mouse click on a widget forwarded to PDFium's own form handler (the app
 * never does this): what PDFium runs by itself. Returns the Name field's value
 * before and after, and whether the call survived.
 */
export async function pdfiumClick(
  e: Engine,
  bytes: Uint8Array,
  field: string,
): Promise<{ before: string; after: string }> {
  return opened(e, bytes, async (id) => {
    const native = e.native;
    const m = e.mod;
    const doc = await native
      .openDocumentBuffer({ id: `${id}-k`, content: bytes.slice().buffer }, {})
      .toPromise();
    try {
      const page = doc.pages[0]!;
      const value = async () =>
        (await native.getPageAnnoWidgets(doc, page).toPromise()).find(
          (w) => w.field.name === 'Name',
        )?.field.value ?? '?';
      const before = await value();
      const w = (await native.getPageAnnoWidgets(doc, page).toPromise()).find(
        (x) => x.field.name === field,
      )!;
      const docPtr = docPtrOf(native, doc.id);
      const pg = rawCall(m, 'FPDF_LoadPage', docPtr, 0);
      const info = rawCall(m, 'PDFiumExt_OpenFormFillInfo');
      const form = rawCall(m, 'PDFiumExt_InitFormFillEnvironment', docPtr, info);
      rawCall(m, 'FORM_OnAfterLoadPage', pg, form);
      const x = w.rect.origin.x + w.rect.size.width / 2;
      const y = page.size.height - (w.rect.origin.y + w.rect.size.height / 2);
      rawCall(m, 'FORM_OnMouseMove', form, pg, 0, x, y);
      rawCall(m, 'FORM_OnLButtonDown', form, pg, 0, x, y);
      rawCall(m, 'FORM_OnLButtonUp', form, pg, 0, x, y);
      rawCall(m, 'FORM_OnBeforeClosePage', pg, form);
      rawCall(m, 'PDFiumExt_ExitFormFillEnvironment', form);
      rawCall(m, 'PDFiumExt_CloseFormFillInfo', info);
      rawCall(m, 'FPDF_ClosePage', pg);
      return { before, after: await value() };
    } finally {
      await native.closeDocument(doc).toPromise();
    }
  });
}

// ------------------------------------------------------------ pixels

export interface Box {
  name: string;
  page: number;
  rect: [number, number, number, number];
}

/** Every widget's box in the file (page space, y up), from the object layer. */
export async function widgetBoxes(bytes: Uint8Array): Promise<Box[]> {
  const r = await PdfReader.open(bytes, inflateStream);
  const out: Box[] = [];
  for (const [i, p] of (await r.pages()).entries()) {
    const annots = await r.resolve(p.dict.get('Annots'));
    for (const a of Array.isArray(annots) ? annots : []) {
      const d = await r.resolve(a);
      if (!isDict(d) || nameOf(d.get('Subtype')) !== 'Widget') continue;
      const t = await r.resolve(d.get('T'));
      out.push({
        name: t && 'text' in (t as object) ? (t as { text(): string }).text() : '?',
        page: i,
        rect: (await r.resolve(d.get('Rect'))) as Box['rect'],
      });
    }
  }
  return out;
}

/** Pixels inside a box (inset by 2 pt) that are not near white. */
export function ink(img: Raster, pageHeight: number, rect: Box['rect']): number {
  const s = img.scale;
  const x0 = Math.ceil((rect[0] + 2) * s);
  const x1 = Math.floor((rect[2] - 2) * s);
  const y0 = Math.ceil((pageHeight - rect[3] + 2) * s);
  const y1 = Math.floor((pageHeight - rect[1] - 2) * s);
  let n = 0;
  for (let y = Math.max(0, y0); y < Math.min(img.height, y1); y++)
    for (let x = Math.max(0, x0); x < Math.min(img.width, x1); x++) {
      const o = (y * img.width + x) * 4;
      if (
        (img.rgba[o] ?? 255) < 235 ||
        (img.rgba[o + 1] ?? 255) < 235 ||
        (img.rgba[o + 2] ?? 255) < 235
      )
        n++;
    }
  return n;
}

export async function drawn(
  e: Engine,
  bytes: Uint8Array,
  scale = 1,
): Promise<Record<string, { pdfium: number; poppler: number | null; print: number }>> {
  const boxes = await widgetBoxes(bytes);
  const pages = [...new Set(boxes.map((b) => b.page))];
  const out: Record<string, { pdfium: number; poppler: number | null; print: number }> = {};
  const H = 841.89;
  for (const p of pages) {
    const screen = await pdfiumPage(e, bytes, p, scale);
    const flat = await printReady(e, bytes);
    const print = await pdfiumPage(e, flat, p, scale);
    const pop = hasPoppler() ? popplerRaster(bytes, p, scale, true) : null;
    for (const b of boxes.filter((x) => x.page === p))
      out[b.name] = {
        pdfium: ink(screen, H, b.rect),
        poppler: pop ? ink(pop, H, b.rect) : null,
        print: ink(print, H, b.rect),
      };
  }
  return out;
}

/** Export Print-Ready (and M16-08's sheets): every printable widget burned into the page. */
export async function printReady(e: Engine, bytes: Uint8Array): Promise<Uint8Array> {
  return opened(e, bytes, (id) => {
    // The print copy M16-08 builds its sheets from (src/workers/work/printSheets.ts).
    const doc = docPtrOf(e.native, id);
    const count = rawCall(e.mod, 'FPDF_GetPageCount', doc);
    const pages = Array.from({ length: count }, (_, i) => i);
    return flattenForSheets(e.mod, doc, pages, 'on', slice, () => undefined);
  });
}

/** Today's print path (renderBand): accent-blue pixels with markups on and off. */
export async function printBands(
  e: Engine,
  bytes: Uint8Array,
): Promise<Record<'on' | 'off', number>> {
  return opened(e, bytes, (id) => {
    const out = { on: 0, off: 0 };
    for (const markups of ['on', 'off'] as const) {
      const b = renderBand(e.mod, docPtrOf(e.native, id), {
        pageIndex: 0,
        scale: 1,
        region: null,
        top: 0,
        rows: 842,
        markups,
      });
      for (let i = 0; i < b.data.length; i += 4)
        if ((b.data[i] ?? 255) < 100 && (b.data[i + 2] ?? 0) > 200) out[markups]++;
    }
    return out;
  });
}

// ------------------------------------------------------------ Ctrl+S

/** Every save wrote no page content stream, and only the objects listed. */
export async function saveFacts(p: Pack): Promise<{
  untouchedContent: boolean;
  saves: { name: string; tail: number; objects: number[] }[];
}> {
  const own = new Set((await ownStreams(p.original)).flat());
  return {
    untouchedContent: p.saves.every((s) => s.written.every((n) => !own.has(n))),
    saves: p.saves.map((s) => ({ name: s.name, tail: s.tail, objects: s.written })),
  };
}

// ------------------------------------------------------------ redaction

/** A redaction mark over the footer line (no field under it), added as Redact Area does. */
async function markFooter(e: Engine, bytes: Uint8Array): Promise<Uint8Array> {
  const s = await Session.open(e, bytes);
  await s.change(async (ed) => {
    const pages = await ed.r.pages();
    const ref = new PdfRef(pages[0]!.num);
    const page = await dictCopy(ed, ref);
    const rect = [50, 34, 330, 50];
    const mark = ed.add(
      D({
        Type: N('Annot'),
        Subtype: N('Redact'),
        Rect: rect,
        QuadPoints: [
          rect[0]!,
          rect[3]!,
          rect[2]!,
          rect[3]!,
          rect[0]!,
          rect[1]!,
          rect[2]!,
          rect[1]!,
        ],
        NM: S('s37-redact'),
        P: ref,
      }),
    );
    const annots = (await ed.resolve(page.get('Annots'))) as PdfValue[];
    page.set('Annots', [...annots, mark]);
    ed.put(ref.num, page);
  });
  const out = await s.save();
  await s.close();
  return out.bytes;
}

export interface RedactFacts {
  leaks: number;
  removed: string[];
  /** Scripts left in the redacted file (today's sanitize keeps widget scripts). */
  scriptsAfter: { field: string | null; where: string; kind: string }[];
  kindsAfter: Record<string, string>;
  /** With the spike's widget-script strip added: scripts left and the kinds. */
  stripped: { scripts: number; kinds: Record<string, string> };
}

export async function redactFacts(e: Engine, bytes: Uint8Array): Promise<RedactFacts> {
  const marked = await markFooter(e, bytes);
  const o = await applyRedactions(e.mod, e.native, marked, undefined, slice, () => undefined);
  const after = await readFields(o.bytes);
  const stripped = await stripWidgetScripts(e, o.bytes);
  const st = await readFields(stripped);
  return {
    leaks: o.leaks.length,
    removed: o.sanitize.removed,
    scriptsAfter: after.scripts.map((s) => ({ field: s.field, where: s.where, kind: s.kind })),
    kindsAfter: Object.fromEntries(after.fields.map((f) => [f.name, f.kind])),
    stripped: {
      scripts: st.scripts.length,
      kinds: Object.fromEntries(st.fields.map((f) => [f.name, f.kind])),
    },
  };
}

/**
 * What M16-09 adds to the redaction sanitize (spike prototype, written as an
 * extra revision here; in the app it joins sanitize's one pass): every
 * annotation's /AA goes, and an /A that is a script goes.
 */
export async function stripWidgetScripts(e: Engine, bytes: Uint8Array): Promise<Uint8Array> {
  const s = await Session.open(e, bytes);
  await s.change(async (ed) => {
    for (const p of await ed.r.pages()) {
      const annots = await ed.resolve(p.dict.get('Annots'));
      for (const a of Array.isArray(annots) ? annots : []) {
        if (!(a instanceof PdfRef)) continue;
        const d = await dictCopy(ed, a);
        const act = await ed.resolve(d.get('A'));
        let changed = d.delete('AA');
        if (isDict(act) && nameOf(act.get('S')) === 'JavaScript')
          changed = d.delete('A') || changed;
        if (changed) ed.put(a.num, d);
      }
    }
  });
  const out = await s.save();
  await s.close();
  return out.bytes;
}

// ------------------------------------------------------------ certificate signing

export function pyhanko(): string | null {
  const cands = [process.env.PYHANKO, '/tmp/pyh-venv/bin/pyhanko', 'pyhanko'].filter(
    (x): x is string => !!x,
  );
  for (const c of cands) {
    if (c.includes('/') && !existsSync(c)) continue;
    const r = spawnSync(c, ['--version'], {
      encoding: 'utf8',
      env: { ...process.env, PYTHONWARNINGS: 'ignore' },
    });
    if (r.status === 0) return c;
  }
  return null;
}

export interface SignFacts {
  tool: string;
  signedFields: string[];
  /** pyHanko's own validation summary per signature. */
  pyhanko: string[];
  /** Triya PDF's Signatures pane check (PKI.js) of the signed file. */
  triya: { signer: string; integrity: string; revision: number }[];
  bytes: Uint8Array;
}

/** Signs `fields` one after another with a self-made certificate, then validates. */
export async function signElsewhere(
  bytes: Uint8Array,
  fields: string[],
): Promise<SignFacts | null> {
  const tool = pyhanko();
  if (!tool) return null;
  const dir = mkdtempSync(join(tmpdir(), 's37-sign-'));
  const env = { ...process.env, PYTHONWARNINGS: 'ignore' };
  const key = join(dir, 'key.pem');
  const cert = join(dir, 'cert.pem');
  spawnSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-keyout',
      key,
      '-out',
      cert,
      '-days',
      '3650',
      '-nodes',
      '-subj',
      '/CN=S37 Test Signer (self-made)/O=Triya PDF spike',
    ],
    { env },
  );
  let input = join(dir, 'in.pdf');
  writeFileSync(input, bytes);
  for (const [i, f] of fields.entries()) {
    const out = join(dir, `out${String(i)}.pdf`);
    const r = spawnSync(
      tool,
      [
        'sign',
        'addsig',
        '--field',
        f,
        '--existing-only',
        '--reason',
        'S37 certificate check',
        'pemder',
        '--key',
        key,
        '--cert',
        cert,
        '--no-pass',
        input,
        out,
      ],
      { encoding: 'utf8', env },
    );
    if (r.status !== 0) throw new Error(`pyHanko could not sign ${f}: ${r.stderr}`);
    input = out;
  }
  const v = spawnSync(tool, ['sign', 'validate', '--pretty-print', '--trust', cert, input], {
    encoding: 'utf8',
    env,
  });
  const signed = new Uint8Array(readFileSync(input));
  const triya = await checkSignatures(signed, slice, () => undefined);
  return {
    tool: 'pyHanko',
    signedFields: fields,
    pyhanko: (
      v.stdout.match(
        /The signature is judged [A-Z]+|The signature is cryptographically [a-z ]+|signature covers [^.]+/gu,
      ) ?? []
    ).slice(0, 6),
    triya: triya.map((t) => ({ signer: t.signer, integrity: t.integrity, revision: t.revision })),
    bytes: signed,
  };
}

// ------------------------------------------------------------- Combine Files

export interface CombineFacts {
  pages: number;
  renamed: number;
  kinds: Record<string, string>;
  actions: Record<string, string>;
  scripts: Record<string, number>;
  pictures: string[];
  visual: Record<string, string | null>;
  /** Only page 1 of the buttons pack: what happens to "Go to page 2". */
  pageLeftOut: { action: string; ignored: string[] };
  bytes: Uint8Array;
}

const actionText = (f: { action?: { action: unknown } }): string =>
  JSON.stringify(f.action?.action ?? null);

/** Combine Files (D-84) on the four packs, then page 1 of the buttons pack alone. */
export async function combineFacts(packs: readonly Pack[]): Promise<CombineFacts> {
  const parts: CombinePart[] = [];
  for (const p of packs) {
    const reader = await PdfReader.open(p.bytes, inflateStream);
    const n = (await reader.pages()).length;
    parts.push({ reader, title: p.file.replace('.pdf', ''), pages: [...Array(n).keys()] });
  }
  const all = await combine(parts, COMBINE_DEFAULTS, slice, () => undefined);
  const back = await readFields(all.bytes);
  const scripts: Record<string, number> = {};
  for (const s of back.scripts) scripts[s.kind] = (scripts[s.kind] ?? 0) + 1;
  const first = await combine(
    [{ ...parts[0]!, pages: [0] }],
    COMBINE_DEFAULTS,
    slice,
    () => undefined,
  );
  const goTo = (await readFields(first.bytes)).fields.find((f) => f.name === 'GoToPage2');
  return {
    pages: all.pageCount,
    renamed: all.renamed.length,
    kinds: Object.fromEntries(back.fields.map((f) => [f.name, f.kind])),
    actions: Object.fromEntries(
      back.fields.filter((f) => f.kind === 'button').map((f) => [f.name, actionText(f)]),
    ),
    scripts,
    pictures: back.fields.filter((f) => f.hasPicture).map((f) => f.name),
    visual: Object.fromEntries(
      back.fields.filter((f) => f.kind === 'signature').map((f) => [f.name, f.visual ?? null]),
    ),
    pageLeftOut: {
      action: goTo ? actionText(goTo) : 'field missing',
      ignored: goTo?.action?.ignored ?? [],
    },
    bytes: all.bytes,
  };
}
