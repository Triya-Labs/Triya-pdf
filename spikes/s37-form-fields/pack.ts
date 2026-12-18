/* eslint-disable @typescript-eslint/no-non-null-assertion -- spike code: pack entries known to exist */
// Spike S37 (M16-02): the owner pack. Self-made A4 pages (rule 13) with the
// four new field kinds written by our object layer exactly as the app would
// (Session.change = one undo step through SaveTracker.applyObjects; Ctrl+S =
// the narrow incremental tail), then filled the way Triya PDF fills them:
// pictures by the object layer, a date through PDFium's form API (as the
// Form layer types it), visual signatures by both routes.
import type { PdfWidgetAnnoObject } from '@embedpdf/models';
import { winAnsi } from '../../e2e/fixtures/comparison-corpus/fonts.ts';
import { Doc, num } from '../../e2e/fixtures/comparison-corpus/pdf.ts';
import { PdfRef } from '../../src/model/pdf/objects.ts';
import type { Engine } from '../s34-measure-markups/engine.ts';
import { Session, type SaveResult } from '../s36-page-content/session.ts';
import type { BoxLook, CaptionLook, RGB } from './appearance.ts';
import {
  addButton,
  addDateField,
  addImageField,
  addSignatureField,
  setImage,
  signatureAsStamp,
  signatureInWidget,
  type Rect,
} from './fields.ts';
import { DATE_FORMATS, formatDate } from './markers.ts';
import { badge, scribble, sitePhoto } from './pictures.ts';

export const A4 = { w: 595.28, h: 841.89 };
export const FILES = {
  buttons: 'S37_1_buttons.pdf',
  images: 'S37_2_image_fields.pdf',
  dates: 'S37_3_date_fields.pdf',
  signatures: 'S37_4_signature_fields.pdf',
  signed: 'S37_5_signed_elsewhere.pdf',
} as const;

export interface Step {
  name: string;
  objects: number;
  ms: { build: number; apply: number };
}
export interface Pack {
  file: string;
  bytes: Uint8Array;
  /** The file before any field was added. */
  original: Uint8Array;
  steps: Step[];
  saves: (SaveResult & { name: string })[];
  /** Field name → widget object number. */
  fields: Record<string, number>;
}

// ------------------------------------------------------------- page text

class Text {
  readonly ops: string[] = [];
  at(x: number, y: number, s: string, size = 10, bold = false, grey = 0): this {
    this.ops.push(
      `BT /${bold ? 'F2' : 'F1'} ${num(size)} Tf ${num(grey)} g ${num(x)} ${num(y)} Td ${winAnsi(s)} Tj ET`,
    );
    return this;
  }
  /** A dashed outline (where a hidden button sits). */
  dashed(r: Rect): this {
    this.ops.push(
      `q 0.6 G 0.8 w [4 3] 0 d ${num(r[0] - 3)} ${num(r[1] - 3)} ${num(r[2] - r[0] + 6)} ${num(r[3] - r[1] + 6)} re S Q`,
    );
    return this;
  }
  head(title: string, lines: string[]): this {
    this.at(56, A4.h - 70, title, 18, true);
    lines.forEach((l, i) => this.at(56, A4.h - 96 - i * 14, l, 10, false, 0.25));
    this.ops.push(
      `q 0.8 G 0.5 w 56 ${num(A4.h - 104 - lines.length * 14)} m ${num(A4.w - 56)} ${num(A4.h - 104 - lines.length * 14)} l S Q`,
    );
    return this;
  }
  footer(s: string): this {
    return this.at(56, 40, s, 8, false, 0.45);
  }
  toString(): string {
    return this.ops.join('\n');
  }
}

const INFO = {
  author: 'Triya PDF spike S37',
  subject: 'Self-made test file for the M16 owner pack',
  creationDate: 'D:20261218120000Z',
  modDate: 'D:20261218120000Z',
};
const FOOT =
  "Triya PDF spike S37 (M16-02) - self-made test file - fields written by Triya PDF's object layer";

// --------------------------------------------------------------- looks

const BLACK: RGB = [0, 0, 0];
const WHITE: RGB = [1, 1, 1];
const ACCENT: RGB = [0.145, 0.388, 0.922]; // #2563eb, the app's accent
const GREY: RGB = [0.62, 0.64, 0.68];
const box = (
  fill: RGB | null,
  border: RGB | null,
  width: number,
  style: BoxLook['style'],
): BoxLook => ({
  fill,
  border,
  width,
  style,
});
const cap = (text: RGB, size = 12): CaptionLook => ({ text, size });
const FIELD_BOX = box([0.97, 0.98, 1], GREY, 1, 'flat');

async function widgets(e: Engine, s: Session, page: number): Promise<PdfWidgetAnnoObject[]> {
  const p = s.doc.pages[page];
  if (!p) throw new Error('no page');
  return e.native.getPageAnnoWidgets(s.doc, p).toPromise();
}

// ------------------------------------------------------------- 1 buttons

/** Button rows on page 1: rect and what the owner should see. */
const BTN_X = 60;
const BTN_W = 190;
const BTN_H = 28;
const rowY = (i: number) => A4.h - 280 - i * 48;
const btnRect = (i: number): Rect => [BTN_X, rowY(i), BTN_X + BTN_W, rowY(i) + BTN_H];

function buttonsBase(): { bytes: Uint8Array } {
  const doc = new Doc();
  const t1 = new Text()
    .head('S37 - 1  Buttons', [
      'Every button is a standard push button with one On click action, written by Triya PDF.',
      'Click each button and compare with the text beside it. Then save a copy and send it back.',
    ])
    .at(60, A4.h - 186, 'Name', 10, true)
    .at(60, A4.h - 222, 'I agree', 10, true)
    .at(265, A4.h - 186, 'Reset form empties Name and unticks I agree.', 8.5, false, 0.2);
  const notes: [string, string][] = [
    ['Reset form: your reader may ask first. Then Name is', 'empty and I agree is unticked.'],
    ['Go to page 2: shows the top of page 2.', 'Your zoom stays as it was.'],
    ['Open a web link: opens https://example.com/', '(most readers ask first).'],
    ['Print: opens the print dialog.', ''],
    ['Read-only: a click does nothing.', ''],
    ['Not printed: shown here, missing from the print', 'preview.'],
    ['Accented label: the accents show (e acute, u umlaut).', 'Resets the form.'],
    ['Tooltip: hover it. The reader shows', '"Tooltip written in the file".'],
    ['Hidden: a hidden button sits in the dashed box.', 'You should see nothing in it.'],
  ];
  notes.forEach(([a, b], i) => {
    t1.at(265, rowY(i) + 16, a, 8.5, false, 0.2);
    if (b) t1.at(265, rowY(i) + 5, b, 8.5, false, 0.2);
  });
  t1.dashed(btnRect(8)).footer(FOOT);
  // Name (filled in) and I agree (ticked): what Reset form clears. Made like any form elsewhere.
  const nameRect: Rect = [110, A4.h - 194, 260, A4.h - 172];
  const agreeRect: Rect = [110, A4.h - 228, 126, A4.h - 212];
  let nameRef = 0;
  let agreeRef = 0;
  const helv = doc.fontRefs.F1;
  doc.addPage({
    width: A4.w,
    height: A4.h,
    content: t1.toString(),
    annots: (w, page) => {
      const ap = w.add({
        dict: `<< /Type /XObject /Subtype /Form /BBox [0 0 150 22] /Resources << /Font << /Helv ${String(helv)} 0 R >> >> >>`,
        stream:
          '0.97 0.98 1 rg 0 0 150 22 re f 0.62 0.64 0.68 RG 1 w 0.5 0.5 149 21 re S /Tx BMC BT /Helv 11 Tf 0 g 4 7 Td (Filled in) Tj ET EMC',
      });
      nameRef = w.add(
        `<< /Type /Annot /Subtype /Widget /FT /Tx /T (Name) /NM (s37-name) /V (Filled in) /DA (/Helv 11 Tf 0 g) /Rect [${nameRect.join(' ')}] /F 4 /P ${String(page)} 0 R /MK << /BG [0.97 0.98 1] /BC [0.62 0.64 0.68] >> /AP << /N ${String(ap)} 0 R >> >>`,
      );
      const on = w.add({
        dict: '<< /Type /XObject /Subtype /Form /BBox [0 0 16 16] >>',
        stream: '0.62 0.64 0.68 RG 1 w 0.5 0.5 15 15 re S 0 g 1.5 w 3.5 8 m 6.5 4.5 l 12.5 12 l S',
      });
      const off = w.add({
        dict: '<< /Type /XObject /Subtype /Form /BBox [0 0 16 16] >>',
        stream: '0.62 0.64 0.68 RG 1 w 0.5 0.5 15 15 re S',
      });
      agreeRef = w.add(
        `<< /Type /Annot /Subtype /Widget /FT /Btn /T (Agree) /NM (s37-agree) /V /Yes /AS /Yes /Rect [${agreeRect.join(' ')}] /F 4 /P ${String(page)} 0 R /MK << /BC [0.62 0.64 0.68] /CA (4) >> /DA (/ZaDb 0 Tf 0 g) /AP << /N << /Yes ${String(on)} 0 R /Off ${String(off)} 0 R >> >> >>`,
      );
      return [nameRef, agreeRef];
    },
  });
  const t2 = new Text()
    .head('S37 - 1  Buttons, page 2', [
      'You got here with Go to page 2. Your zoom should be the one you had on page 1.',
    ])
    .at(265, A4.h - 186, 'Back to page 1: goes to the top of page 1.', 8.5, false, 0.2)
    .footer(FOOT);
  doc.addPage({ width: A4.w, height: A4.h, content: t2.toString() });
  const bytes = doc.finish(
    { ...INFO, title: 'S37 Buttons' },
    's37-buttons',
    `/AcroForm << /Fields [${String(nameRef)} 0 R ${String(agreeRef)} 0 R] /DA (/Helv 0 Tf 0 g) /DR << /Font << /Helv ${String(helv)} 0 R >> >> >>`,
  );
  return { bytes };
}

async function step<T>(
  s: Session,
  name: string,
  steps: Step[],
  fn: Parameters<Session['change']>[0],
) {
  const r = await s.change(fn);
  steps.push({ name, objects: r.objects, ms: r.ms });
  return r.result as T;
}

export async function packButtons(e: Engine): Promise<Pack> {
  const { bytes: original } = buttonsBase();
  const s = await Session.open(e, original);
  const steps: Step[] = [];
  const fields: Record<string, number> = {};
  const put = (name: string, r: PdfRef) => {
    fields[name] = r.num;
  };
  await step(s, 'add 10 buttons', steps, async (ed) => {
    put(
      'ResetForm',
      await addButton(ed, {
        page: 0,
        rect: btnRect(0),
        name: 'ResetForm',
        nm: 's37-btn-reset',
        label: 'Reset form',
        box: box([0.86, 0.87, 0.89], [0.35, 0.37, 0.4], 1, 'raised'),
        caption: cap(BLACK),
        action: { kind: 'reset' },
      }),
    );
    put(
      'GoToPage2',
      await addButton(ed, {
        page: 0,
        rect: btnRect(1),
        name: 'GoToPage2',
        nm: 's37-btn-goto',
        label: 'Go to page 2',
        box: box(ACCENT, ACCENT, 1, 'flat'),
        caption: cap(WHITE),
        action: { kind: 'goto', page: 1 },
      }),
    );
    put(
      'OpenLink',
      await addButton(ed, {
        page: 0,
        rect: btnRect(2),
        name: 'OpenLink',
        nm: 's37-btn-uri',
        label: 'Open example.com',
        box: box(WHITE, ACCENT, 1.5, 'flat'),
        caption: cap(ACCENT),
        action: { kind: 'uri', uri: 'https://example.com/' },
      }),
    );
    put(
      'PrintForm',
      await addButton(ed, {
        page: 0,
        rect: btnRect(3),
        name: 'PrintForm',
        nm: 's37-btn-print',
        label: 'Print',
        box: box([0.85, 0.95, 0.88], [0.1, 0.45, 0.25], 1.5, 'raised'),
        caption: cap([0.05, 0.3, 0.15], 13),
        action: { kind: 'print' },
      }),
    );
    put(
      'ReadOnly',
      await addButton(ed, {
        page: 0,
        rect: btnRect(4),
        name: 'ReadOnly',
        nm: 's37-btn-ro',
        label: 'Read-only (resets)',
        readOnly: true,
        box: box([0.93, 0.93, 0.93], GREY, 1, 'flat'),
        caption: cap([0.45, 0.45, 0.45]),
        action: { kind: 'reset' },
      }),
    );
    put(
      'NotPrinted',
      await addButton(ed, {
        page: 0,
        rect: btnRect(5),
        name: 'NotPrinted',
        nm: 's37-btn-noprint',
        label: 'Not printed',
        visibility: 'noPrint',
        box: box([1, 0.95, 0.8], [0.75, 0.55, 0.1], 1, 'flat'),
        caption: cap([0.45, 0.3, 0]),
        action: { kind: 'none' },
      }),
    );
    put(
      'Accented',
      await addButton(ed, {
        page: 0,
        rect: btnRect(6),
        name: 'Accented',
        nm: 's37-btn-accent',
        label: 'R\u00e9initialiser \u00b7 Zur\u00fccksetzen',
        box: box([0.86, 0.87, 0.89], [0.35, 0.37, 0.4], 1, 'raised'),
        caption: cap(BLACK, 11),
        action: { kind: 'reset' },
      }),
    );
    put(
      'Tooltip',
      await addButton(ed, {
        page: 0,
        rect: btnRect(7),
        name: 'Tooltip',
        nm: 's37-btn-tip',
        label: 'Hover me',
        tooltip: 'Tooltip written in the file',
        box: box([0.95, 0.93, 1], [0.45, 0.3, 0.75], 1, 'flat'),
        caption: cap([0.3, 0.15, 0.55]),
        action: { kind: 'none' },
      }),
    );
    put(
      'Hidden',
      await addButton(ed, {
        page: 0,
        rect: btnRect(8),
        name: 'Hidden',
        nm: 's37-btn-hidden',
        label: 'You should not see me',
        visibility: 'hidden',
        box: box([1, 0.3, 0.3], BLACK, 1, 'flat'),
        caption: cap(WHITE),
        action: { kind: 'reset' },
      }),
    );
    put(
      'BackToPage1',
      await addButton(ed, {
        page: 1,
        rect: [BTN_X, A4.h - 200, BTN_X + BTN_W, A4.h - 172],
        name: 'BackToPage1',
        nm: 's37-btn-back',
        label: 'Back to page 1',
        box: box(ACCENT, ACCENT, 1, 'flat'),
        caption: cap(WHITE),
        action: { kind: 'goto', page: 0 },
      }),
    );
  });
  const saves = [{ name: 'Ctrl+S after adding the buttons', ...(await s.save()) }];
  const bytes = s.saved;
  await s.close();
  return { file: FILES.buttons, bytes, original, steps, saves, fields };
}

// ------------------------------------------------------------- 2 images

function plainBase(
  title: string,
  lines: string[],
  labels: [number, number, string][],
  seed: string,
) {
  const doc = new Doc();
  const t = new Text().head(title, lines);
  for (const [x, y, l] of labels) t.at(x, y, l, 9, false, 0.2);
  t.footer(FOOT);
  doc.addPage({ width: A4.w, height: A4.h, content: t.toString() });
  return doc.finish({ ...INFO, title }, seed);
}

const IMG_A: Rect = [60, A4.h - 330, 300, A4.h - 170];
const IMG_B: Rect = [60, A4.h - 580, 240, A4.h - 400];
const IMG_C: Rect = [330, A4.h - 600, 430, A4.h - 400];

export async function packImages(e: Engine): Promise<Pack> {
  const original = plainBase(
    'S37 - 2  Image fields',
    [
      'Standard image fields (a push button showing a picture). Triya PDF filled the two lower ones.',
      'Click the empty field: your reader should let you pick a picture. Save a copy and send it back.',
    ],
    [
      [320, IMG_A[3] - 14, 'Photo1: empty. Click it and pick any picture.'],
      [320, IMG_A[3] - 28, 'The picture should fill the box with its proportions kept.'],
      [60, IMG_B[3] + 8, 'Photo2: a wide photo in a square box (bands above and below)'],
      [330, IMG_C[3] + 8, 'Logo1: a round badge with transparent parts'],
    ],
    's37-images',
  );
  const s = await Session.open(e, original);
  const steps: Step[] = [];
  const fields: Record<string, number> = {};
  let a!: PdfRef;
  let b!: PdfRef;
  let c!: PdfRef;
  await step(s, 'add 3 image fields', steps, async (ed) => {
    a = await addImageField(ed, {
      page: 0,
      rect: IMG_A,
      name: 'Photo1',
      nm: 's37-img-a',
      tooltip: 'Photo of the site',
      box: FIELD_BOX,
    });
    b = await addImageField(ed, {
      page: 0,
      rect: IMG_B,
      name: 'Photo2',
      nm: 's37-img-b',
      box: FIELD_BOX,
    });
    c = await addImageField(ed, {
      page: 0,
      rect: IMG_C,
      name: 'Logo1',
      nm: 's37-img-c',
      box: box([1, 1, 1], GREY, 1, 'flat'),
    });
  });
  const saves = [{ name: 'Ctrl+S after adding the fields', ...(await s.save()) }];
  await step(s, 'pick 2 pictures', steps, async (ed) => {
    await setImage(ed, b, sitePhoto());
    await setImage(ed, c, badge());
  });
  saves.push({ name: 'Ctrl+S after picking two pictures', ...(await s.save()) });
  fields.Photo1 = a.num;
  fields.Photo2 = b.num;
  fields.Logo1 = c.num;
  const bytes = s.saved;
  await s.close();
  return { file: FILES.images, bytes, original, steps, saves, fields };
}

// ------------------------------------------------------------- 3 dates

const dateRect = (i: number): Rect => [60, A4.h - 210 - i * 56, 220, A4.h - 188 - i * 56];

export async function packDates(e: Engine): Promise<Pack> {
  const original = plainBase(
    'S37 - 3  Date fields',
    [
      'Text fields marked as dates (the standard date format scripts). Triya PDF never runs them.',
      "In each field: open the reader's calendar if it shows one, pick or type a date, press Tab.",
      'Type "hello" in one: the reader should refuse it. Save a copy and send it back.',
    ],
    DATE_FORMATS.flatMap((f, i): [number, number, string][] => [
      [
        240,
        dateRect(i)[1] + 12,
        `Date${String(i + 1)}: format ${f.pattern}, for example ${f.sample}`,
      ],
      ...(i >= 2
        ? [[240, dateRect(i)[1], 'Filled in by Triya PDF'] as [number, number, string]]
        : []),
    ]),
    's37-dates',
  );
  const s = await Session.open(e, original);
  const steps: Step[] = [];
  const fields: Record<string, number> = {};
  await step(s, 'add 4 date fields', steps, async (ed) => {
    for (const [i, f] of DATE_FORMATS.entries()) {
      const r = await addDateField(ed, {
        page: 0,
        rect: dateRect(i),
        name: `Date${String(i + 1)}`,
        nm: `s37-date-${f.id}`,
        tooltip: `Date (${f.pattern})`,
        format: f.id,
        box: FIELD_BOX,
        fontSize: 11,
      });
      fields[`Date${String(i + 1)}`] = r.num;
    }
  });
  const saves = [{ name: 'Ctrl+S after adding the fields', ...(await s.save()) }];
  // Triya PDF fills Date3 and Date4 as its Form layer types a value: PDFium's form API.
  const page = s.doc.pages[0];
  if (!page) throw new Error('no page');
  const ws = await widgets(e, s, 0);
  for (const [name, i] of [
    ['Date3', 2],
    ['Date4', 3],
  ] as const) {
    const w = ws.find((x) => x.field.name === name);
    const f = DATE_FORMATS[i];
    if (!w) throw new Error(`no ${name}`);
    const value = { kind: 'text' as const, text: formatDate(2026, 12, 18, f.pattern) };
    await e.native.setFormFieldValue(s.doc, page, w, value).toPromise();
    e.tracker.recordMutation('setFormFieldValue', [s.doc, page, w, value]);
  }
  saves.push({ name: 'Ctrl+S after filling two dates', ...(await s.save()) });
  const bytes = s.saved;
  await s.close();
  return { file: FILES.dates, bytes, original, steps, saves, fields };
}

// ------------------------------------------------------------- 4 signatures

export const SIG_RECTS: Record<string, Rect> = {
  Signature1: [60, A4.h - 270, 300, A4.h - 190],
  Signature2: [60, A4.h - 410, 300, A4.h - 330],
  Signature3: [60, A4.h - 550, 300, A4.h - 470],
};

export async function packSignatures(e: Engine): Promise<Pack> {
  const original = plainBase(
    'S37 - 4  Signature fields',
    [
      'Three standard signature fields with no certificate signature in them yet.',
      '2 and 3 hold a visual signature from Triya PDF, stored in two different ways.',
      'If you have a digital ID: sign field 2, then field 3, each with your certificate.',
    ],
    [
      [320, SIG_RECTS.Signature1![3] - 14, 'Signature1: empty.'],
      [
        320,
        SIG_RECTS.Signature1![3] - 28,
        'Your reader should offer to sign it with a certificate.',
      ],
      [320, SIG_RECTS.Signature2![3] - 14, 'Signature2: route (a), a separate stamp on top'],
      [320, SIG_RECTS.Signature2![3] - 28, 'of the empty field, tied to it by Triya PDF.'],
      [320, SIG_RECTS.Signature3![3] - 14, "Signature3: route (b), the picture is the field's"],
      [320, SIG_RECTS.Signature3![3] - 28, 'own appearance. The field is still unsigned.'],
    ],
    's37-signatures',
  );
  const s = await Session.open(e, original);
  const steps: Step[] = [];
  const fields: Record<string, number> = {};
  const refs: Record<string, PdfRef> = {};
  await step(s, 'add 3 signature fields', steps, async (ed) => {
    for (const name of ['Signature1', 'Signature2', 'Signature3']) {
      const r = await addSignatureField(ed, {
        page: 0,
        rect: SIG_RECTS[name]!,
        name,
        nm: `s37-${name.toLowerCase()}`,
        tooltip: 'Sign here',
        box: box(null, GREY, 1, 'flat'),
      });
      refs[name] = r;
      fields[name] = r.num;
    }
  });
  const saves = [{ name: 'Ctrl+S after adding the fields', ...(await s.save()) }];
  await step(s, 'visual signature, route (a) stamp', steps, async (ed) => {
    const st = await signatureAsStamp(ed, refs.Signature2!, scribble(), 's37-sig2-stamp');
    fields.Signature2Stamp = st.num;
  });
  saves.push({ name: 'Ctrl+S after route (a)', ...(await s.save()) });
  await step(s, 'visual signature, route (b) widget', steps, async (ed) => {
    await signatureInWidget(ed, refs.Signature3!, scribble());
  });
  saves.push({ name: 'Ctrl+S after route (b)', ...(await s.save()) });
  const bytes = s.saved;
  await s.close();
  return { file: FILES.signatures, bytes, original, steps, saves, fields };
}
