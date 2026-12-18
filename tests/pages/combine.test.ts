// Combine Files (M15-09, D-84): the field rename rule (test-first), then the
// Work worker's combine on self-made files: markup layers joined by name and
// drawing layers grouped per file (layer corpus), form fields kept with
// clashing names renamed or dropped, comments dropped with links kept, one
// bookmark per file with its own bookmarks under it, sheet names kept, an
// encrypted source, and a page used twice. Every result opens in PDFium and
// passes qpdf --check.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { PdfiumNative } from '@embedpdf/engines/pdfium';
import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import { beforeAll, describe, expect, it } from 'vitest';
import { fullFormPdf, richOutlinePdf, simplePdf } from '../../e2e/fixtures/generate';
import { LAYER_PASSWORDS, layerFileBytes } from '../../e2e/fixtures/layer-corpus/index';
import { pageBytes } from '../../e2e/fixtures/page-corpus/index';
import { COMBINE_DEFAULTS, fieldRenames, type CombineOptions } from '../../src/model/combine';
import { MARKUP_HEADING, readLayers, readMarkupLayers } from '../../src/model/ocg';
import { PdfRef, PdfString, isDict, nameOf, type PdfDict } from '../../src/model/pdf/objects';
import { PdfReader, inflateStream } from '../../src/model/pdf/reader';
import { docPtrOf, rawCall } from '../../src/workers/render/pdfium';
import { combine, type CombinePart } from '../../src/workers/work/combine';
import { readOutline } from '../../src/workers/work/outline';
import { readOwnFields } from '../../src/workers/work/formFields';
import { readSheetNames } from '../../src/workers/work/sheetNames';

const require = createRequire(import.meta.url);
const hasQpdf = spawnSync('qpdf', ['--version']).status === 0;
const slice = { checkpoint: () => Promise.resolve(), signal: new AbortController().signal };
let mod: WrappedPdfiumModule;
let native: PdfiumNative;
let seq = 0;

beforeAll(async () => {
  mod = await init({ wasmBinary: readFileSync(require.resolve('@embedpdf/pdfium/pdfium.wasm')) });
  native = new PdfiumNative(mod, { fontFallback: null });
});

async function part(
  bytes: Uint8Array,
  title: string,
  pages?: number[],
  password?: string,
): Promise<CombinePart> {
  const reader = await PdfReader.open(bytes, inflateStream, password ? { password } : {});
  const count = (await reader.pages()).length;
  return {
    reader,
    title,
    pages: pages ?? Array.from({ length: count }, (_, i) => i),
    sheets: await readSheetNames(reader, count),
  };
}

async function run(parts: CombinePart[], opts: Partial<CombineOptions> = {}) {
  let n = 0;
  return combine(parts, { ...COMBINE_DEFAULTS, ...opts }, slice, () => undefined, {
    now: new Date(Date.UTC(2026, 10, 30)),
    newNm: () => `fresh-${String(++n)}`,
  });
}

/** PDFium's page count of `bytes` (null: it can't open them). */
async function pdfiumPages(bytes: Uint8Array): Promise<number | null> {
  try {
    const doc = await native
      .openDocumentBuffer({ id: `c${String(++seq)}`, content: bytes.slice().buffer })
      .toPromise();
    const n = rawCall(mod, 'FPDF_GetPageCount', docPtrOf(native, doc.id));
    await native.closeDocument(doc).toPromise();
    return n;
  } catch {
    return null;
  }
}

function qpdfOk(bytes: Uint8Array): boolean {
  if (!hasQpdf) return true;
  const f = join(mkdtempSync(join(tmpdir(), 'combine-')), 'out.pdf');
  writeFileSync(f, bytes);
  const r = spawnSync('qpdf', ['--check', f], { encoding: 'utf8' });
  if (r.status !== 0) console.error(r.stdout, r.stderr);
  return r.status === 0;
}

/** Every annotation of the result: page index and dictionary. */
async function annots(r: PdfReader): Promise<{ page: number; dict: PdfDict }[]> {
  const out: { page: number; dict: PdfDict }[] = [];
  const pages = await r.pages();
  for (let p = 0; p < pages.length; p++) {
    const list = await r.resolve(pages[p]?.dict.get('Annots'));
    if (Array.isArray(list))
      for (const a of list) {
        const d = await r.resolve(a);
        if (isDict(d)) out.push({ page: p, dict: d });
      }
  }
  return out;
}

const text = (v: unknown): string => (v instanceof PdfString ? v.text() : '');

describe('field renames (model/combine)', () => {
  it('renames a name an earlier file uses, the first file keeps its own', () => {
    expect(
      fieldRenames([
        ['name', 'date', 'name'],
        ['name', 'total'],
        ['name', 'date', 'name_2'],
      ]),
    ).toEqual([
      { part: 1, from: 'name', to: 'name_2' },
      { part: 2, from: 'name', to: 'name_3' },
      { part: 2, from: 'date', to: 'date_2' },
      { part: 2, from: 'name_2', to: 'name_2_2' },
    ]);
  });

  it('nothing to rename when the names differ', () => {
    expect(fieldRenames([['a'], ['b'], []])).toEqual([]);
  });
});

describe('combine (Work worker)', () => {
  it('joins markup layers by name and groups each file’s drawing layers under its name', async () => {
    const plan = await part(layerFileBytes('01_cad_plan_8_layers.pdf'), 'Plan');
    const marked = await part(layerFileBytes('03_markups_on_layers.pdf'), 'Marked');
    const again = await part(layerFileBytes('03_markups_on_layers.pdf'), 'Marked again');
    const r = await run([plan, marked, again]);
    expect(await pdfiumPages(r.bytes)).toBe(3);
    expect(qpdfOk(r.bytes)).toBe(true);

    const { layers } = await readLayers(r.bytes, inflateStream);
    const heading = (h: string) => layers.filter((l) => l.heading === h).map((l) => l.name);
    expect(heading('Plan')).toHaveLength(12);
    expect(heading('Plan')).toContain('Title block (locked)');
    expect(heading('Marked')).toEqual(heading('Marked again'));
    // The two files' markup layers are one set.
    const markups = layers.filter((l) => l.heading === MARKUP_HEADING);
    expect(markups.map((l) => l.name)).toEqual([
      'Markups',
      'Site walk',
      'Measurements',
      'Approved (locked)',
      'Hidden review',
    ]);
    const byName = new Map(markups.map((l) => [l.name, l]));
    expect(byName.get('Site walk')?.parent).toBe(byName.get('Markups')?.id);
    expect(byName.get('Hidden review')?.on).toBe(false);
    expect(byName.get('Approved (locked)')?.locked).toBe(true);
    expect(layers.find((l) => l.name === 'Viewport frames (no print)')?.print).toBe('never');

    // Both files' markups point to the joined layers; the second copy's /NM are new.
    const ids = new Set(markups.map((l) => l.id));
    const on = await readMarkupLayers(r.bytes, inflateStream, ids);
    expect(on.filter((m) => m.page === 1).length).toBe(on.filter((m) => m.page === 2).length);
    expect(on.length).toBeGreaterThan(4);
    for (const m of on) for (const g of m.groups) expect(ids.has(g)).toBe(true);
    expect(new Set(on.map((m) => m.nm)).size).toBe(on.length);
  });

  it('keeps form fields and renames clashing names, or drops them', async () => {
    const form = fullFormPdf();
    const r = await run([await part(form, 'Form A'), await part(form, 'Form B')]);
    expect(qpdfOk(r.bytes)).toBe(true);
    expect(r.renamed.map((x) => `${x.from}→${x.to}`)).toEqual(
      expect.arrayContaining(['name→name_2', 'choice→choice_2', 'material→material_2']),
    );
    expect(r.renamed.every((x) => x.part === 1)).toBe(true);
    const reader = await PdfReader.open(r.bytes);
    const catalog = await reader.resolve(reader.trailer.get('Root'));
    const acro = isDict(catalog) ? await reader.resolve(catalog.get('AcroForm')) : undefined;
    const fields = isDict(acro) ? await reader.resolve(acro.get('Fields')) : undefined;
    const names: string[] = [];
    for (const f of Array.isArray(fields) ? fields : [])
      names.push(text(((await reader.resolve(f)) as PdfDict).get('T')));
    expect(names).toHaveLength(16);
    expect(new Set(names).size).toBe(16);
    // The radio group's widgets point at their own copy of the field.
    const widgets = (await annots(reader)).filter(
      (a) => nameOf(a.dict.get('Subtype')) === 'Widget',
    );
    const radios = widgets.filter((w) => w.dict.get('Parent') instanceof PdfRef);
    expect(radios).toHaveLength(4);
    for (const w of radios) {
      const parent = await reader.resolve(w.dict.get('Parent'));
      expect(text(isDict(parent) ? parent.get('T') : null)).toBe(
        w.page === 0 ? 'choice' : 'choice_2',
      );
    }

    const dropped = await run([await part(form, 'Form A')], { fields: false });
    const dr = await PdfReader.open(dropped.bytes);
    const cat = await dr.resolve(dr.trailer.get('Root'));
    expect(isDict(cat) && cat.has('AcroForm')).toBe(false);
    expect(await annots(dr)).toHaveLength(0);
    expect(qpdfOk(dropped.bytes)).toBe(true);
  });

  it('renames clashing buttons and keeps their actions, each copy going to its own pages (M16-09)', async () => {
    const buttons = new Uint8Array(
      readFileSync(
        new URL('../../Synthetic PDF Corpus/forms/interop/S37_1_buttons.pdf', import.meta.url),
      ),
    );
    const r = await run([await part(buttons, 'A'), await part(buttons, 'B')]);
    expect(qpdfOk(r.bytes)).toBe(true);
    expect(r.renamed.map((x) => `${x.from}→${x.to}`)).toEqual(
      expect.arrayContaining(['ResetForm→ResetForm_2', 'GoToPage2→GoToPage2_2']),
    );
    const own = await readOwnFields(await PdfReader.open(r.bytes, inflateStream));
    const go = own.filter((f) => f.name.startsWith('GoToPage2'));
    expect(go.map((f) => [f.name, f.page, f.action])).toEqual([
      ['GoToPage2', 0, { kind: 'goto', page: 1 }],
      ['GoToPage2_2', 2, { kind: 'goto', page: 3 }],
    ]);
  });

  it('drops comments but keeps links', async () => {
    const r = await run([await part(layerFileBytes('04_offpage_markups_and_links.pdf'), 'Links')], {
      comments: false,
    });
    const reader = await PdfReader.open(r.bytes);
    const kinds = new Set((await annots(reader)).map((a) => nameOf(a.dict.get('Subtype'))));
    expect([...kinds]).toEqual(['Link']);
    expect(qpdfOk(r.bytes)).toBe(true);
  });

  it('one bookmark per file, the file’s own bookmarks under it, pages left out dropped', async () => {
    const r = await run([
      await part(richOutlinePdf(), 'Rich', [0, 1]),
      await part(simplePdf(3), 'Simple', [2]),
    ]);
    expect(await pdfiumPages(r.bytes)).toBe(3);
    expect(qpdfOk(r.bytes)).toBe(true);
    const outline = await readOutline(await PdfReader.open(r.bytes));
    expect(outline.map((o) => o.title)).toEqual(['Rich', 'Simple']);
    const titles = outline[0]?.children.map((c) => c.title);
    // "Last" went to page 3, which was left out; the script is never copied.
    expect(titles).toEqual(['Named destination', 'Web link', 'Other file', 'Red bold, closed']);
    const page = (o: unknown) =>
      (o as { target?: { destination?: { pageIndex?: number } } }).target?.destination?.pageIndex;
    expect(page(outline[0]?.children[0])).toBe(1);
    expect(page(outline[1])).toBe(2);

    const none = await run([await part(richOutlinePdf(), 'Rich')], { bookmarks: false });
    expect(await readOutline(await PdfReader.open(none.bytes))).toEqual([]);
  });

  it('keeps sheet names', async () => {
    const sheets = await part(pageBytes('07_sheet_names_written.pdf'), 'Sheets', [1, 0]);
    const r = await run([sheets, await part(simplePdf(1), 'Cover')]);
    const reader = await PdfReader.open(r.bytes);
    const names = await readSheetNames(reader, 3);
    expect(names[0]).toEqual(sheets.sheets?.[1]);
    expect(names[1]).toEqual(sheets.sheets?.[0]);
    expect(names[0]?.number).not.toBe('');
    expect(names[2]).toEqual({ number: '', title: '' });
    expect(qpdfOk(r.bytes)).toBe(true);
  });

  it('reads an encrypted source with its password; the result is not encrypted', async () => {
    const pw = LAYER_PASSWORDS['05_encrypted_layers.pdf']?.owner ?? '';
    const r = await run([
      await part(layerFileBytes('05_encrypted_layers.pdf'), 'Locked', undefined, pw),
    ]);
    const reader = await PdfReader.open(r.bytes);
    expect(reader.encrypted).toBe(false);
    expect(await pdfiumPages(r.bytes)).toBe(1);
    const { layers } = await readLayers(r.bytes, inflateStream);
    expect(layers.length).toBeGreaterThan(5);
    expect(qpdfOk(r.bytes)).toBe(true);
  });

  it('a page used twice gets its own annotations each time', async () => {
    const r = await run([await part(layerFileBytes('03_markups_on_layers.pdf'), 'Twice', [0, 0])]);
    expect(await pdfiumPages(r.bytes)).toBe(2);
    const all = await annots(await PdfReader.open(r.bytes));
    const first = all.filter((a) => a.page === 0).length;
    expect(first).toBeGreaterThan(0);
    expect(all.filter((a) => a.page === 1).length).toBe(first);
    const nms = all.map((a) => text(a.dict.get('NM'))).filter((s) => s !== '');
    expect(new Set(nms).size).toBe(nms.length);
    expect(qpdfOk(r.bytes)).toBe(true);
  });
});
