// Spike S38 (M16-03): reads every markup of a file the way M16-13/M16-14 will
// recognise Triya stamps, whoever saved it last: Triya PDF, or a viewer the
// owner moved, resized or turned them in. Pure object reading (no engine).
//   node --import ./spikes/shared/ts-ext.ts spikes/s38-stamps/readback.ts <file.pdf> [...]
import { readFileSync } from 'node:fs';
import {
  PdfStream,
  PdfString,
  isDict,
  nameOf,
  type PdfValue,
} from '../../src/model/pdf/objects.ts';
import { PdfReader, inflateStream } from '../../src/model/pdf/reader.ts';
import { readStamps as entriesOf } from './triyaData.ts';

export interface MarkupRead {
  page: number;
  /** Position in the page's /Annots (0 = drawn first, at the bottom). */
  index: number;
  subtype: string;
  nm: string | null;
  /** Pop-ups: the /NM of the markup they belong to. */
  parent?: string | null;
}

export interface StampRead extends MarkupRead {
  rect: [number, number, number, number];
  pageRotate: number;
  /** /Name (the icon name other apps list), /Subj, /Contents, /T. */
  name: string | null;
  subj: string | null;
  contents: string | null;
  author: string | null;
  /** The annotation's own /Rotate (written by some editors when a stamp is turned). */
  rotate: number | null;
  /** The appearance form's /Matrix (turning shows here too). */
  matrix: number[] | null;
  /** The appearance draws a picture, and that picture has a soft mask. */
  picture: boolean;
  softMask: boolean;
  /** Fonts the appearance uses (base font names). */
  fonts: string[];
  /** Triya data for this /NM: the design's title and the values, and whether /Rect still matches /Rc. */
  triya: { title: string; values: Record<string, string>; rectMatches: boolean } | null;
}

export interface FileRead {
  pages: number;
  markups: MarkupRead[];
  stamps: StampRead[];
  /** Font objects (FontFile2 streams) in the file, by base font name: one per face when shared. */
  fontFiles: Record<string, number>;
}

type R = PdfReader;

async function str(r: R, v: PdfValue | undefined): Promise<string | null> {
  const x = await r.resolve(v);
  if (x instanceof PdfString) return x.text();
  return nameOf(x) ?? null;
}

async function nums(r: R, v: PdfValue | undefined): Promise<number[] | null> {
  const x = await r.resolve(v);
  if (!Array.isArray(x)) return null;
  const out: number[] = [];
  for (const n of x) {
    const y = await r.resolve(n);
    if (typeof y !== 'number') return null;
    out.push(y);
  }
  return out;
}

/** Walks an appearance's forms: pictures, soft masks and font names. */
async function apFacts(
  r: R,
  ap: PdfStream,
): Promise<{ picture: boolean; softMask: boolean; fonts: string[] }> {
  const out = { picture: false, softMask: false, fonts: new Set<string>() };
  const seen = new Set<PdfStream>();
  const walk = async (v: PdfValue | undefined, depth: number): Promise<void> => {
    const x = await r.resolve(v);
    if (!(x instanceof PdfStream) || seen.has(x) || depth > 6) return;
    seen.add(x);
    if (nameOf(x.dict.get('Subtype')) === 'Image') {
      out.picture = true;
      if (x.dict.has('SMask')) out.softMask = true;
      return;
    }
    const res = await r.resolve(x.dict.get('Resources'));
    if (!isDict(res)) return;
    const fonts = await r.resolve(res.get('Font'));
    if (isDict(fonts))
      for (const f of fonts.values()) {
        const fd = await r.resolve(f);
        const base = isDict(fd) ? nameOf(fd.get('BaseFont')) : undefined;
        if (base) out.fonts.add(base.replace(/^[A-Z]{6}\+/u, ''));
      }
    const xo = await r.resolve(res.get('XObject'));
    if (isDict(xo)) for (const s of xo.values()) await walk(s, depth + 1);
  };
  await walk(ap, 0);
  return { picture: out.picture, softMask: out.softMask, fonts: [...out.fonts].sort() };
}

export async function readBack(bytes: Uint8Array): Promise<FileRead> {
  const r = await PdfReader.open(bytes, inflateStream);
  const pages = await r.pages();
  const markups: MarkupRead[] = [];
  const stamps: StampRead[] = [];
  const fontFiles: Record<string, number> = {};
  for (const [pi, p] of pages.entries()) {
    const entries = entriesOf(await r.resolve(p.dict.get('PieceInfo')));
    const annots = await r.resolve(p.dict.get('Annots'));
    if (!Array.isArray(annots)) continue;
    // Pop-ups name their parent by reference: map object numbers to /NM first.
    const nmOf = new Map<number, string | null>();
    for (const a of annots)
      if (a && typeof a === 'object' && 'num' in a) {
        const d = await r.resolve(a);
        if (isDict(d)) nmOf.set(a.num, await str(r, d.get('NM')));
      }
    for (const [index, a] of annots.entries()) {
      const d = await r.resolve(a);
      if (!isDict(d)) continue;
      const subtype = nameOf(d.get('Subtype')) ?? '?';
      const nm = await str(r, d.get('NM'));
      const m: MarkupRead = { page: pi, index, subtype, nm };
      if (subtype === 'Popup') {
        const par = d.get('Parent');
        m.parent =
          par && typeof par === 'object' && 'num' in par ? (nmOf.get(par.num) ?? null) : null;
      }
      markups.push(m);
      if (subtype !== 'Stamp') continue;
      const rect = ((await nums(r, d.get('Rect'))) ?? [0, 0, 0, 0]) as StampRead['rect'];
      const ap = await r.resolve(d.get('AP'));
      const n = isDict(ap) ? await r.resolve(ap.get('N')) : undefined;
      const facts =
        n instanceof PdfStream
          ? await apFacts(r, n)
          : { picture: false, softMask: false, fonts: [] };
      const e = nm ? entries.get(nm) : undefined;
      const rot = await r.resolve(d.get('Rotate'));
      stamps.push({
        ...m,
        rect,
        pageRotate: Number(await r.resolve(p.dict.get('Rotate'))) || 0,
        name: await str(r, d.get('Name')),
        subj: await str(r, d.get('Subj')),
        contents: await str(r, d.get('Contents')),
        author: await str(r, d.get('T')),
        rotate: typeof rot === 'number' ? rot : null,
        matrix: n instanceof PdfStream ? await nums(r, n.dict.get('Matrix')) : null,
        ...facts,
        triya: e
          ? {
              title: e.template.title,
              values: e.values,
              rectMatches: e.rect.every((v, i) => Math.abs(v - (rect[i] ?? 0)) < 0.01),
            }
          : null,
      });
    }
  }
  // Every embedded TrueType program, counted by its font's name (shared = one per face).
  for (let num = 1; num <= r.maxObjNum(); num++) {
    let v: PdfValue;
    try {
      v = await r.get(num);
    } catch {
      continue;
    }
    if (!isDict(v) || nameOf(v.get('Type')) !== 'FontDescriptor' || !v.has('FontFile2')) continue;
    const name = (nameOf(v.get('FontName')) ?? '?').replace(/^[A-Z]{6}\+/u, '');
    fontFiles[name] = (fontFiles[name] ?? 0) + 1;
  }
  return { pages: pages.length, markups, stamps, fontFiles };
}

/** Writes what is easy to compare by eye: one line per stamp. */
export function describe(f: FileRead): string[] {
  return f.stamps.map((s) => {
    const r = s.rect.map((v) => v.toFixed(1)).join(' ');
    const turned = s.rotate ? ` /Rotate ${String(s.rotate)}` : '';
    const mx =
      s.matrix && s.matrix.join(' ') !== '1 0 0 1 0 0' ? ` matrix [${s.matrix.join(' ')}]` : '';
    const t = s.triya
      ? ` triya "${s.triya.title}"${s.triya.rectMatches ? '' : ' (box changed elsewhere)'}`
      : '';
    const pic = s.picture ? (s.softMask ? ' picture+mask' : ' picture') : '';
    return `p${String(s.page + 1)} #${String(s.index)} ${s.nm ?? '-'} /Name ${s.name ?? '-'} [${r}]${turned}${mx}${pic}${t} | ${(s.contents ?? '').replace(/\n/gu, ' / ')}`;
  });
}

if (process.argv[1]?.endsWith('readback.ts'))
  for (const file of process.argv.slice(2)) {
    const f = await readBack(new Uint8Array(readFileSync(file)));
    console.log(`${file}: ${String(f.pages)} pages, ${String(f.stamps.length)} stamps`);
    for (const l of describe(f)) console.log(`  ${l}`);
    console.log('  fonts:', JSON.stringify(f.fontFiles));
    const order = new Map<number, string[]>();
    for (const m of f.markups)
      order.set(m.page, [
        ...(order.get(m.page) ?? []),
        m.subtype === 'Popup' ? `Popup(${m.parent ?? '?'})` : (m.nm ?? m.subtype),
      ]);
    for (const [p, l] of order) console.log(`  order p${String(p + 1)}: ${l.join(' ')}`);
  }
