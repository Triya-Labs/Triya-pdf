// Fit Box by Text Content (M16-05, D-94, ADR-039, owner Q3): the selected text
// boxes, callouts and typewriters take the size of their text as it is wrapped
// now (width of the longest line, height of every line) plus their padding and
// border. The Render worker measures the text where it is drawn (rule 1,
// D-52); the new boxes are worked out here from those numbers (pure
// geometry, model/textBoxFit.ts) and applied as one undo step.
import { PdfAnnotationSubtype, type PdfAnnotationObject } from '@embedpdf/models';
import { patching } from '@embedpdf/plugin-annotation';
import { recordError } from '../../app/diagnostics';
import { msg, type MessageKey } from '../../i18n';
import { canEditMarkup } from '../collab/authors';
import { isSummary } from '../measure/summary/summary';
import { renderEngine } from '../view/host';
import {
  fitPatch,
  innerWidthOf,
  type CalloutHelpers,
  type FitTarget,
} from '../../model/textBoxFit';
import { fixedReason } from './properties/flagActions';
import { annotationCapability, annotationState } from './selection';

/** The plugin's own callout geometry: the leader meets the text box as when it is dragged. */
const CALLOUT: CalloutHelpers = {
  connectionPoint: (knee, box) => patching.computeCalloutConnectionPoint(knee, box),
  overallRect: (box, line, ending, width) =>
    patching.computeCalloutOverallRect(
      box,
      line,
      ending as Parameters<typeof patching.computeCalloutOverallRect>[2],
      width,
    ),
  rd: (rect, box) => patching.computeRDFromTextBox(rect, box),
};

type TextComment = PdfAnnotationObject &
  FitTarget & {
    contents?: string;
    fontSize?: number;
    fontFamily?: number;
    libraryFont?: string;
  };

/** The selected text boxes, callouts and typewriters. */
export function fitTargets(docId: string): TextComment[] {
  const st = annotationState(docId);
  if (!st) return [];
  return (
    st.selectedUids
      .map((uid) => st.byUid[uid]?.object)
      // A measurement summary table keeps its own layout (M14-10).
      .filter((o): o is TextComment => o?.type === PdfAnnotationSubtype.FREETEXT && !isSummary(o))
  );
}

/** Why Fit Box can't run on the selection (null: it can). */
export function fitBlocked(docId: string | null): MessageKey | null {
  const targets = docId ? fitTargets(docId) : [];
  if (!docId || targets.length === 0) return msg('annotate.fitNoText');
  if (targets.some((a) => !canEditMarkup(docId, a))) return msg('collab.othersMarkup');
  return fixedReason(targets);
}

async function measure(targets: readonly TextComment[]) {
  const { fits } = await renderEngine().rpc.call('fitText', {
    specs: targets.map((a) => ({
      id: a.id,
      contents: a.contents ?? '',
      fontSize: a.fontSize ?? 12,
      fontFamily: a.fontFamily ?? 0,
      libraryFont: a.libraryFont ?? '',
      innerWidth: innerWidthOf(a),
    })),
  }).promise;
  return fits;
}

/** Fits the selected text comments to their text: one undo step. */
export async function fitSelectedText(docId: string): Promise<void> {
  const targets = fitTargets(docId).filter((a) => (a.contents ?? '').trim() !== '');
  if (targets.length === 0) return;
  let fits: Awaited<ReturnType<typeof measure>>;
  try {
    fits = await measure(targets);
  } catch (err) {
    recordError('annotate.fitText', err);
    return;
  }
  // The boxes as they are now: a box changed while the text was measured is left alone.
  const st = annotationState(docId);
  const patches = targets.flatMap((a, i) => {
    const fit = fits[i];
    const now = st?.byUid[a.id]?.object;
    if (fit?.id !== a.id || now !== a) return [];
    const width = fit.width ?? innerWidthOf(a);
    const patch = fitPatch(a, { width, height: fit.height }, CALLOUT);
    return patch ? [{ pageIndex: a.pageIndex, id: a.id, patch }] : [];
  });
  if (patches.length === 0) return;
  annotationCapability()?.forDocument(docId).updateAnnotations(patches);
}
