// The only script strings Triya PDF ever writes (M16-09, D-96, ADR-039
// decision 4 and Amendment 1 decisions 3, 4 and 6; spike S37's markers.ts),
// and how it recognises them, its own and other apps', by pattern. Triya PDF
// never runs a script. Date and Image fields carry fixed strings that other
// desktop readers treat as "this is a date in format X" and "let the person
// pick a picture"; they come from this fixed table, never from anything a
// person types (a test checks every writer). Pure: no engine, no DOM.

/** The four date formats of Q7 (owner, 2026-12-18), as other readers spell them. */
export const DATE_FORMATS = [
  { id: 'iso', pattern: 'yyyy-mm-dd', sample: '2026-12-18' },
  { id: 'dmy', pattern: 'dd/mm/yyyy', sample: '18/12/2026' },
  { id: 'mdy', pattern: 'mm/dd/yyyy', sample: '12/18/2026' },
  { id: 'dmony', pattern: 'dd mmm yyyy', sample: '18 Dec 2026' },
] as const;
export type DateFormatId = (typeof DATE_FORMATS)[number]['id'];

/** The two scripts that mark a text field as a date field in `pattern`. */
export function dateScripts(id: DateFormatId): { format: string; keystroke: string } {
  const f = DATE_FORMATS.find((d) => d.id === id);
  if (!f) throw new Error(`unknown date format ${id}`);
  return {
    format: `AFDate_FormatEx("${f.pattern}");`,
    keystroke: `AFDate_KeystrokeEx("${f.pattern}");`,
  };
}

/** The script that makes a push button an image field in other readers (mouse up). */
export const IMAGE_PICK = 'event.target.buttonImportIcon();';

/**
 * The older numbered date formats (`AFDate_Format(n)`, `AFDate_Keystroke(n)`)
 * that forms made elsewhere still carry. Public: the AFDate_Format table in
 * the PDF forms scripting reference, also in PDFium's fxjs.
 */
const NUMBERED = [
  'm/d',
  'm/d/yy',
  'mm/dd/yy',
  'mm/yy',
  'd-mmm',
  'd-mmm-yy',
  'dd-mmm-yy',
  'yy-mm-dd',
  'mmm-yy',
  'mmmm-yy',
  'mmm d, yyyy',
  'mmmm d, yyyy',
  'm/d/yy h:MM tt',
  'm/d/yy HH:MM',
];

const DATE_EX = /^\s*AFDate_(?:FormatEx|KeystrokeEx)\(\s*"([^"\\]{1,40})"\s*\)\s*;?\s*$/u;
const DATE_NUM = /^\s*AFDate_(?:Format|Keystroke)\(\s*(\d{1,2})\s*\)\s*;?\s*$/u;
const IMAGE = /^\s*event\.target\.buttonImportIcon\(\s*\)\s*;?\s*$/u;

/** The date format a format (/AA /F) or keystroke (/AA /K) script names, or null. */
export function readDateMarker(js: string): string | null {
  const ex = DATE_EX.exec(js);
  if (ex?.[1] !== undefined) return ex[1];
  const n = DATE_NUM.exec(js);
  if (n?.[1] !== undefined) return NUMBERED[Number(n[1])] ?? null;
  return null;
}

/** Whether a mouse-up script is the pick-a-picture marker. */
export const isImageMarker = (js: string): boolean => IMAGE.test(js);

export type Token = 'd' | 'dd' | 'm' | 'mm' | 'mmm' | 'mmmm' | 'yy' | 'yyyy';

/**
 * A date format as tokens and separators, or null when Triya PDF cannot read
 * it (times, weekdays, anything else). Such a field stays a text field.
 */
export function formatTokens(pattern: string): (Token | { sep: string })[] | null {
  const out: (Token | { sep: string })[] = [];
  const re = /(yyyy|yy|mmmm|mmm|mm|m|dd|d)|([\s/.,-]+)|(.)/gu;
  let seen = 0;
  for (const m of pattern.matchAll(re)) {
    if (m[3] !== undefined) return null;
    if (m[1] !== undefined) {
      out.push(m[1] as Token);
      seen++;
    } else if (m[2] !== undefined) out.push({ sep: m[2] });
  }
  const has = (t: string) => out.some((x) => typeof x === 'string' && x.startsWith(t));
  return seen > 0 && has('d') && has('m') && has('y') ? out : null;
}

/** English month abbreviations, as the date scripts of other readers print and parse them. */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** A date written in `pattern` (the stored value: plain formatted text). */
export function formatDate(y: number, m: number, d: number, pattern: string): string {
  const tokens = formatTokens(pattern);
  if (!tokens) throw new Error(`unreadable date format ${pattern}`);
  const pad = (n: number) => String(n).padStart(2, '0');
  return tokens
    .map((t) => {
      if (typeof t !== 'string') return t.sep;
      switch (t) {
        case 'd':
          return String(d);
        case 'dd':
          return pad(d);
        case 'm':
          return String(m);
        case 'mm':
          return pad(m);
        case 'mmm':
          return MONTHS[m - 1] ?? '';
        case 'mmmm':
          return MONTHS_LONG[m - 1] ?? '';
        case 'yy':
          return pad(y % 100);
        case 'yyyy':
          return String(y);
      }
    })
    .join('');
}

export type ScriptKind = 'date-format' | 'date-keystroke' | 'image-pick' | 'other';

/**
 * What a script found in a file is, by the fixed table only: Triya PDF writes
 * exactly these strings, so anything else is "other" (the audit of M16-09).
 */
export function classify(js: string, where: string): ScriptKind {
  for (const f of DATE_FORMATS) {
    const s = dateScripts(f.id);
    if (where === 'F' && js === s.format) return 'date-format';
    if (where === 'K' && js === s.keystroke) return 'date-keystroke';
  }
  if ((where === 'A' || where === 'U') && js === IMAGE_PICK) return 'image-pick';
  return 'other';
}
