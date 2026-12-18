// Button and Image fields (M16-09, D-96, ADR-039 Amendment 1): the action
// reader and writer, the appearance's face, and the Work worker's field writer
// on a self-made sheet set, applied and saved as the app does (SaveTracker, one
// incremental Ctrl+S): make a Button and an Image field, put a JPG in, change,
// rename and delete them; a move and resize in the Render worker draws the
// appearance again. Spike S37's pack files read back as they were written.
// Signature and Date fields (M16-10): a visual signature drawn or typed into a
// field's own appearance and cleared, a date field's format, copies of both,
// and the signature count that leaves empty signature fields out.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PdfiumNative } from '@embedpdf/engines/pdfium';
import { PDF_FORM_FIELD_TYPE, type PdfDocumentObject } from '@embedpdf/models';
import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import { beforeAll, describe, expect, it } from 'vitest';
import { pageBytes } from '../../e2e/fixtures/page-corpus/index';
import { actionDict, readAction, resetsField } from '../../src/model/formFields/actions';
import { placeFace, widgetContent } from '../../src/model/formFields/appearance';
import { DATE_FORMATS, dateScripts, IMAGE_PICK } from '../../src/model/formFields/markers';
import type { OwnFieldOp } from '../../src/model/formFields/own';
import {
  D,
  N,
  PdfRef,
  PdfStream,
  PdfString,
  S,
  isDict,
  nameOf,
  type PdfDict,
  type PdfValue,
} from '../../src/model/pdf/objects';
import { PdfReader, inflateStream } from '../../src/model/pdf/reader';
import { exportAppearance } from '../../src/workers/render/freeTextColors';
import { updateOwnWidget } from '../../src/workers/render/ownWidgets';
import {
  acquirePage,
  annotWriter,
  docPtrOf,
  rawCall,
  signedCount,
} from '../../src/workers/render/pdfium';
import { concatBytes } from '../../src/workers/render/save/bytes';
import { SaveTracker } from '../../src/workers/render/save/tracker';
import { editOwnField, readFieldFacts, readOwnFields } from '../../src/workers/work/formFields';
import { Edit } from '../../src/workers/work/pageContent/edit';

const require = createRequire(import.meta.url);
const hasQpdf = spawnSync('qpdf', ['--version']).status === 0;
let mod: WrappedPdfiumModule;
let native: PdfiumNative;
let tracker: SaveTracker;
let seq = 0;

beforeAll(async () => {
  mod = await init({ wasmBinary: readFileSync(require.resolve('@embedpdf/pdfium/pdfium.wasm')) });
  native = new PdfiumNative(mod, { fontFallback: null });
  tracker = new SaveTracker(mod, native);
});

// ------------------------------------------------------------------ actions (pure)

const page = (index: number) => ({ ref: new PdfRef(10 + index), top: 842 });
const pageIndex = (ref: PdfRef) => (ref.num >= 10 && ref.num < 20 ? ref.num - 10 : -1);
const resolve = (v: PdfValue | undefined) => Promise.resolve(v);

describe('a button’s On click action', () => {
  it('writes the four actions as standard action dictionaries and reads them back', async () => {
    const reset = actionDict({ kind: 'reset' }, page);
    expect(nameOf(reset?.get('S'))).toBe('ResetForm');
    expect(reset?.has('Fields')).toBe(false); // every field, as Reset Form
    const goto = actionDict({ kind: 'goto', page: 3 }, page);
    expect(goto?.get('D')).toEqual([new PdfRef(13), N('XYZ'), null, 842, null]);
    const uri = actionDict({ kind: 'uri', uri: ' https://example.com/a ' }, page);
    expect((uri?.get('URI') as PdfString).text()).toBe('https://example.com/a');
    const print = actionDict({ kind: 'print' }, page);
    expect(nameOf(print?.get('N'))).toBe('Print');
    expect(actionDict({ kind: 'none' }, page)).toBeNull();
    for (const [a, want] of [
      [reset, { kind: 'reset' }],
      [goto, { kind: 'goto', page: 3 }],
      [uri, { kind: 'uri', uri: 'https://example.com/a' }],
      [print, { kind: 'print' }],
    ] as const) {
      const read = await readAction(D({ A: a }), resolve, pageIndex);
      expect(read).toEqual({ action: want, from: 'A' });
    }
  });

  it('never writes a link other than a web address', () => {
    expect(() => actionDict({ kind: 'uri', uri: 'javascript:alert(1)' }, page)).toThrow();
    expect(() => actionDict({ kind: 'uri', uri: 'file:///etc/passwd' }, page)).toThrow();
  });

  it('reads buttons made elsewhere: mouse-up actions, some fields, named pages, and the rest', async () => {
    const read = async (w: PdfDict) => (await readAction(w, resolve, pageIndex, named)).action;
    const named = (name: string) => Promise.resolve(name === 'Sheet2' ? 1 : null);
    const up = D({ AA: D({ U: D({ S: N('Named'), N: N('Print') }) }) });
    expect(await readAction(up, resolve, pageIndex)).toEqual({
      action: { kind: 'print' },
      from: 'AA/U',
    });
    const some = D({
      A: D({ S: N('ResetForm'), Fields: [S('Address'), S('Phone')], Flags: 1 }),
    });
    const r = await read(some);
    expect(r).toEqual({ kind: 'reset-some', fields: ['Address', 'Phone'], exclude: true });
    if (r.kind === 'reset-some') {
      expect(resetsField(r, 'Address.City')).toBe(false); // listed, excluded
      expect(resetsField(r, 'Notes')).toBe(true);
    }
    expect(await read(D({ A: D({ S: N('GoTo'), D: S('Sheet2') }) }))).toEqual({
      kind: 'goto',
      page: 1,
    });
    // Scripts, Submit and non-web links are kept and never run.
    for (const a of [
      D({ S: N('JavaScript'), JS: S('this.resetForm();') }),
      D({ S: N('SubmitForm'), F: S('https://example.com/') }),
      D({ S: N('URI'), URI: S('mailto:someone@example.com') }),
      D({ S: N('GoTo') }), // Combine Files without the target page (S37 finding 5)
    ])
      expect(await read(D({ A: a }))).toEqual({ kind: 'other' });
  });
});

// ------------------------------------------------------------------ the appearance's face

describe('the face of a button or image field', () => {
  const look = {
    fill: [1, 1, 1] as const,
    border: [0, 0, 0] as const,
    width: 1,
    style: 'flat' as const,
  };

  it('keeps a label at its size when it fits and shrinks it when it doesn’t', () => {
    expect(placeFace(96, 24, look, 'caption', [0, -2.75, 40, 11]).s).toBe(1);
    expect(placeFace(30, 24, look, 'caption', [0, -2.75, 40, 11]).s).toBeLessThan(1);
  });

  it('fits a picture with its proportions kept, centred', () => {
    const p = placeFace(200, 100, look, 'picture', [0, 0, 400, 300]);
    expect(p.s * 300).toBeCloseTo(98); // the inner box's height
    expect(p.tx).toBeCloseTo(1 + (198 - 400 * p.s) / 2);
    expect(
      widgetContent(200, 100, look, { name: 'Pic', kind: 'picture', bbox: [0, 0, 400, 300] }),
    ).toContain('/Pic Do');
  });
});

// ------------------------------------------------------------------ the field writer

/** A document as the app holds it: opened, changed through the Work worker's route, saved. */
class Doc {
  doc!: PdfDocumentObject;
  saved: Uint8Array;
  constructor(bytes: Uint8Array) {
    this.saved = bytes;
  }
  async open(): Promise<this> {
    const id = `own-${String(++seq)}`;
    this.doc = await native
      .openDocumentBuffer({ id, content: this.saved.slice().buffer })
      .toPromise();
    tracker.opened(id, this.saved);
    await tracker.securityReady(id);
    return this;
  }
  async reader(): Promise<PdfReader> {
    const snap = await tracker.snapshot(this.doc.id);
    return PdfReader.open(concatBytes([this.saved, snap.tail]), inflateStream);
  }
  async edit(op: OwnFieldOp): Promise<void> {
    const e = new Edit(await this.reader());
    await editOwnField(e, op);
    this.doc = await tracker.applyObjects(this.doc.id, e.objects(), e.firstNew, 'modify');
  }
  async save(): Promise<Uint8Array> {
    const s = await tracker.save(this.doc.id);
    tracker.commit(this.doc.id, s.tail.length);
    this.saved = concatBytes([this.saved, s.tail]);
    return this.saved;
  }
  async widgets(pageIndex: number) {
    const p = this.doc.pages[pageIndex];
    if (!p) throw new Error('no page');
    return native.getPageAnnoWidgets(this.doc, p).toPromise();
  }
}

function qpdfOk(bytes: Uint8Array): boolean {
  if (!hasQpdf) return true;
  const dir = mkdtempSync(join(tmpdir(), 'own-'));
  const f = join(dir, 'x.pdf');
  writeFileSync(f, bytes);
  return spawnSync('qpdf', ['--check', f]).status === 0;
}

/** Every script action in the file (whatever refers to it). */
async function scripts(bytes: Uint8Array): Promise<string[]> {
  const r = await PdfReader.open(bytes, inflateStream);
  const out: string[] = [];
  const look = async (v: PdfValue | undefined): Promise<void> => {
    if (v instanceof PdfStream || !isDict(v)) return;
    if (nameOf(v.get('S')) === 'JavaScript') {
      const js = await r.resolve(v.get('JS'));
      out.push(js instanceof PdfString ? js.text() : '(stream)');
    }
    for (const x of v.values()) if (isDict(x)) await look(x);
  };
  for (const num of r.xref.keys()) await look(await r.get(num).catch(() => null));
  return out;
}

const PHOTO = new Uint8Array(
  readFileSync(new URL('../../e2e/fixtures/self-made/images/site-photo-1.jpg', import.meta.url)),
);

describe('the field writer on a sheet set', () => {
  it('makes a Button and an Image field that other readers and PDFium see as push buttons', async () => {
    const d = await new Doc(pageBytes('01_sheet_set_A3_6_sheets.pdf')).open();
    await d.edit({
      op: 'create',
      kind: 'button',
      page: 0,
      rect: [40, 40, 136, 64],
      nm: 'btn-1',
      name: 'Button1',
      props: { label: 'Go to sheet 3', action: { kind: 'goto', page: 2 }, tooltip: 'Next' },
    });
    await d.edit({
      op: 'create',
      kind: 'image',
      page: 0,
      rect: [200, 40, 344, 148],
      nm: 'img-1',
      name: 'Image1',
      props: {},
    });
    const bytes = await d.save();
    expect(qpdfOk(bytes)).toBe(true);
    const facts = await readOwnFields(await PdfReader.open(bytes, inflateStream));
    expect(facts.map((f) => [f.id, f.name, f.kind, f.page])).toEqual([
      ['btn-1', 'Button1', 'button', 0],
      ['img-1', 'Image1', 'image', 0],
    ]);
    const button = facts[0];
    expect(button?.label).toBe('Go to sheet 3');
    expect(button?.action).toEqual({ kind: 'goto', page: 2 });
    expect(button?.tooltip).toBe('Next');
    expect(button?.visibility).toBe('shown');
    const widgets = await d.widgets(0);
    expect(widgets.map((w) => [w.id, w.field.name, w.field.type])).toEqual([
      ['btn-1', 'Button1', PDF_FORM_FIELD_TYPE.PUSHBUTTON],
      ['img-1', 'Image1', PDF_FORM_FIELD_TYPE.PUSHBUTTON],
    ]);
    // Only the Image field's fixed marker: Triya writes no other script (D-96).
    expect(await scripts(bytes)).toEqual([IMAGE_PICK]);

    // Duplicate (M16-05): copies with the same label, action and look, new names.
    await d.edit({
      op: 'duplicate',
      items: [
        { id: 'btn-1', page: 0, nm: 'btn-2', name: 'Button2', rect: [50, 30, 170, 56] },
        { id: 'img-1', page: 0, nm: 'img-2', name: 'Image2', rect: [210, 30, 354, 138] },
      ],
    });
    const again = await d.save();
    const copies = (await readOwnFields(await PdfReader.open(again, inflateStream))).slice(2);
    expect(copies.map((f) => [f.id, f.name, f.kind, f.label, f.action, f.tooltip])).toEqual([
      ['btn-2', 'Button2', 'button', 'Go to sheet 3', { kind: 'goto', page: 2 }, 'Next'],
      ['img-2', 'Image2', 'image', '', { kind: 'none' }, ''],
    ]);
    expect(await scripts(again)).toEqual([IMAGE_PICK, IMAGE_PICK]);
    expect(qpdfOk(again)).toBe(true);
  });

  it('puts a JPG in as it is, clears it, and changes, renames and deletes the fields', async () => {
    const d = await new Doc(pageBytes('01_sheet_set_A3_6_sheets.pdf')).open();
    const make = (kind: 'button' | 'image', nm: string, name: string, x: number) =>
      d.edit({ op: 'create', kind, page: 1, rect: [x, 40, x + 120, 120], nm, name, props: {} });
    await make('button', 'b', 'Button1', 40);
    await make('image', 'i', 'Image1', 200);
    await d.edit({ op: 'picture', id: 'i', page: 1, image: PHOTO.slice().buffer });
    let bytes = await d.save();
    const r = await PdfReader.open(bytes, inflateStream);
    const jpeg = [...r.xref.keys()].map((n) => r.get(n));
    const images = (await Promise.all(jpeg)).filter(
      (v): v is PdfStream => v instanceof PdfStream && nameOf(v.dict.get('Filter')) === 'DCTDecode',
    );
    expect(images).toHaveLength(1);
    expect(images[0]?.raw).toEqual(PHOTO); // no re-encoding (ADR-039 Amendment 1)
    expect((await readOwnFields(r)).find((f) => f.id === 'i')?.hasPicture).toBe(true);

    await d.edit({ op: 'clearPicture', id: 'i', page: 1 });
    // A name in use is refused; the field keeps its own.
    await expect(
      d.edit({ op: 'update', id: 'b', page: 1, props: { name: 'Image1' } }),
    ).rejects.toMatchObject({ code: 'field-name-taken' });
    await d.edit({
      op: 'update',
      id: 'b',
      page: 1,
      props: {
        name: 'Print form',
        label: 'Print',
        action: { kind: 'print' },
        readOnly: true,
        visibility: 'noPrint',
        look: { fill: '#2563EB', border: null, width: 0, style: 'flat' },
        caption: { font: 'times', size: 14, color: '#FFFFFF' },
      },
    });
    bytes = await d.save();
    let facts = await readOwnFields(await PdfReader.open(bytes, inflateStream));
    expect(facts.find((f) => f.id === 'i')?.hasPicture).toBe(false);
    expect(facts.find((f) => f.id === 'b')).toMatchObject({
      name: 'Print form',
      label: 'Print',
      action: { kind: 'print' },
      readOnly: true,
      visibility: 'noPrint',
      look: { fill: '#2563EB', border: null, style: 'flat' },
      caption: { font: 'times', size: 14, color: '#FFFFFF' },
    });

    await d.edit({ op: 'delete', items: [{ id: 'b', page: 1 }] });
    bytes = await d.save();
    expect(qpdfOk(bytes)).toBe(true);
    facts = await readOwnFields(await PdfReader.open(bytes, inflateStream));
    expect(facts.map((f) => f.id)).toEqual(['i']);
    expect((await d.widgets(1)).map((w) => w.id)).toEqual(['i']);
  });

  it('draws a resized button again at its new size, its label unstretched (Render worker)', async () => {
    const d = await new Doc(pageBytes('03_letterhead_A4.pdf')).open();
    await d.edit({
      op: 'create',
      kind: 'button',
      page: 0,
      rect: [100, 600, 196, 624],
      nm: 'b',
      name: 'Button1',
      props: { label: 'Submit' },
    });
    const [w] = await d.widgets(0);
    if (!w) throw new Error('no widget');
    const p = d.doc.pages[0];
    await updateOwnWidget(mod, native, [
      d.doc,
      p,
      { ...w, rect: { origin: w.rect.origin, size: { width: 192, height: 48 } } },
    ]);
    const ref = acquirePage(native, d.doc.id, 0);
    try {
      const a = annotWriter(native).byName(ref.pagePtr, 'b');
      const exported = exportAppearance(mod, a);
      rawCall(mod, 'FPDFPage_CloseAnnot', a);
      expect(exported?.ex.bbox).toEqual([0, 0, 192, 48]);
      // The label's own form, placed once at its size (not scaled twice as wide).
      const content = new TextDecoder('latin1').decode(exported?.ex.data);
      expect(content).toContain('EPDFWRAP');
    } finally {
      ref.release();
    }
    const bytes = await d.save();
    const facts = await readOwnFields(await PdfReader.open(bytes, inflateStream));
    expect(facts[0]?.label).toBe('Submit');
    expect(qpdfOk(bytes)).toBe(true);
  });
});

// ------------------------------------------------------------------ files made elsewhere

const pack = (file: string) =>
  new Uint8Array(
    readFileSync(new URL(`../../Synthetic PDF Corpus/forms/interop/${file}`, import.meta.url)),
  );

describe('spike S37’s pack files read back', () => {
  it('reads every button’s action, the image fields and the signature fields', async () => {
    const read = async (file: string) =>
      readOwnFields(await PdfReader.open(pack(file), inflateStream));
    const buttons = await read('S37_1_buttons.pdf');
    expect(buttons.slice(0, 4).map((b) => b.action)).toEqual([
      { kind: 'reset' },
      { kind: 'goto', page: 1 },
      { kind: 'uri', uri: 'https://example.com/' },
      { kind: 'print' },
    ]);
    expect(buttons.find((b) => b.readOnly)?.name).toBe('ReadOnly');
    const images = await read('S37_2_image_fields.pdf');
    expect(images.map((f) => [f.kind, f.hasPicture])).toEqual([
      ['image', false],
      ['image', true],
      ['image', true],
    ]);
    expect((await read('S37_4_signature_fields.pdf')).map((f) => [f.kind, f.signed])).toEqual([
      ['signature', false],
      ['signature', false],
      ['signature', false],
    ]);
    expect((await read('S37_5_signed_elsewhere.pdf')).filter((f) => f.signed)).toHaveLength(2);
  });

  it('finds only the fixed marker scripts in the pack (dates and pictures)', async () => {
    const allowed = new Set([
      IMAGE_PICK,
      ...DATE_FORMATS.flatMap((f) => Object.values(dateScripts(f.id))),
    ]);
    for (const file of ['S37_2_image_fields.pdf', 'S37_3_date_fields.pdf'])
      for (const js of await scripts(pack(file))) expect(allowed.has(js)).toBe(true);
  });
});

// ------------------------------------------------------------------ Signature and Date (M16-10)

/** The page's Triya data for visual signatures (/Signatures by id), as saved. */
async function signatureData(bytes: Uint8Array, page: number): Promise<string[]> {
  const r = await PdfReader.open(bytes, inflateStream);
  const p = (await r.pages())[page];
  const pi = p ? await r.resolve(p.dict.get('PieceInfo')) : undefined;
  const tp = isDict(pi) ? await r.resolve(pi.get('TriyaPDF')) : undefined;
  const priv = isDict(tp) ? await r.resolve(tp.get('Private')) : undefined;
  const sigs = isDict(priv) ? await r.resolve(priv.get('Signatures')) : undefined;
  return isDict(sigs) ? [...sigs.keys()] : [];
}

describe('Signature and Date fields (M16-10)', () => {
  it('makes an empty signature field and a date field, then signs, clears and copies them', async () => {
    const d = await new Doc(pageBytes('01_sheet_set_A3_6_sheets.pdf')).open();
    await d.edit({
      op: 'create',
      kind: 'signature',
      page: 0,
      rect: [40, 40, 220, 88],
      nm: 'sig-1',
      name: 'Signature1',
      props: {},
    });
    await d.edit({
      op: 'create',
      kind: 'date',
      page: 0,
      rect: [240, 40, 350, 64],
      nm: 'date-1',
      name: 'Date1',
      props: {},
      format: 'dmy',
    });
    let bytes = await d.save();
    expect(qpdfOk(bytes)).toBe(true);
    let facts = await readFieldFacts(await PdfReader.open(bytes, inflateStream));
    expect(facts.fields.map((f) => [f.id, f.kind, f.signed, f.hasPicture])).toEqual([
      ['sig-1', 'signature', false, false],
    ]);
    expect(facts.dates).toEqual([
      {
        id: 'date-1',
        page: 0,
        name: 'Date1',
        pattern: 'dd/mm/yyyy',
        format: 'dmy',
        readable: true,
      },
    ]);
    expect((await d.widgets(0)).map((w) => [w.id, w.field.type])).toEqual([
      ['sig-1', PDF_FORM_FIELD_TYPE.SIGNATURE],
      ['date-1', PDF_FORM_FIELD_TYPE.TEXTFIELD],
    ]);
    // Only the two fixed date scripts (D-96); an empty signature field is no signature.
    expect(await scripts(bytes)).toEqual(Object.values(dateScripts('dmy')));
    expect(signedCount(mod, docPtrOf(native, d.doc.id))).toBe(0);

    // A drawn signature: the strokes are the face of the field's own appearance.
    await d.edit({
      op: 'sign',
      id: 'sig-1',
      page: 0,
      mark: {
        kind: 'ink',
        strokes: [
          [10, 40, 30, 10, 50, 40, 70, 12],
          [90, 30, 140, 28],
        ],
        width: 3,
        color: '#0B3D91',
      },
    });
    bytes = await d.save();
    facts = await readFieldFacts(await PdfReader.open(bytes, inflateStream));
    expect(facts.fields[0]).toMatchObject({ hasPicture: true, signed: false });
    expect(await signatureData(bytes, 0)).toEqual(['sig-1']);
    expect(signedCount(mod, docPtrOf(native, d.doc.id))).toBe(0);
    const ref = acquirePage(native, d.doc.id, 0);
    try {
      const a = annotWriter(native).byName(ref.pagePtr, 'sig-1');
      const content = new TextDecoder('latin1').decode(exportAppearance(mod, a)?.ex.data);
      rawCall(mod, 'FPDFPage_CloseAnnot', a);
      expect(content).toContain('/Pic Do');
    } finally {
      ref.release();
    }

    // Resized in the Render worker: the signature stays, fitted to the new box.
    const [w] = await d.widgets(0);
    if (!w) throw new Error('no widget');
    await updateOwnWidget(mod, native, [
      d.doc,
      d.doc.pages[0],
      { ...w, rect: { origin: w.rect.origin, size: { width: 240, height: 60 } } },
    ]);
    bytes = await d.save();
    expect((await readOwnFields(await PdfReader.open(bytes, inflateStream)))[0]?.hasPicture).toBe(
      true,
    );

    // Clear Signature, then an image of a signature (a JPG goes in as it is; PNGs are
    // decoded by the browser's worker, the e2e tests).
    await d.edit({ op: 'clearSignature', id: 'sig-1', page: 0 });
    bytes = await d.save();
    expect((await readOwnFields(await PdfReader.open(bytes, inflateStream)))[0]?.hasPicture).toBe(
      false,
    );
    expect(await signatureData(bytes, 0)).toEqual([]);
    await d.edit({
      op: 'sign',
      id: 'sig-1',
      page: 0,
      mark: { kind: 'picture', bytes: PHOTO.slice().buffer },
    });

    // A date field's format changes; taken away, it is a plain text field.
    await d.edit({ op: 'dateFormat', id: 'date-1', page: 0, format: 'dmony' });
    bytes = await d.save();
    facts = await readFieldFacts(await PdfReader.open(bytes, inflateStream));
    expect(facts.fields[0]?.hasPicture).toBe(true);
    expect(facts.dates.map((x) => [x.pattern, x.format])).toEqual([['dd mmm yyyy', 'dmony']]);

    // Copies: an empty signature field, and a date field with the same format.
    await d.edit({
      op: 'duplicate',
      items: [
        { id: 'sig-1', page: 0, nm: 'sig-2', name: 'Signature2', rect: [50, 100, 230, 148] },
        { id: 'date-1', page: 0, nm: 'date-2', name: 'Date2', rect: [250, 100, 360, 124] },
      ],
    });
    bytes = await d.save();
    facts = await readFieldFacts(await PdfReader.open(bytes, inflateStream));
    expect(facts.fields.map((f) => [f.id, f.kind, f.hasPicture])).toEqual([
      ['sig-1', 'signature', true],
      ['sig-2', 'signature', false],
    ]);
    expect(facts.dates.map((x) => [x.id, x.name, x.format])).toEqual([
      ['date-1', 'Date1', 'dmony'],
      ['date-2', 'Date2', 'dmony'],
    ]);
    await d.edit({ op: 'dateFormat', id: 'date-2', page: 0, format: null });
    // Deleted with its field, the visual signature leaves the page's Triya data.
    await d.edit({ op: 'delete', items: [{ id: 'sig-1', page: 0 }] });
    bytes = await d.save();
    facts = await readFieldFacts(await PdfReader.open(bytes, inflateStream));
    expect(facts.dates.map((x) => x.id)).toEqual(['date-1']);
    expect(await signatureData(bytes, 0)).toEqual([]);
    expect(qpdfOk(bytes)).toBe(true);
    expect(await scripts(bytes)).toEqual(Object.values(dateScripts('dmony')));
  });

  it('counts only certificate signatures, and never changes a signed field (S37 pack)', async () => {
    const empty = await new Doc(pack('S37_4_signature_fields.pdf')).open();
    expect(rawCall(mod, 'FPDF_GetSignatureCount', docPtrOf(native, empty.doc.id))).toBe(3);
    expect(signedCount(mod, docPtrOf(native, empty.doc.id))).toBe(0);
    // Route (b) as the spike wrote it: Triya data names the visual signature.
    const read = await readOwnFields(await PdfReader.open(empty.saved, inflateStream));
    expect(read.map((f) => [f.name, f.hasPicture])).toEqual([
      ['Signature1', false],
      ['Signature2', false],
      ['Signature3', true],
    ]);
    const signed = await new Doc(pack('S37_5_signed_elsewhere.pdf')).open();
    expect(signedCount(mod, docPtrOf(native, signed.doc.id))).toBe(2);
    const facts = await readOwnFields(await PdfReader.open(signed.saved, inflateStream));
    const sig = facts.find((f) => f.signed);
    if (!sig) throw new Error('no signed field');
    expect(sig.hasPicture).toBe(false);
    await expect(
      signed.edit({ op: 'clearSignature', id: sig.id, page: sig.page }),
    ).rejects.toMatchObject({ code: 'field-signed' });
    await expect(
      signed.edit({ op: 'update', id: sig.id, page: sig.page, props: { name: 'Moved' } }),
    ).rejects.toMatchObject({ code: 'field-signed' });
  });

  it('reads the S37 date fields made elsewhere by their pattern', async () => {
    const { dates } = await readFieldFacts(
      await PdfReader.open(pack('S37_3_date_fields.pdf'), inflateStream),
    );
    expect(dates.map((x) => [x.name, x.format, x.readable])).toEqual([
      ['Date1', 'iso', true],
      ['Date2', 'dmy', true],
      ['Date3', 'mdy', true],
      ['Date4', 'dmony', true],
    ]);
  });
});
