// Spike S37 (M16-02): reads every form field of a file the way M16-09/M16-10
// will recognise the new kinds, whoever made the file: Triya PDF, or a reader
// the owner filled and saved it in. Pure object reading (no engine, no
// script ever run).
//   node --import ./spikes/shared/ts-ext.ts spikes/s37-form-fields/readback.ts <file.pdf> [...]
import { readFileSync } from 'node:fs';
import {
  PdfRef,
  PdfStream,
  PdfString,
  isDict,
  nameOf,
  type PdfDict,
  type PdfValue,
} from '../../src/model/pdf/objects.ts';
import { PdfReader, inflateStream } from '../../src/model/pdf/reader.ts';
import { readAction, type ReadAction } from './actions.ts';
import {
  classify,
  formatTokens,
  isImageMarker,
  readDateMarker,
  type ScriptKind,
} from './markers.ts';

export interface FieldRead {
  page: number;
  name: string;
  kind:
    'button' | 'image' | 'date' | 'signature' | 'text' | 'checkbox' | 'radio' | 'choice' | 'other';
  tooltip: string | null;
  value: string | null;
  readOnly: boolean;
  /** Annotation flags: hidden, not printed. */
  hidden: boolean;
  printed: boolean;
  action?: ReadAction;
  /** Date fields: the format the marker names, and whether Triya PDF can read it. */
  date?: { format: string; readable: boolean };
  /** Image fields: an icon (/MK /I) is set. */
  hasPicture?: boolean;
  /** Signature fields: holds a certificate signature (/V); the visual route Triya data names. */
  signed?: boolean;
  visual?: 'stamp' | 'widget' | null;
  /** The appearance draws a picture (an image or a form with one). */
  apHasImage?: boolean;
}

export interface ScriptFound {
  /** Where: a widget's /A, /AA /<event>, the document's /Names /JavaScript, /OpenAction. */
  where: string;
  field: string | null;
  kind: ScriptKind;
  js: string;
}

type R = PdfReader;

async function text(r: R, v: PdfValue | undefined): Promise<string | null> {
  const x = await r.resolve(v);
  if (x instanceof PdfString) return x.text();
  if (x instanceof PdfStream) return new TextDecoder('latin1').decode(await r.decode(x));
  const n = nameOf(x);
  return n ?? null;
}

/** A field key looked up the /Parent chain (field attributes are inheritable). */
async function inherited(r: R, d: PdfDict, key: string): Promise<PdfValue | undefined> {
  let cur: PdfDict | undefined = d;
  for (let i = 0; cur && i < 32; i++) {
    if (cur.has(key)) return r.resolve(cur.get(key));
    const p = await r.resolve(cur.get('Parent'));
    cur = isDict(p) ? p : undefined;
  }
  return undefined;
}

async function fullName(r: R, d: PdfDict): Promise<string> {
  const parts: string[] = [];
  let cur: PdfDict | undefined = d;
  for (let i = 0; cur && i < 32; i++) {
    const t = await text(r, cur.get('T'));
    if (t !== null) parts.unshift(t);
    const p = await r.resolve(cur.get('Parent'));
    cur = isDict(p) ? p : undefined;
  }
  return parts.join('.');
}

/** The script of an action dictionary, or null when it is not a JavaScript action. */
async function scriptOf(r: R, a: PdfValue | undefined): Promise<string | null> {
  const d = await r.resolve(a);
  if (!isDict(d) || nameOf(d.get('S')) !== 'JavaScript') return null;
  return text(r, d.get('JS'));
}

async function apHasImage(r: R, d: PdfDict): Promise<boolean> {
  const ap = await r.resolve(d.get('AP'));
  if (!isDict(ap)) return false;
  const n = await r.resolve(ap.get('N'));
  const seen = new Set<PdfStream>();
  const walk = async (s: PdfValue | undefined, depth: number): Promise<boolean> => {
    const x = await r.resolve(s);
    if (!(x instanceof PdfStream) || seen.has(x) || depth > 6) return false;
    seen.add(x);
    if (nameOf(x.dict.get('Subtype')) === 'Image') return true;
    const res = await r.resolve(x.dict.get('Resources'));
    const xo = isDict(res) ? await r.resolve(res.get('XObject')) : undefined;
    if (!isDict(xo)) return false;
    for (const v of xo.values()) if (await walk(v, depth + 1)) return true;
    return false;
  };
  return walk(n, 0);
}

/** Which visual-signature route Triya data names for a field, on its page. */
async function visualRoute(r: R, page: PdfDict, name: string): Promise<'stamp' | 'widget' | null> {
  const pi = await r.resolve(page.get('PieceInfo'));
  const app = isDict(pi) ? await r.resolve(pi.get('TriyaPDF')) : undefined;
  const priv = isDict(app) ? await r.resolve(app.get('Private')) : undefined;
  const sigs = isDict(priv) ? await r.resolve(priv.get('Signatures')) : undefined;
  if (!isDict(sigs)) return null;
  for (const v of sigs.values()) {
    const e = await r.resolve(v);
    if (!isDict(e) || (await text(r, e.get('Field'))) !== name) continue;
    const route = nameOf(e.get('Route'));
    return route === 'Stamp' ? 'stamp' : route === 'Widget' ? 'widget' : null;
  }
  return null;
}

export async function readFields(
  bytes: Uint8Array,
): Promise<{ fields: FieldRead[]; scripts: ScriptFound[] }> {
  const r = await PdfReader.open(bytes, inflateStream);
  const pages = await r.pages();
  const pageIndex = (ref: PdfRef) => pages.findIndex((p) => p.num === ref.num);
  const fields: FieldRead[] = [];
  const scripts: ScriptFound[] = [];
  for (const [pi, p] of pages.entries()) {
    const annots = await r.resolve(p.dict.get('Annots'));
    if (!Array.isArray(annots)) continue;
    for (const a of annots) {
      const d = await r.resolve(a);
      if (!isDict(d) || nameOf(d.get('Subtype')) !== 'Widget') continue;
      const name = await fullName(r, d);
      const ft = nameOf(await inherited(r, d, 'FT'));
      const ff = ((await inherited(r, d, 'Ff')) as number | undefined) ?? 0;
      const f = (d.get('F') as number | undefined) ?? 0;
      const v = await inherited(r, d, 'V');
      const row: FieldRead = {
        page: pi,
        name,
        kind: 'other',
        tooltip: await text(r, await inherited(r, d, 'TU')),
        value: v instanceof PdfString ? v.text() : (nameOf(v) ?? null),
        readOnly: (ff & 1) === 1,
        hidden: (f & 2) === 2,
        printed: (f & 4) === 4,
      };
      // Scripts: widget /A, widget and field /AA.
      const aJs = await scriptOf(r, d.get('A'));
      if (aJs !== null)
        scripts.push({ where: 'A', field: name, kind: classify(aJs, 'A'), js: aJs });
      const aa = await inherited(r, d, 'AA');
      const events = new Map<string, string>();
      if (isDict(aa))
        for (const [ev, act] of aa) {
          const js = await scriptOf(r, act);
          if (js !== null) {
            events.set(ev, js);
            scripts.push({ where: `AA/${ev}`, field: name, kind: classify(js, ev), js });
          }
        }
      if (ft === 'Btn' && (ff & (1 << 16)) !== 0) {
        const pick = (aJs !== null && isImageMarker(aJs)) || isImageMarker(events.get('U') ?? '');
        row.kind = pick ? 'image' : 'button';
        if (pick) {
          const mk = await r.resolve(d.get('MK'));
          row.hasPicture = isDict(mk) && mk.has('I');
          row.apHasImage = await apHasImage(r, d);
        } else row.action = await readAction(d, (x) => r.resolve(x), pageIndex);
      } else if (ft === 'Btn') row.kind = (ff & (1 << 15)) !== 0 ? 'radio' : 'checkbox';
      else if (ft === 'Ch') row.kind = 'choice';
      else if (ft === 'Tx') {
        const fmt = readDateMarker(events.get('F') ?? '') ?? readDateMarker(events.get('K') ?? '');
        if (fmt !== null) {
          row.kind = 'date';
          row.date = { format: fmt, readable: formatTokens(fmt) !== null };
        } else row.kind = 'text';
      } else if (ft === 'Sig') {
        row.kind = 'signature';
        row.signed = isDict(v);
        row.visual = await visualRoute(r, p.dict, name);
        row.apHasImage = await apHasImage(r, d);
      }
      fields.push(row);
    }
  }
  // Document-level scripts.
  const root = await r.resolve(r.trailer.get('Root'));
  if (isDict(root)) {
    const js = await scriptOf(r, root.get('OpenAction'));
    if (js !== null) scripts.push({ where: 'OpenAction', field: null, kind: 'other', js });
    const names = await r.resolve(root.get('Names'));
    if (isDict(names) && names.has('JavaScript'))
      scripts.push({ where: 'Names/JavaScript', field: null, kind: 'other', js: '…' });
    const caa = await r.resolve(root.get('AA'));
    if (isDict(caa))
      for (const [ev, act] of caa) {
        const s = await scriptOf(r, act);
        if (s !== null) scripts.push({ where: `Root/AA/${ev}`, field: null, kind: 'other', js: s });
      }
  }
  return { fields, scripts };
}

if (import.meta.url === `file://${process.argv[1] ?? ''}`) {
  for (const file of process.argv.slice(2)) {
    const { fields, scripts } = await readFields(new Uint8Array(readFileSync(file)));
    console.log(`\n${file}`);
    for (const f of fields) {
      const extra = [
        f.action
          ? `action=${JSON.stringify(f.action.action)}${f.action.ignored.length ? ` ignored=${f.action.ignored.join(',')}` : ''}`
          : '',
        f.date ? `date=${f.date.format}${f.date.readable ? '' : ' (not readable)'}` : '',
        f.hasPicture !== undefined ? `picture=${String(f.hasPicture)}` : '',
        f.signed !== undefined ? `signed=${String(f.signed)} visual=${String(f.visual)}` : '',
        f.apHasImage !== undefined ? `apImage=${String(f.apHasImage)}` : '',
      ].filter(Boolean);
      console.log(
        `  p${String(f.page + 1)} ${f.kind.padEnd(9)} ${f.name.padEnd(14)} value=${JSON.stringify(f.value)}${f.readOnly ? ' read-only' : ''}${f.hidden ? ' hidden' : ''}${f.printed ? '' : ' not-printed'} ${extra.join(' ')}`,
      );
    }
    for (const s of scripts)
      console.log(`  script ${s.where} ${s.field ?? ''}: ${s.kind} ${JSON.stringify(s.js)}`);
  }
}
