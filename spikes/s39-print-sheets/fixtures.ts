// Spike S39 (M16-04): self-made test files (rule 13). A 500-page contract on
// A4 (text, a coloured heading, a logo every page shares, a highlight every
// tenth page, a sticky note and a filled-in form field on page 1) and an A0
// plan (dense linework on three layers, coloured services, dimension text, a
// see-through hatch, a photo, a title block, five markups with their own
// appearances, one of them a Multiply highlight, and a form field).
import { deflateSync } from 'node:zlib';
import { buildPdf, type PdfObject } from '../../e2e/fixtures/generate.ts';

const flate = (text: string): { dict: string; stream: string } => ({
  dict: '<< /Filter /FlateDecode >>',
  stream: deflateSync(Buffer.from(text, 'latin1')).toString('latin1'),
});
const stream = (dict: string, data: Buffer): { dict: string; stream: string } => ({
  dict: `${dict.replace(/>>\s*$/, '')} /Filter /FlateDecode >>`,
  stream: deflateSync(data).toString('latin1'),
});

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const f = (n: number): string => (Math.round(n * 100) / 100).toString();

/** An appearance form w × h (Flate), with its resources. */
const apForm = (w: number, h: number, content: string, res = '<< >>'): PdfObject => ({
  dict: `<< /Type /XObject /Subtype /Form /BBox [0 0 ${f(w)} ${f(h)}] /Resources ${res} /Filter /FlateDecode >>`,
  stream: deflateSync(Buffer.from(content, 'latin1')).toString('latin1'),
});

/** An RGB picture w × h: a soft colour ramp with a ring (for the logo and the photo). */
function picture(w: number, h: number, seed: number): Buffer {
  const r = rng(seed);
  const out = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const d = Math.hypot(x - w / 2, y - h / 2) / (w / 2);
      const ring = Math.abs(d - 0.6) < 0.08;
      const i = (y * w + x) * 3;
      out[i] = ring ? 200 : Math.round((x / w) * 255);
      out[i + 1] = ring ? 30 : Math.round((y / h) * 200 + r() * 20);
      out[i + 2] = ring ? 40 : 180;
    }
  return out;
}

const WORDS =
  'the contractor shall provide all labour plant and materials necessary to complete the works in accordance with the specification drawings and schedules including testing commissioning and handover of each system to the satisfaction of the engineer'.split(
    ' ',
  );

/** A text field with its own appearance (the value drawn), as a filled-in form has. */
function textWidget(rect: number[], name: string, value: string, page: number, ap: number): string {
  return `<< /Type /Annot /Subtype /Widget /FT /Tx /T (${name}) /V (${value}) /Rect [${rect.join(' ')}] /P ${String(page)} 0 R /F 4 /DA (/Helv 10 Tf 0 g) /MK << /BC [0 0 0.6] /BG [0.92 0.95 1] >> /AP << /N ${String(ap)} 0 R >> >>`;
}

function textWidgetAp(w: number, h: number, value: string, font: number): PdfObject {
  return apForm(
    w,
    h,
    `q 0.92 0.95 1 rg 0 0 ${f(w)} ${f(h)} re f 0 0 0.6 RG 1 w 0.5 0.5 ${f(w - 1)} ${f(h - 1)} re S Q /Tx BMC q BT /Helv 10 Tf 0 g 4 ${f(h / 2 - 3.5)} Td (${value}) Tj ET Q EMC`,
    `<< /Font << /Helv ${String(font)} 0 R >> >>`,
  );
}

/**
 * The contract: `pages` A4 pages. Objects: 1 catalog, 2 page tree, 3–4 fonts,
 * 5 logo, 6 shared ExtGState for highlights, 7 AcroForm, 8 field appearance,
 * then per page: page, content, and its annotations.
 */
export function contract(pages = 500): Uint8Array {
  const W = 595.276;
  const H = 841.89;
  const objs: PdfObject[] = [];
  const kids: number[] = [];
  const res =
    '<< /Font << /F1 3 0 R /F2 4 0 R >> /XObject << /Logo 5 0 R >> /ExtGState << /Mul 6 0 R >> >>';
  objs.push('<< /Type /Catalog /Pages 2 0 R /AcroForm 7 0 R >>');
  objs.push(''); // page tree, below
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  objs.push(
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  );
  objs.push(
    stream(
      '<< /Type /XObject /Subtype /Image /Width 64 /Height 64 /ColorSpace /DeviceRGB /BitsPerComponent 8 >>',
      picture(64, 64, 7),
    ),
  );
  objs.push('<< /Type /ExtGState /BM /Multiply /CA 1 /ca 1 >>');
  objs.push(''); // AcroForm, below (needs the field's number)
  objs.push(textWidgetAp(200, 20, 'Triya Engineering Ltd', 3));
  const r = rng(42);
  let field = 0;
  for (let p = 0; p < pages; p++) {
    const pageNum = objs.length + 1;
    kids.push(pageNum);
    const lines: string[] = [
      'q 40 0 0 40 50 772 cm /Logo Do Q',
      `BT /F2 14 Tf 100 790 Td (Agreement for the supply of works - clause ${String(p + 1)}) Tj ET`,
      `0 0.3 0.7 rg BT /F2 12 Tf 50 740 Td (${String(p + 1)}. Scope of works and obligations) Tj ET 0 g`,
    ];
    let y = 715;
    for (let l = 0; l < 46; l++) {
      const n = 9 + Math.floor(r() * 5);
      const text = Array.from({ length: n }, () => WORDS[Math.floor(r() * WORDS.length)]).join(' ');
      lines.push(`BT /F1 10 Tf 50 ${f(y)} Td (${text}) Tj ET`);
      y -= 14;
    }
    lines.push(
      `0.5 G 0.5 w 50 40 m ${f(W - 50)} 40 l S BT /F1 8 Tf ${f(W / 2 - 30)} 28 Td (Page ${String(p + 1)} of ${String(pages)}) Tj ET`,
    );
    const annots: number[] = [];
    const contentNum = pageNum + 1;
    const pageObjs: PdfObject[] = [];
    let next = contentNum + 1;
    if (p % 10 === 3) {
      // A yellow highlight (Multiply) over the third line.
      const ap = next++;
      const hl = next++;
      pageObjs.push(
        apForm(
          300,
          13,
          'q /Mul gs 1 0.92 0.2 rg 0 0 300 13 re f Q',
          '<< /ExtGState << /Mul 6 0 R >> >>',
        ),
      );
      pageObjs.push(
        `<< /Type /Annot /Subtype /Highlight /Rect [48 683 348 696] /QuadPoints [48 696 348 696 48 683 348 683] /C [1 0.92 0.2] /F 4 /AP << /N ${String(ap)} 0 R >> >>`,
      );
      annots.push(hl);
    }
    if (p === 0) {
      const ap = next++;
      const note = next++;
      pageObjs.push(apForm(18, 18, 'q 1 0.85 0.3 rg 0 0 18 18 re f 0.4 G 0.5 w 0 0 18 18 re S Q'));
      pageObjs.push(
        `<< /Type /Annot /Subtype /Text /Rect [520 700 538 718] /Contents (Check this clause) /C [1 0.85 0.3] /F 4 /AP << /N ${String(ap)} 0 R >> >>`,
      );
      annots.push(note);
      field = next++;
      pageObjs.push(textWidget([340, 60, 540, 80], 'Company', 'Triya Engineering Ltd', pageNum, 8));
      annots.push(field);
    }
    objs.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(W)} ${f(H)}] /Resources ${res} /Contents ${String(contentNum)} 0 R${annots.length ? ` /Annots [${annots.map((a) => `${String(a)} 0 R`).join(' ')}]` : ''} >>`,
    );
    objs.push(flate(lines.join('\n')));
    objs.push(...pageObjs);
  }
  objs[1] = `<< /Type /Pages /Count ${String(kids.length)} /Kids [${kids.map((k) => `${String(k)} 0 R`).join(' ')}] >>`;
  objs[6] = `<< /Fields [${String(field)} 0 R] /DA (/Helv 10 Tf 0 g) /DR << /Font << /Helv 3 0 R >> >> >>`;
  return buildPdf(objs);
}

/**
 * The A0 plan (landscape 1189 × 841 mm). Objects: 1 catalog, 2 page tree,
 * 3 page, 4 content, 5 font, 6–8 layers Walls / Furniture / Dimensions,
 * 9 photo, 10 hatch ExtGState, 11 Multiply ExtGState, 12 AcroForm, then the
 * markups and their appearances.
 */
export function a0Plan(segments = 30000): Uint8Array {
  const W = 3370.39;
  const H = 2383.94;
  const r = rng(11);
  const c: string[] = [];
  // Grid (black, thin).
  c.push('0.6 G 0.3 w');
  for (let x = 100; x < W - 100; x += 20) c.push(`${f(x)} 100 m ${f(x)} ${f(H - 100)} l`);
  for (let y = 100; y < H - 100; y += 20) c.push(`100 ${f(y)} m ${f(W - 100)} ${f(y)} l`);
  c.push('S');
  // Walls (layer Walls, heavy black double lines).
  c.push('/OC /Walls BDC 0 G 3 w');
  for (let i = 0; i < 400; i++) {
    const x = 150 + r() * (W - 300);
    const y = 150 + r() * (H - 300);
    const horiz = r() > 0.5;
    const len = 80 + r() * 400;
    c.push(
      horiz
        ? `${f(x)} ${f(y)} m ${f(x + len)} ${f(y)} l ${f(x)} ${f(y + 8)} m ${f(x + len)} ${f(y + 8)} l`
        : `${f(x)} ${f(y)} m ${f(x)} ${f(y + len)} l ${f(x + 8)} ${f(y)} m ${f(x + 8)} ${f(y + len)} l`,
    );
  }
  c.push('S EMC');
  // Furniture and services (layer Furniture): red, blue, green short segments.
  c.push('/OC /Furniture BDC 0.8 w');
  const cols = ['0.85 0.1 0.1 RG', '0.1 0.3 0.9 RG', '0.1 0.6 0.2 RG'];
  for (let k = 0; k < 3; k++) {
    c.push(cols[k] ?? '0 G');
    for (let i = 0; i < segments / 3; i++) {
      const x = 120 + r() * (W - 240);
      const y = 120 + r() * (H - 240);
      c.push(`${f(x)} ${f(y)} m ${f(x + (r() - 0.5) * 40)} ${f(y + (r() - 0.5) * 40)} l`);
    }
    c.push('S');
  }
  c.push('EMC');
  // Dimensions (layer Dimensions): text.
  c.push('/OC /Dims BDC 0 0 0.5 rg');
  for (let i = 0; i < 1500; i++)
    c.push(
      `BT /F1 7 Tf ${f(120 + r() * (W - 300))} ${f(120 + r() * (H - 240))} Td (${String(Math.round(r() * 9000 + 100))}) Tj ET`,
    );
  c.push('EMC');
  // A see-through green hatch, a photo, the title block.
  c.push('q /Hatch gs 0.2 0.7 0.3 rg 600 600 500 300 re f Q');
  c.push(`q 400 0 0 300 ${f(W - 900)} ${f(H - 500)} cm /Photo Do Q`);
  c.push(
    `q 0 G 2 w ${f(W - 700)} 60 640 220 re S 0 g BT /F1 28 Tf ${f(W - 680)} 220 Td (GROUND FLOOR PLAN) Tj ET BT /F1 16 Tf ${f(W - 680)} 180 Td (Drawing A0-101  Rev C  Scale 1:100) Tj ET Q`,
  );
  const objs: PdfObject[] = [];
  objs.push(
    '<< /Type /Catalog /Pages 2 0 R /AcroForm 12 0 R /OCProperties << /OCGs [6 0 R 7 0 R 8 0 R] /D << /Order [6 0 R 7 0 R 8 0 R] /ON [6 0 R 7 0 R 8 0 R] >> >> >>',
  );
  objs.push('<< /Type /Pages /Count 1 /Kids [3 0 R] >>');
  const annots = [13, 15, 17, 19, 21];
  objs.push(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(W)} ${f(H)}] /Resources << /Font << /F1 5 0 R >> /XObject << /Photo 9 0 R >> /ExtGState << /Hatch 10 0 R >> /Properties << /Walls 6 0 R /Furniture 7 0 R /Dims 8 0 R >> >> /Contents 4 0 R /Annots [${annots.map((a) => `${String(a)} 0 R`).join(' ')}] >>`,
  );
  objs.push(flate(c.join('\n')));
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  objs.push('<< /Type /OCG /Name (Walls) >>');
  objs.push('<< /Type /OCG /Name (Furniture) >>');
  objs.push('<< /Type /OCG /Name (Dimensions) >>');
  objs.push(
    stream(
      '<< /Type /XObject /Subtype /Image /Width 256 /Height 192 /ColorSpace /DeviceRGB /BitsPerComponent 8 >>',
      picture(256, 192, 3),
    ),
  );
  objs.push('<< /Type /ExtGState /ca 0.5 /CA 0.5 >>');
  objs.push('<< /Type /ExtGState /BM /Multiply >>');
  objs.push('<< /Fields [21 0 R] /DA (/Helv 10 Tf 0 g) /DR << /Font << /Helv 5 0 R >> >> >>');
  // 13/14 red cloud-ish square, 15/16 FreeText, 17/18 Multiply highlight square,
  // 19/20 blue line, 21/22 checked-by field.
  objs.push(
    `<< /Type /Annot /Subtype /Square /Rect [1500 1200 1900 1500] /C [1 0 0] /F 4 /CA 0.8 /Contents (Revise this room) /AP << /N 14 0 R >> >>`,
  );
  objs.push(apForm(400, 300, 'q 1 0 0 RG 6 w 3 3 394 294 re S Q'));
  objs.push(
    `<< /Type /Annot /Subtype /FreeText /Rect [1500 1520 2000 1580] /DA (/Helv 24 Tf 1 0 0 rg) /Contents (MOVE DOOR 600 MM WEST) /F 4 /AP << /N 16 0 R >> >>`,
  );
  objs.push({
    dict: '<< /Type /XObject /Subtype /Form /BBox [0 0 500 60] /Resources << /Font << /Helv 5 0 R >> >> >>',
    stream:
      'q 1 1 0.85 rg 0 0 500 60 re f 1 0 0 RG 1.5 w 0.75 0.75 498.5 58.5 re S BT /Helv 24 Tf 1 0 0 rg 10 20 Td (MOVE DOOR 600 MM WEST) Tj ET Q',
  });
  objs.push(
    `<< /Type /Annot /Subtype /Square /Rect [800 1700 1400 1760] /C [1 0.9 0] /F 4 /AP << /N 18 0 R >> >>`,
  );
  objs.push({
    dict: '<< /Type /XObject /Subtype /Form /BBox [0 0 600 60] /Resources << /ExtGState << /M 11 0 R >> >> >>',
    stream: 'q /M gs 1 0.9 0 rg 0 0 600 60 re f Q',
  });
  objs.push(
    `<< /Type /Annot /Subtype /Line /Rect [300 300 1300 500] /L [310 310 1290 490] /C [0 0.2 1] /F 4 /AP << /N 20 0 R >> >>`,
  );
  objs.push(apForm(1000, 200, 'q 0 0.2 1 RG 4 w 10 10 m 990 190 l S Q'));
  objs.push(
    textWidget([W - 680, 90, W - 380, 120], 'CheckedBy', 'S. Engineer', 3, 22).replace(
      '/DA (/Helv 10 Tf 0 g)',
      '/DA (/Helv 14 Tf 0 g)',
    ),
  );
  objs.push(textWidgetAp(300, 30, 'S. Engineer', 5));
  return buildPdf(objs);
}
