// The form field kinds Triya PDF writes with its own object layer (M16-09,
// D-96, ADR-039 Amendment 1): Button and Image (push buttons), Signature and
// Date (M16-10). @embedpdf/plugin-form can't make or change them, so the Work
// worker reads them from the file ("facts") and writes them (formFields.ts),
// and the main thread shows and edits what it reads. A Date field is a text
// field to everyone else, filled like one; only its format is ours to write.
// Pure types and defaults.
import type { ButtonAction, ReadButtonAction } from './actions';
import type { FieldFont } from './fonts';
import type { DateFormatId } from './markers';

export type OwnKind = 'button' | 'image' | 'signature';

/** Shown (/F 4, print), hidden (/F 2), or shown but not printed (/F 0). */
export type Visibility = 'shown' | 'hidden' | 'noPrint';
export const VISIBILITIES: readonly Visibility[] = ['shown', 'hidden', 'noPrint'];

/** A box's look with colours as `#RRGGBB` (null: none). */
export interface OwnLook {
  fill: string | null;
  border: string | null;
  width: number;
  style: 'flat' | 'raised';
}

export interface OwnCaption {
  font: FieldFont;
  size: number;
  color: string;
}

/** What the Work worker reads of a Button, Image or Signature widget. */
export interface OwnFieldFacts {
  /** The annotation id (/NM, or the stable `obj-<n>`), as EmbedPDF has it. */
  id: string;
  page: number;
  /** The field's full name. */
  name: string;
  kind: OwnKind;
  /** /MK /CA (a Button's label). */
  label: string;
  look: OwnLook;
  caption: OwnCaption;
  /** /TU, or ''. */
  tooltip: string;
  readOnly: boolean;
  visibility: Visibility;
  action: ReadButtonAction;
  /**
   * An Image field with a picture (/MK /I); a Signature field with a visual
   * signature in its own appearance (route b, never when `signed`).
   */
  hasPicture: boolean;
  /** A Signature field that holds a certificate signature (/V). */
  signed: boolean;
}

/**
 * A text field marked as a date by its format scripts (/AA /F or /K), made
 * by Triya PDF or elsewhere (M16-10). `format` is one of the four when it is;
 * `readable` says whether Triya PDF can read and write dates in `pattern`
 * (a pattern with a time in it can't: the field stays a plain text field).
 */
export interface DateFieldFacts {
  id: string;
  page: number;
  name: string;
  pattern: string;
  format: DateFormatId | null;
  readable: boolean;
}

/**
 * A visual signature for a signature field (route b): Sign Document's
 * drawing as strokes (the pad's CSS pixels, top-left origin) or its picture
 * (a typed or uploaded signature: a PNG, or a JPG) as the file's bytes.
 */
export type VisualMark =
  | {
      kind: 'ink';
      /** Each stroke's points as x, y pairs. */
      strokes: number[][];
      width: number;
      /** `#RRGGBB`. */
      color: string;
    }
  | { kind: 'picture'; bytes: ArrayBuffer };

/** What Field Properties changes on a Button or Image field (absent: kept). */
export interface OwnFieldProps {
  name?: string;
  label?: string;
  look?: OwnLook;
  caption?: OwnCaption;
  tooltip?: string;
  readOnly?: boolean;
  visibility?: Visibility;
  action?: ButtonAction;
}

/** A user-space rectangle [x0, y0, x1, y1]. */
export type UserRect = [number, number, number, number];

/** One change of the Work worker's field writer. */
export type OwnFieldOp =
  | {
      op: 'create';
      kind: NewKind;
      page: number;
      rect: UserRect;
      /** The new widget's /NM (the annotation plugin's id). */
      nm: string;
      name: string;
      props: OwnFieldProps;
      /** A Date field's format (the first of the four when absent). */
      format?: DateFormatId;
    }
  | { op: 'update'; id: string; page: number; props: OwnFieldProps }
  | { op: 'picture'; id: string; page: number; image: ArrayBuffer }
  | { op: 'clearPicture'; id: string; page: number }
  | { op: 'delete'; items: { id: string; page: number }[] }
  /** Duplicate (M16-05): a copy of each at `rect`, named `name`, with the id `nm`. */
  | {
      op: 'duplicate';
      items: { id: string; page: number; nm: string; name: string; rect: UserRect }[];
    }
  /** A text field's date format, set or (null) taken away (M16-10). */
  | { op: 'dateFormat'; id: string; page: number; format: DateFormatId | null }
  /** A visual signature fitted into an empty signature field (M16-10, route b). */
  | { op: 'sign'; id: string; page: number; mark: VisualMark }
  | { op: 'clearSignature'; id: string; page: number };

/** The kinds the field writer makes (M16-09, M16-10). */
export type NewKind = 'button' | 'image' | 'signature' | 'date';

/** A new Button: grey, raised, black 11 pt Helvetica (spike S37's first button). */
export const BUTTON_LOOK: OwnLook = {
  fill: '#DBDEE3',
  border: '#5A5E66',
  width: 1,
  style: 'raised',
};
export const BUTTON_CAPTION: OwnCaption = { font: 'helvetica', size: 11, color: '#000000' };
/** A new Image field: white with a grey border. */
export const IMAGE_LOOK: OwnLook = { fill: '#FFFFFF', border: '#8C8C8C', width: 1, style: 'flat' };

/** A new Signature field: a grey border, no fill (spike S37's signature box). */
export const SIGNATURE_LOOK: OwnLook = { fill: null, border: '#8C8C8C', width: 1, style: 'flat' };
/** A new Date field looks like a new Text Field: white, a black border, 12 pt Helvetica. */
export const DATE_LOOK: OwnLook = { fill: '#FFFFFF', border: '#000000', width: 1, style: 'flat' };
export const DATE_FONT_SIZE = 12;

/** Default sizes when a tool is clicked rather than dragged (points). */
export const BUTTON_SIZE = { width: 96, height: 24 };
export const IMAGE_SIZE = { width: 144, height: 108 };
export const SIGNATURE_SIZE = { width: 180, height: 48 };
export const DATE_SIZE = { width: 110, height: 24 };

/** A visual signature keeps this much room inside the field's border (points). */
export const SIGNATURE_PAD = 2;

/** The largest font size a label may have, and the smallest. */
export const MIN_LABEL_SIZE = 4;
export const MAX_LABEL_SIZE = 72;
export const MAX_BORDER_WIDTH = 12;
