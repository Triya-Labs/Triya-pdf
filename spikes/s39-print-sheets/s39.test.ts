// Spike S39 (M16-04, D-97): the sheet PDF, built with the app's own PDFium in
// Node. A contract printed four to a sheet, an A0 plan tiled on A4, and an
// encrypted plan: one shared form per printed page, every sheet the paper's
// size, and the document's security kept.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PdfStream, isDict, nameOf } from '../../src/model/pdf/objects.ts';
import { PdfReader } from '../../src/model/pdf/reader.ts';
import { a0Plan, contract } from './fixtures.ts';
import { PAPERS, applyAffine, mm, type LayoutOptions } from './layout.ts';
import { engine, pageSizes, printJob, printed } from './session.ts';

const M10 = { top: mm(10), right: mm(10), bottom: mm(10), left: mm(10) };
const opts = (o: Partial<LayoutOptions>): LayoutOptions => ({
  paper: PAPERS.A4,
  orientation: 'auto',
  margins: M10,
  handling: { mode: 'size', size: 'fit' },
  autoRotate: true,
  autoCentre: true,
  ...o,
});

/** Each page's media box, and the forms its content draws. */
async function sheetsOf(bytes: Uint8Array, password?: string) {
  const r = await PdfReader.open(bytes, undefined, password === undefined ? {} : { password });
  const out: { size: number[]; forms: number[] }[] = [];
  for (const p of await r.pages()) {
    const mb = await r.resolve(p.dict.get('MediaBox'));
    const res = await r.resolve(p.dict.get('Resources'));
    const xo = isDict(res) ? await r.resolve(res.get('XObject')) : undefined;
    const forms: number[] = [];
    if (isDict(xo))
      for (const v of xo.values()) {
        const s = await r.resolve(v);
        if (
          s instanceof PdfStream &&
          nameOf(s.dict.get('Subtype')) === 'Form' &&
          'num' in (v as object)
        )
          forms.push((v as unknown as { num: number }).num);
      }
    out.push({ size: Array.isArray(mb) ? mb.map((v) => Math.round(Number(v))) : [], forms });
  }
  return { reader: r, sheets: out };
}

describe('S39 sheet PDF', () => {
  it('prints a 12-page contract four to an A4 sheet, each page drawn once as vector', async () => {
    const e = await engine();
    const pdf = contract(12);
    const pages = await pageSizes(e, pdf);
    const job = await printJob(
      e,
      pdf,
      pages,
      opts({ handling: { mode: 'multiple', perSheet: 4, order: 'across', border: true } }),
      'on',
      { gray: false },
    );
    const { sheets } = await sheetsOf(job.bytes);
    expect(sheets.map((s) => s.size)).toEqual([
      [0, 0, 595, 842],
      [0, 0, 595, 842],
      [0, 0, 595, 842],
    ]);
    // Four pages per sheet; the markups of pages 1 and 4 (note, field, highlight) are a second form each.
    expect(sheets.map((s) => s.forms.length)).toEqual([6, 4, 4]);
    expect(new Set(sheets.flatMap((s) => s.forms)).size).toBe(14);
    // The form field on page 1 prints (today's picture print drops it with markups on).
    const k = 3;
    const sheet = await printed(e, job.bytes, 0, k);
    const m = job.sheets[0]?.placements[0]?.matrix;
    if (!m) throw new Error('no placement');
    const [x0, y0] = applyAffine(m, 342, 62);
    const [x1, y1] = applyAffine(m, 538, 78);
    let ink = 0;
    for (let y = Math.round((842 - y1) * k); y < Math.round((842 - y0) * k); y++)
      for (let x = Math.round(x0 * k); x < Math.round(x1 * k); x++)
        if ((sheet.rgba[(y * sheet.width + x) * 4] ?? 255) < 110) ink++;
    expect(ink).toBeGreaterThan(20);
  }, 30_000);

  it('tiles an A0 plan on A4 with one form shared by all 25 tiles', async () => {
    const e = await engine();
    const pdf = a0Plan(3000);
    const job = await printJob(
      e,
      pdf,
      await pageSizes(e, pdf),
      opts({
        handling: { mode: 'tile', percent: 100, overlap: mm(10), cutMarks: true, labels: true },
      }),
      'on',
      {
        gray: true,
        label: (t) =>
          `Page ${String(t.pageIndex + 1)}, row ${String(t.row)}, column ${String(t.col)}`,
      },
    );
    const { sheets, reader } = await sheetsOf(job.bytes);
    expect(sheets).toHaveLength(25);
    expect(sheets.every((s) => s.size.join() === '0,0,842,595')).toBe(true);
    // Grayscale: each sheet paints one group; all groups draw the same page form (and its markups form).
    const inner = new Set<number>();
    for (const g of sheets.flatMap((s) => s.forms)) {
      const s = await reader.get(g);
      const res =
        s instanceof PdfStream ? await reader.resolve(s.dict.get('Resources')) : undefined;
      const xo = isDict(res) ? await reader.resolve(res.get('XObject')) : undefined;
      if (isDict(xo)) for (const v of xo.values()) inner.add((v as unknown as { num: number }).num);
    }
    expect(inner.size).toBe(2);
    // The plan is in the file once: each tile adds well under 2 kB.
    expect(job.bytes.length).toBeLessThan(pdf.length + 25 * 2000);
  }, 30_000);

  it('keeps an encrypted plan encrypted with its own password and permissions', async () => {
    const e = await engine();
    const pdf = new Uint8Array(
      readFileSync(
        new URL('../../Synthetic PDF Corpus/layers/05_encrypted_layers.pdf', import.meta.url),
      ),
    );
    const pw = 'layers-open';
    const job = await printJob(
      e,
      pdf,
      await pageSizes(e, pdf, pw),
      opts({ paper: PAPERS.A3 }),
      'on',
      { gray: false, password: pw },
    );
    const src = await PdfReader.open(pdf, undefined, { password: pw });
    const { reader, sheets } = await sheetsOf(job.bytes, pw);
    expect(reader.encrypted && reader.crypt !== null).toBe(true);
    const p = (r: PdfReader) =>
      r.resolve(r.trailer.get('Encrypt')).then((d) => (isDict(d) ? d.get('P') : null));
    expect(await p(reader)).toBe(await p(src));
    expect(sheets).toHaveLength(1);
    await expect(PdfReader.open(job.bytes).then((r) => r.crypt)).resolves.toBeNull();
  }, 30_000);
});
