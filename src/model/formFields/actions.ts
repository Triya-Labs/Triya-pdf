// A Button's On click action (M16-09, D-96, ADR-039 Amendment 1 decisions 2
// and 6; spike S37's actions.ts): the four actions Triya PDF writes and runs
// (Reset the form, Go to a page, Open a web link, Print), written as standard
// action dictionaries and read back from buttons made anywhere. Any other
// action, a script included, is kept in the file as it is and never run.
// Pure: values are the object layer's PdfValue.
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
} from '../pdf/objects';

export type ButtonAction =
  | { kind: 'none' }
  | { kind: 'reset' }
  | { kind: 'goto'; page: number }
  | { kind: 'uri'; uri: string }
  | { kind: 'print' };

export type ButtonActionKind = ButtonAction['kind'];

export const ACTION_KINDS: readonly ButtonActionKind[] = ['none', 'reset', 'goto', 'uri', 'print'];

/** Only web links: http and https (Open a web link asks first, as links do). */
export const isWebLink = (uri: string): boolean => /^https?:\/\/[^\s]+$/iu.test(uri.trim());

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
      return D({ Type: N('Action'), S: N('URI'), URI: S(a.uri.trim()) });
    case 'print':
      return D({ Type: N('Action'), S: N('Named'), N: N('Print') });
  }
}

/** What a button made anywhere does when clicked, as Triya PDF runs it. */
export type ReadButtonAction =
  | ButtonAction
  | { kind: 'reset-some'; fields: string[]; exclude: boolean }
  /** An action Triya PDF keeps but never runs (a script, Submit, Hide, other named actions…). */
  | { kind: 'other' };

export interface ReadAction {
  action: ReadButtonAction;
  /** Where it was found: the widget's /A, or its mouse-up /AA /U. */
  from: 'A' | 'AA/U' | null;
}

type Resolve = (v: PdfValue | undefined) => Promise<PdfValue | undefined>;

const text = (v: PdfValue | undefined): string | undefined =>
  v instanceof PdfString ? v.text() : v instanceof PdfName ? v.name : undefined;

/**
 * The action of a widget: /A first (it takes precedence, ISO 32000-1 table
 * 168), else the mouse-up /AA /U; a /Next chain is not followed. `pageIndex`
 * maps a page object to its index (-1: not a page); `named` looks a named
 * destination up (null: none by that name).
 */
export async function readAction(
  widget: PdfDict,
  resolve: Resolve,
  pageIndex: (ref: PdfRef) => number,
  named: (name: string) => Promise<number | null> = () => Promise.resolve(null),
): Promise<ReadAction> {
  let from: ReadAction['from'] = null;
  let act = await resolve(widget.get('A'));
  if (isDict(act)) from = 'A';
  else {
    const aa = await resolve(widget.get('AA'));
    act = isDict(aa) ? await resolve(aa.get('U')) : undefined;
    if (isDict(act)) from = 'AA/U';
  }
  if (!isDict(act)) return { action: { kind: 'none' }, from };
  const other = { action: { kind: 'other' as const }, from };
  switch (nameOf(act.get('S'))) {
    case 'ResetForm': {
      const fields = await resolve(act.get('Fields'));
      const flags = await resolve(act.get('Flags'));
      if (!Array.isArray(fields) || fields.length === 0) return { action: { kind: 'reset' }, from };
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
        action: {
          kind: 'reset-some',
          fields: names,
          exclude: typeof flags === 'number' && (flags & 1) === 1,
        },
        from,
      };
    }
    case 'GoTo': {
      const dest = await resolve(act.get('D'));
      const target = Array.isArray(dest) ? dest[0] : undefined;
      if (target instanceof PdfRef) {
        const page = pageIndex(target);
        if (page >= 0) return { action: { kind: 'goto', page }, from };
      }
      if (typeof target === 'number' && target >= 0)
        return { action: { kind: 'goto', page: Math.floor(target) }, from };
      const name = text(dest);
      if (name !== undefined) {
        const page = await named(name);
        if (page !== null && page >= 0) return { action: { kind: 'goto', page }, from };
      }
      return other;
    }
    case 'URI': {
      const uri = text(act.get('URI'));
      return uri !== undefined && isWebLink(uri) ? { action: { kind: 'uri', uri }, from } : other;
    }
    case 'Named':
      return nameOf(act.get('N')) === 'Print' ? { action: { kind: 'print' }, from } : other;
    default:
      return other;
  }
}

/** Whether a field's full name is one a Reset of some fields resets. */
export function resetsField(
  a: { fields: readonly string[]; exclude: boolean },
  name: string,
): boolean {
  // A listed name covers the field and its kids ("Address" resets "Address.City").
  const listed = a.fields.some((f) => name === f || name.startsWith(`${f}.`));
  return a.exclude ? !listed : listed;
}
