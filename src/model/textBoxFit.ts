// Fit Box by Text Content (M16-05, D-94, ADR-039, owner Q3): a text box,
// callout or typewriter comment takes the size of its text as it is wrapped
// now: the width of the longest line and the height of all lines, plus the
// box's own padding and border. The text is measured where it is drawn, in
// the Render worker (D-52: our HarfBuzz layout for a library font, PDFium's
// own layout for the standard fonts); these pure parts say how wide the text
// area must be so that the wrap stays as it is, and where the box goes. The
// top-left corner stays where it is, along the box's own axes when it is
// turned; a callout keeps its arrow tip and its knee.
import {
  calculateRotatedRectAABB,
  rotatePointAround,
  type PdfAnnotationObject,
  type Position,
  type Rect,
} from '@embedpdf/models';

/** Points added to the measured text so rounding never wraps a line again. */
export const FIT_SLACK = 0.5;

/** Below this many points a box is not made narrower or shorter (the plugin's own minimum). */
export const MIN_FIT = 10;

/** One line of the text as it is wrapped now. */
export interface FitLine {
  text: string;
  /** Its width without trailing spaces, in points. */
  width: number;
}

/**
 * The width the text area needs to keep the wrap `lines` has, or null when no
 * narrower width keeps it (the box keeps its width). The tight width (the
 * longest line) is tried first; a layout that counts the space a line was
 * wrapped at (PDFium's) needs that space as well. `wrapAt` lays the text out
 * at a width and gives its lines' text. Pure.
 */
export function fitWidth(
  lines: readonly FitLine[],
  wrapAt: (width: number) => readonly string[],
  space: number,
  slack = FIT_SLACK,
): number | null {
  if (lines.length === 0) return null;
  const want = lines.map((l) => l.text);
  const same = (w: number): boolean => {
    const got = wrapAt(w);
    return got.length === want.length && got.every((t, i) => t === want[i]);
  };
  const tight = Math.max(...lines.map((l) => l.width)) + slack;
  if (same(tight)) return tight;
  // A soft-wrapped line (every line but the last) with the space it broke at.
  const spaced =
    Math.max(...lines.map((l, i) => l.width + (i < lines.length - 1 ? space : 0))) + slack;
  if (spaced > tight && same(spaced)) return spaced;
  return null;
}

/** What a text comment's fit reads from its plugin object. */
export type FitTarget = Pick<PdfAnnotationObject, 'rect'> & {
  intent?: string;
  rotation?: number;
  unrotatedRect?: Rect;
  strokeColor?: string;
  strokeWidth?: number;
  rectangleDifferences?: { left: number; top: number; right: number; bottom: number };
  calloutLine?: Position[];
  lineEnding?: unknown;
};

export const isCallout = (a: FitTarget): boolean =>
  a.intent === 'FreeTextCallout' || (Array.isArray(a.calloutLine) && a.calloutLine.length >= 2);

const isTypewriter = (a: FitTarget): boolean => a.intent === 'FreeTextTypeWriter';

/** The border width PDFium insets the text by (none for a typewriter or no border). */
function borderOf(a: FitTarget): number {
  if (isTypewriter(a)) return 0;
  const stroke = a.strokeColor;
  if (!stroke || stroke === 'transparent') return 0;
  const w = a.strokeWidth ?? 0;
  return Number.isFinite(w) && w > 0 ? w : 0;
}

/** Callouts are inset 2 pt more inside their text box (PDFium's numbers, S26). */
const CALLOUT_PAD = 2;

/** The text box a callout draws its frame around (its /Rect less /RD), top-left origin. */
export function calloutBox(a: FitTarget): Rect {
  const rd = a.rectangleDifferences ?? { left: 0, top: 0, right: 0, bottom: 0 };
  return {
    origin: { x: a.rect.origin.x + rd.left, y: a.rect.origin.y + rd.top },
    size: {
      width: Math.max(0, a.rect.size.width - rd.left - rd.right),
      height: Math.max(0, a.rect.size.height - rd.top - rd.bottom),
    },
  };
}

/**
 * The frame the text is drawn in, along the box's own axes: the box (a
 * callout's text box; a turned box's unturned rect) and the padding from its
 * edges to the text (the border, and 2 pt more in a callout). Pure.
 */
export function textFrame(a: FitTarget): { box: Rect; pad: number } {
  const bw = borderOf(a);
  if (isCallout(a)) return { box: calloutBox(a), pad: bw + CALLOUT_PAD };
  return { box: a.unrotatedRect ?? a.rect, pad: bw };
}

/** The width the text wraps at now. Pure. */
export function innerWidthOf(a: FitTarget): number {
  const { box, pad } = textFrame(a);
  return Math.max(0, box.size.width - 2 * pad);
}

const same = (p: number, q: number): boolean => Math.abs(p - q) < 0.01;

/** The rect around a callout's text box, leader and line ending (the plugin's own helper). */
export type CalloutRect = (
  textBox: Rect,
  calloutLine: Position[],
  lineEnding: unknown,
  strokeWidth: number,
) => Rect;

/** The callout helpers of the annotation plugin (`patching`), passed in so this stays pure. */
export interface CalloutHelpers {
  connectionPoint: (knee: Position, textBox: Rect) => Position;
  overallRect: CalloutRect;
  rd: (rect: Rect, textBox: Rect) => { left: number; top: number; right: number; bottom: number };
}

/**
 * The patch that gives the box a text area of `need` (points), its top-left
 * corner fixed along its own axes, or null when it is that size already. A
 * callout keeps its tip and its knee; its leader meets the new text box. Pure.
 */
export function fitPatch(
  a: FitTarget,
  need: { width: number; height: number },
  callout: CalloutHelpers,
): Partial<FitTarget> | null {
  const { box, pad } = textFrame(a);
  const width = Math.max(MIN_FIT, need.width + 2 * pad);
  const height = Math.max(MIN_FIT, need.height + 2 * pad);
  if (same(width, box.size.width) && same(height, box.size.height)) return null;
  const size = { width, height };
  if (isCallout(a)) {
    const textBox: Rect = { origin: box.origin, size };
    const line = a.calloutLine ?? [];
    const tip = line[0];
    if (!tip) return null;
    // Two points: the tip and where it meets the box; three: tip, knee, meeting point.
    const knee = line.length >= 3 ? line[1] : undefined;
    const meet = callout.connectionPoint(knee ?? tip, textBox);
    const calloutLine = knee ? [tip, knee, meet] : [tip, meet];
    const rect = callout.overallRect(textBox, calloutLine, a.lineEnding, a.strokeWidth ?? 1);
    return { rect, rectangleDifferences: callout.rd(rect, textBox), calloutLine };
  }
  const turn = a.rotation ?? 0;
  if (!a.unrotatedRect || turn % 360 === 0) {
    const rect: Rect = { origin: a.rect.origin, size };
    return a.unrotatedRect ? { rect, unrotatedRect: rect } : { rect };
  }
  // Turned about its centre: the turned top-left corner stays where it is on the page.
  const u = a.unrotatedRect;
  const centre = { x: u.origin.x + u.size.width / 2, y: u.origin.y + u.size.height / 2 };
  const corner = rotatePointAround(u.origin, centre, turn);
  const half = rotatePointAround({ x: -width / 2, y: -height / 2 }, { x: 0, y: 0 }, turn);
  // corner = newCentre + half, newCentre = origin + size / 2.
  const origin = { x: corner.x - half.x - width / 2, y: corner.y - half.y - height / 2 };
  const unrotatedRect: Rect = { origin, size };
  return { unrotatedRect, rect: calculateRotatedRectAABB(unrotatedRect, turn) };
}
