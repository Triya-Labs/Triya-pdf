// Spike S37 (M16-02, D-96): the four On click actions of a Button, written as
// standard action dictionaries, and read back from buttons made anywhere.
// Triya PDF runs only these four; any other action, a script included, does
// nothing. Pure: values are the object layer's PdfValue.
import {
  D,
  N,
  PdfName,
  PdfRef,
  PdfString,
  S,
  isDict,
  nameOf,
  type PdfDict,
  type PdfValue,
} from '../../src/model/pdf/objects.ts';

export type ButtonAction =
  | { kind: 'none' }
  | { kind: 'reset' }
  | { kind: 'goto'; page: number }
  | { kind: 'uri'; uri: string }
  | { kind: 'print' };

/** Only web links: http and https (Open a web link asks first, as links do). */
export const isWebLink = (uri: string): boolean => /^https?:\/\/[^\s]+$/iu.test(uri);

/**
 * The /A dictionary for an action, or null for None. Go to a page lands on the
 * top of the page and keeps the reader's zoom (/XYZ null top null).
 */
export function actionDict(
  a: ButtonAction,
  page: (index: number) => { ref: PdfRef; top: number },
): PdfDict | null {
  switch (a.kind) {
    case 'none':
      return null;
    case 'reset':
      // No /Fields: every field of the form (Reset Form does the same).
      return D({ Type: N('Action'), S: N('ResetForm') });
    case 'goto': {
      const p = page(a.page);
      return D({ Type: N('Action'), S: N('GoTo'), D: [p.ref, N('XYZ'), null, p.top, null] });
    }
    case 'uri':
      if (!isWebLink(a.uri)) throw new Error('only http and https links');
      return D({ Type: N('Action'), S: N('URI'), URI: S(a.uri) });
    case 'print':
      return D({ Type: N('Action'), S: N('Named'), N: N('Print') });
  }
}

/** What a button made anywhere does when clicked, as Triya PDF would run it. */
export interface ReadAction {
  action:
    | ButtonAction
    | { kind: 'goto-named'; name: string }
    | { kind: 'reset-some'; fields: string[]; exclude: boolean };
  /** Where it was found: the widget's /A, or its mouse-up /AA /U. */
  from: 'A' | 'AA/U' | null;
  /** Kinds ignored: a /Next chain after the first action, or an action of another type. */
  ignored: string[];
}

type Resolve = (v: PdfValue | undefined) => Promise<PdfValue | undefined>;

const text = (v: PdfValue | undefined): string | undefined =>
  v instanceof PdfString ? v.text() : v instanceof PdfName ? v.name : undefined;

/**
 * The action of a widget: /A first (it takes precedence, ISO 32000-1 table 168),
 * else the mouse-up /AA /U. `pageIndex` maps a page object to its index.
 */
export async function readAction(
  widget: PdfDict,
  resolve: Resolve,
  pageIndex: (ref: PdfRef) => number,
): Promise<ReadAction> {
  let from: ReadAction['from'] = null;
  let act = await resolve(widget.get('A'));
  if (isDict(act)) from = 'A';
  else {
    const aa = await resolve(widget.get('AA'));
    act = isDict(aa) ? await resolve(aa.get('U')) : undefined;
    if (isDict(act)) from = 'AA/U';
  }
  const none = { action: { kind: 'none' as const }, from, ignored: [] as string[] };
  if (!isDict(act)) return none;
  const ignored: string[] = [];
  const next = await resolve(act.get('Next'));
  if (next !== undefined && next !== null) ignored.push('Next');
  const s = nameOf(act.get('S'));
  switch (s) {
    case 'ResetForm': {
      const fields = await resolve(act.get('Fields'));
      const flags = await resolve(act.get('Flags'));
      if (!Array.isArray(fields) || fields.length === 0)
        return { action: { kind: 'reset' }, from, ignored };
      const names: string[] = [];
      for (const f of fields) {
        if (f instanceof PdfString) names.push(f.text());
        else {
          const d = await resolve(f);
          const t = isDict(d) ? text(d.get('T')) : undefined;
          if (t !== undefined) names.push(t);
        }
      }
      return {
        action: { kind: 'reset-some', fields: names, exclude: ((flags as number) & 1) === 1 },
        from,
        ignored,
      };
    }
    case 'GoTo': {
      const dest = await resolve(act.get('D'));
      if (Array.isArray(dest) && dest[0] instanceof PdfRef) {
        const page = pageIndex(dest[0]);
        if (page >= 0) return { action: { kind: 'goto', page }, from, ignored };
      }
      if (Array.isArray(dest) && typeof dest[0] === 'number')
        return { action: { kind: 'goto', page: dest[0] }, from, ignored };
      const name = text(dest);
      if (name !== undefined) return { action: { kind: 'goto-named', name }, from, ignored };
      return { ...none, ignored: [...ignored, 'GoTo without a page'] };
    }
    case 'URI': {
      const uri = text(act.get('URI'));
      if (uri !== undefined && isWebLink(uri))
        return { action: { kind: 'uri', uri }, from, ignored };
      return { ...none, ignored: [...ignored, 'URI that is not a web link'] };
    }
    case 'Named':
      if (nameOf(act.get('N')) === 'Print') return { action: { kind: 'print' }, from, ignored };
      return { ...none, ignored: [...ignored, `Named ${nameOf(act.get('N')) ?? '?'}`] };
    default:
      return { ...none, ignored: [...ignored, s ?? '?'] };
  }
}
