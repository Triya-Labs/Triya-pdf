// The built-in stamps (M16-14, D-98, plan "Built-in stamps"; owner's Q16 and
// Q22): 85 stamps in eight sets, in one look drawn for Triya PDF (bold
// capitals, a rounded border, an optional symbol from symbols.ts), never
// copied from another product's stamps (rule 15). Colour by meaning: green
// for approval, red for refusal and stop, blue for information and issue,
// amber for caution and hold, grey for neutral. Every word is an i18n key
// (rule 11), so a stamp is written in the UI language when it is placed, and
// then fixed in the file as any stamp's words are.
//
// The ninth set, Review status, is made from the active status scheme (D-23):
// one stamp per code (`statusDesign`). Pure: the words come through a
// `translate` callback.
import { msg, type MessageKey } from '../../i18n/keys';
import { DEFAULT_BODY_FONT, DEFAULT_TITLE_FONT, type StampDesign, type SymbolName } from './design';

/** The colours by meaning (standard swatches: green, dark red, dark blue, dark orange, grey). */
export const MEANING = {
  approve: '#008000',
  refuse: '#c00000',
  inform: '#0000c0',
  caution: '#c06000',
  neutral: '#595959',
} as const;
export type Meaning = keyof typeof MEANING;

export const BUILT_IN_SETS = [
  'standard',
  'engineering',
  'signoff',
  'dated',
  'qaqc',
  'piping',
  'electrical',
  'civil',
] as const;
export type BuiltInSet = (typeof BUILT_IN_SETS)[number];

export const SET_NAMES: Record<BuiltInSet, MessageKey> = {
  standard: msg('stamps.set.standard'),
  engineering: msg('stamps.set.engineering'),
  signoff: msg('stamps.set.signoff'),
  dated: msg('stamps.set.dated'),
  qaqc: msg('stamps.set.qaqc'),
  piping: msg('stamps.set.piping'),
  electrical: msg('stamps.set.electrical'),
  civil: msg('stamps.set.civil'),
};

/** What a built-in stamp shows besides its words. */
type Kind =
  /** The words alone. */
  | { kind: 'word' }
  /** The words and the date it was placed. */
  | { kind: 'wordDate' }
  /** The words and a blank asked when it is placed (its name is the key's text). */
  | { kind: 'wordBlank'; blank: MessageKey }
  /** A sign-off table: name and date (and the time). */
  | { kind: 'signoff'; time?: true }
  /** Prepared / Checked / Approved: three rows of a blank name and the date. */
  | { kind: 'signoff3' }
  /** A date (with the words as its caption, when it has any), the time or the revision under it. */
  | { kind: 'date'; under?: 'time' | 'rev'; caption: boolean };

export interface BuiltInStamp {
  /** `standard.approved`: its set and its own name (stable: recent and favourites keep it). */
  id: string;
  set: BuiltInSet;
  /** Its words: the name in the gallery and the stamp's title. */
  words: MessageKey;
  meaning: Meaning;
  symbol?: SymbolName;
  look: Kind;
}

const WORD: Kind = { kind: 'word' };
const s = (
  set: BuiltInSet,
  name: string,
  words: MessageKey,
  meaning: Meaning,
  symbol?: SymbolName,
  look: Kind = WORD,
): BuiltInStamp => ({
  id: `${set}.${name}`,
  set,
  words,
  meaning,
  look,
  ...(symbol ? { symbol } : {}),
});

export const BUILT_IN_STAMPS: readonly BuiltInStamp[] = [
  // Standard (18).
  s('standard', 'approved', msg('stamps.builtIn.standard.approved'), 'approve', 'tick'),
  s('standard', 'notApproved', msg('stamps.builtIn.standard.notApproved'), 'refuse', 'cross'),
  s('standard', 'rejected', msg('stamps.builtIn.standard.rejected'), 'refuse', 'cross'),
  s('standard', 'reviewed', msg('stamps.builtIn.standard.reviewed'), 'inform', 'tick'),
  s('standard', 'received', msg('stamps.builtIn.standard.received'), 'inform'),
  s('standard', 'revised', msg('stamps.builtIn.standard.revised'), 'caution'),
  s('standard', 'draft', msg('stamps.builtIn.standard.draft'), 'neutral'),
  s('standard', 'final', msg('stamps.builtIn.standard.final'), 'approve'),
  s('standard', 'void', msg('stamps.builtIn.standard.void'), 'refuse'),
  s('standard', 'verified', msg('stamps.builtIn.standard.verified'), 'approve', 'tick'),
  s('standard', 'completed', msg('stamps.builtIn.standard.completed'), 'approve', 'tick'),
  s('standard', 'confidential', msg('stamps.builtIn.standard.confidential'), 'refuse', 'lock'),
  s('standard', 'forComment', msg('stamps.builtIn.standard.forComment'), 'inform'),
  s(
    'standard',
    'forInformation',
    msg('stamps.builtIn.standard.forInformation'),
    'inform',
    'information',
  ),
  s('standard', 'urgent', msg('stamps.builtIn.standard.urgent'), 'refuse', 'warning'),
  s('standard', 'expired', msg('stamps.builtIn.standard.expired'), 'refuse', 'clock'),
  s('standard', 'copy', msg('stamps.builtIn.standard.copy'), 'neutral'),
  s('standard', 'original', msg('stamps.builtIn.standard.original'), 'inform'),
  // Engineering (21).
  s('engineering', 'ifr', msg('stamps.builtIn.engineering.ifr'), 'inform', 'arrow'),
  s('engineering', 'ifa', msg('stamps.builtIn.engineering.ifa'), 'inform', 'arrow'),
  s('engineering', 'ifi', msg('stamps.builtIn.engineering.ifi'), 'inform', 'arrow'),
  s('engineering', 'ifd', msg('stamps.builtIn.engineering.ifd'), 'inform', 'arrow'),
  s('engineering', 'ift', msg('stamps.builtIn.engineering.ift'), 'inform', 'arrow'),
  s('engineering', 'ifp', msg('stamps.builtIn.engineering.ifp'), 'inform', 'arrow'),
  s('engineering', 'iff', msg('stamps.builtIn.engineering.iff'), 'approve', 'arrow'),
  s('engineering', 'ifc', msg('stamps.builtIn.engineering.ifc'), 'approve', 'arrow'),
  s('engineering', 'asBuilt', msg('stamps.builtIn.engineering.asBuilt'), 'approve'),
  s('engineering', 'preliminary', msg('stamps.builtIn.engineering.preliminary'), 'caution'),
  s(
    'engineering',
    'notForConstruction',
    msg('stamps.builtIn.engineering.notForConstruction'),
    'refuse',
    'warning',
  ),
  s('engineering', 'referenceOnly', msg('stamps.builtIn.engineering.referenceOnly'), 'neutral'),
  s('engineering', 'superseded', msg('stamps.builtIn.engineering.superseded'), 'refuse'),
  s('engineering', 'hold', msg('stamps.builtIn.engineering.hold'), 'caution', 'warning'),
  s('engineering', 'cancelled', msg('stamps.builtIn.engineering.cancelled'), 'refuse', 'cross'),
  s(
    'engineering',
    'approvedAsNoted',
    msg('stamps.builtIn.engineering.approvedAsNoted'),
    'approve',
    'tick',
  ),
  s('engineering', 'reviseResubmit', msg('stamps.builtIn.engineering.reviseResubmit'), 'caution'),
  s(
    'engineering',
    'noExceptions',
    msg('stamps.builtIn.engineering.noExceptions'),
    'approve',
    'tick',
  ),
  s('engineering', 'checked', msg('stamps.builtIn.engineering.checked'), 'approve', 'tick'),
  s(
    'engineering',
    'fieldVerified',
    msg('stamps.builtIn.engineering.fieldVerified'),
    'approve',
    'tick',
  ),
  s('engineering', 'redLine', msg('stamps.builtIn.engineering.redLine'), 'refuse'),
  // Sign-off (7).
  s('signoff', 'preparedBy', msg('stamps.builtIn.signoff.preparedBy'), 'inform', undefined, {
    kind: 'signoff',
  }),
  s('signoff', 'checkedBy', msg('stamps.builtIn.signoff.checkedBy'), 'inform', undefined, {
    kind: 'signoff',
  }),
  s('signoff', 'reviewedBy', msg('stamps.builtIn.signoff.reviewedBy'), 'inform', undefined, {
    kind: 'signoff',
  }),
  s('signoff', 'approvedBy', msg('stamps.builtIn.signoff.approvedBy'), 'approve', 'tick', {
    kind: 'signoff',
  }),
  s('signoff', 'verifiedBy', msg('stamps.builtIn.signoff.verifiedBy'), 'approve', 'tick', {
    kind: 'signoff',
  }),
  s('signoff', 'receivedBy', msg('stamps.builtIn.signoff.receivedBy'), 'inform', undefined, {
    kind: 'signoff',
    time: true,
  }),
  s('signoff', 'three', msg('stamps.builtIn.signoff.three'), 'inform', undefined, {
    kind: 'signoff3',
  }),
  // Dated (5).
  s('dated', 'date', msg('stamps.builtIn.dated.date'), 'inform', undefined, {
    kind: 'date',
    caption: false,
  }),
  s('dated', 'dateTime', msg('stamps.builtIn.dated.dateTime'), 'inform', 'clock', {
    kind: 'date',
    under: 'time',
    caption: false,
  }),
  s('dated', 'received', msg('stamps.builtIn.dated.received'), 'inform', undefined, {
    kind: 'date',
    caption: true,
  }),
  s('dated', 'issued', msg('stamps.builtIn.dated.issued'), 'inform', undefined, {
    kind: 'date',
    caption: true,
  }),
  s('dated', 'revised', msg('stamps.builtIn.dated.revised'), 'caution', undefined, {
    kind: 'date',
    under: 'rev',
    caption: true,
  }),
  // QA/QC (10).
  s('qaqc', 'holdPoint', msg('stamps.builtIn.qaqc.holdPoint'), 'refuse', 'warning'),
  s('qaqc', 'witnessPoint', msg('stamps.builtIn.qaqc.witnessPoint'), 'caution'),
  s('qaqc', 'reviewPoint', msg('stamps.builtIn.qaqc.reviewPoint'), 'inform'),
  s('qaqc', 'inspected', msg('stamps.builtIn.qaqc.inspected'), 'approve', 'tick'),
  s('qaqc', 'accepted', msg('stamps.builtIn.qaqc.accepted'), 'approve', 'tick'),
  s('qaqc', 'notAccepted', msg('stamps.builtIn.qaqc.notAccepted'), 'refuse', 'cross'),
  s('qaqc', 'ncrRaised', msg('stamps.builtIn.qaqc.ncrRaised'), 'refuse', 'warning', {
    kind: 'wordBlank',
    blank: msg('stamps.builtIn.blank.ncrNo'),
  }),
  s('qaqc', 'punchItem', msg('stamps.builtIn.qaqc.punchItem'), 'caution', undefined, {
    kind: 'wordBlank',
    blank: msg('stamps.builtIn.blank.punchNo'),
  }),
  s('qaqc', 'tested', msg('stamps.builtIn.qaqc.tested'), 'approve', 'tick'),
  s('qaqc', 'released', msg('stamps.builtIn.qaqc.released'), 'approve', 'tick'),
  // Piping and mechanical (8).
  s('piping', 'lineChecked', msg('stamps.builtIn.piping.lineChecked'), 'approve', 'tick'),
  s('piping', 'pidChecked', msg('stamps.builtIn.piping.pidChecked'), 'approve', 'tick'),
  s('piping', 'isoChecked', msg('stamps.builtIn.piping.isoChecked'), 'approve', 'tick'),
  s('piping', 'hydrotest', msg('stamps.builtIn.piping.hydrotest'), 'approve', 'tick', {
    kind: 'wordDate',
  }),
  s('piping', 'flushing', msg('stamps.builtIn.piping.flushing'), 'approve', 'tick', {
    kind: 'wordDate',
  }),
  s('piping', 'nde', msg('stamps.builtIn.piping.nde'), 'approve', 'tick'),
  s('piping', 'weldInspected', msg('stamps.builtIn.piping.weldInspected'), 'approve', 'tick'),
  s('piping', 'tieIn', msg('stamps.builtIn.piping.tieIn'), 'inform', undefined, {
    kind: 'wordBlank',
    blank: msg('stamps.builtIn.blank.tieInNo'),
  }),
  // Electrical and instruments (8).
  s('electrical', 'loopChecked', msg('stamps.builtIn.electrical.loopChecked'), 'approve', 'tick'),
  s('electrical', 'cableTested', msg('stamps.builtIn.electrical.cableTested'), 'approve', 'tick'),
  s(
    'electrical',
    'insulationTested',
    msg('stamps.builtIn.electrical.insulationTested'),
    'approve',
    'tick',
  ),
  s(
    'electrical',
    'continuityChecked',
    msg('stamps.builtIn.electrical.continuityChecked'),
    'approve',
    'tick',
  ),
  s(
    'electrical',
    'earthingChecked',
    msg('stamps.builtIn.electrical.earthingChecked'),
    'approve',
    'tick',
  ),
  s(
    'electrical',
    'terminationChecked',
    msg('stamps.builtIn.electrical.terminationChecked'),
    'approve',
    'tick',
  ),
  s('electrical', 'calibrated', msg('stamps.builtIn.electrical.calibrated'), 'approve', 'tick', {
    kind: 'wordDate',
  }),
  s('electrical', 'isolated', msg('stamps.builtIn.electrical.isolated'), 'refuse', 'lock'),
  // Civil and structural (8).
  s('civil', 'settingOut', msg('stamps.builtIn.civil.settingOut'), 'approve', 'tick'),
  s('civil', 'levelChecked', msg('stamps.builtIn.civil.levelChecked'), 'approve', 'tick'),
  s('civil', 'surveyChecked', msg('stamps.builtIn.civil.surveyChecked'), 'approve', 'tick'),
  s('civil', 'rebarInspected', msg('stamps.builtIn.civil.rebarInspected'), 'approve', 'tick'),
  s('civil', 'formworkInspected', msg('stamps.builtIn.civil.formworkInspected'), 'approve', 'tick'),
  s('civil', 'approvedToPour', msg('stamps.builtIn.civil.approvedToPour'), 'approve', 'tick'),
  s('civil', 'concretePoured', msg('stamps.builtIn.civil.concretePoured'), 'inform', undefined, {
    kind: 'wordDate',
  }),
  s('civil', 'backfillApproved', msg('stamps.builtIn.civil.backfillApproved'), 'approve', 'tick'),
];

/** The words the designs share (labels of a sign-off table, "Rev."). */
export const SHARED_WORDS = {
  name: msg('stamps.builtIn.label.name'),
  date: msg('stamps.builtIn.label.date'),
  prepared: msg('stamps.builtIn.label.prepared'),
  checked: msg('stamps.builtIn.label.checked'),
  approved: msg('stamps.builtIn.label.approved'),
  preparedBy: msg('stamps.builtIn.signoff.preparedBy'),
  checkedBy: msg('stamps.builtIn.signoff.checkedBy'),
  approvedBy: msg('stamps.builtIn.signoff.approvedBy'),
  rev: msg('stamps.builtIn.label.rev'),
} as const;

export type Translate = (key: MessageKey) => string;

/** Words made safe inside a `{blank}`'s braces (a blank's name has no braces and is short). */
const blankName = (w: string): string =>
  Array.from(w.replace(/[{}\n]/gu, ' ').trim())
    .slice(0, 40)
    .join('');

/** The look every built-in shares. */
const base = (
  color: string,
  symbol: SymbolName | undefined,
): Pick<StampDesign, 'shape' | 'border' | 'color' | 'titleFont' | 'bodyFont' | 'symbol'> => ({
  shape: 'rounded',
  border: 'single',
  color,
  titleFont: DEFAULT_TITLE_FONT,
  bodyFont: DEFAULT_BODY_FONT,
  ...(symbol ? { symbol } : {}),
});

/** A built-in stamp's design, its words in the UI language (`tr`). */
export function builtInDesign(b: BuiltInStamp, tr: Translate): StampDesign {
  const look = base(MEANING[b.meaning], b.symbol);
  const title = tr(b.words);
  const k = b.look;
  switch (k.kind) {
    case 'wordDate':
      return { ...look, layout: 'word', title, values: '{date}' };
    case 'wordBlank': {
      const n = blankName(tr(k.blank));
      return { ...look, layout: 'word', title, values: `${n} {${n}}` };
    }
    case 'signoff':
      return {
        ...look,
        layout: 'signoff',
        title,
        rows: [
          { label: tr(SHARED_WORDS.name), cells: ['{name}'] },
          { label: tr(SHARED_WORDS.date), cells: k.time ? ['{date}', '{time}'] : ['{date}'] },
        ],
      };
    case 'signoff3':
      return {
        ...look,
        layout: 'signoff',
        title,
        rows: (
          [
            [SHARED_WORDS.prepared, SHARED_WORDS.preparedBy],
            [SHARED_WORDS.checked, SHARED_WORDS.checkedBy],
            [SHARED_WORDS.approved, SHARED_WORDS.approvedBy],
          ] as const
        ).map(([label, blank]) => ({
          label: tr(label),
          cells: [`{${blankName(tr(blank))}}`, '{date}'],
        })),
      };
    case 'date':
      return {
        ...look,
        layout: 'date',
        title: k.caption ? title : '',
        date: '{date}',
        dateFormat: 'dmony',
        ...(k.under === 'time' ? { time: '{time}' } : {}),
        ...(k.under === 'rev' ? { time: `${tr(SHARED_WORDS.rev)} {rev}` } : {}),
      };
    default:
      return { ...look, layout: 'word', title };
  }
}

/**
 * A review status stamp (D-23; the Dynamic Stamp of M3-14 as a vector stamp):
 * the code and its label, the reviewer and the date, the document's number
 * and revision. `has` leaves out a number or revision the document does not
 * have, so the stamp never shows "Rev." alone. `status` keeps the code and
 * label as typed in /Contents, as the CRS has always read them.
 */
export function statusDesign(
  code: { code: string; label: string; color: string },
  has: { docNo: boolean; rev: boolean } = { docNo: true, rev: true },
): StampDesign {
  return withStatusLine(
    {
      ...base(code.color, undefined),
      layout: 'word',
      title: `${code.code} ${code.label}`.trim(),
      subtitle: '{name} · {date}',
      status: true,
    },
    has,
  );
}

/** A status design with its document line for what the document `has` (none: no line). */
export function withStatusLine(d: StampDesign, has: { docNo: boolean; rev: boolean }): StampDesign {
  const rest = { ...d };
  delete rest.values;
  const doc = [has.docNo ? '{docNo}' : '', has.rev ? 'Rev. {rev}' : ''].filter(Boolean).join(' · ');
  return doc ? { ...rest, values: doc } : rest;
}
