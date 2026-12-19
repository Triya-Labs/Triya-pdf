// Print › Summarize comments (M16-12, D-97, ADR-039 Amendment 3): what the
// main thread hands over. The comments that print on the chosen pages, with
// the Comments pane's numbers (Show Numbers on Page), their words localized
// here (rule 11): each one's number beside it on its sheet, and the entries of
// the list that follows the document. Shaping, wrapping and cutting the list
// into sheets is the Work worker's (rule 1).
//
// The list is a table for a glance (owner, 2026-12-19): only comments with
// text in them, whatever their kind; a shape with no words is left out, and
// there are no pictures. Measurements have their own export and summary
// table (D-76). A comment that does not print (Printable off, hidden, or on a
// markup layer the job leaves out) is not numbered and not listed, so paper
// and list agree.
import type { PdfAnnotationObject } from '@embedpdf/models';
import { format, t } from '../../i18n';
import type { ListEntry, PageMark } from '../../model/print/commentList';
import { commentsFor, objectsOf, type ByUid } from '../annotate/comments/commentsStore';
import { onLayers } from '../annotate/comments/commentsModel';
import { STATUS_KEYS } from '../annotate/comments/statusLabels';
import { buildThread, childrenOf } from '../annotate/comments/thread';
import { annotationState } from '../annotate/selection';
import { markupLayerInfo } from '../layers/markupLayerStore';
import { sheetNamesOf, sheetNumber } from '../sheets/sheetStore';

export interface CommentSummary {
  /** Changes when the comments, the pages or the words change: the list is laid out again. */
  key: string;
  entries: ListEntry[];
  /** Per page (0-based): the numbers beside its comments. */
  marks: Map<number, PageMark[]>;
}

const EMPTY: CommentSummary = { key: 'none', entries: [], marks: new Map() };

// The annotation map is replaced on every change: its identity is the comments' version.
const versions = new WeakMap<ByUid, number>();
let versionSeq = 0;
const versionOf = (byUid: ByUid): number => {
  let v = versions.get(byUid);
  if (v === undefined) versions.set(byUid, (v = ++versionSeq));
  return v;
};

let last: CommentSummary | null = null;

const prints = (a: PdfAnnotationObject): boolean =>
  !!a.flags?.includes('print') && !a.flags.includes('hidden');

/**
 * The comments that print on `pages` (0-based, in any order). `asShown`: the
 * markup layers as the view shows them (off: the file's own, every layer).
 */
export function commentSummary(
  docId: string,
  pages: readonly number[],
  asShown: boolean,
): CommentSummary {
  const byUid = annotationState(docId)?.byUid;
  if (!byUid || pages.length === 0) return EMPTY;
  const names = sheetNamesOf(docId);
  const layers = asShown ? markupLayerInfo(docId) : null;
  const hiddenLayers = layers
    ? commentsFor(byUid)
        .filter((c) => layers.hidden(c.id))
        .map((c) => c.number)
        .join(',')
    : '';
  const key = [
    docId,
    versionOf(byUid),
    [...pages].sort((a, b) => a - b).join(','),
    hiddenLayers,
    names ? names.map((n) => n.number).join('\u0001') : '',
    format.number(1234.5, 1),
  ].join('|');
  if (last?.key === key) return last;

  const on = new Set(pages);
  const all = objectsOf(byUid);
  const kids = childrenOf(all);
  const noAuthor = t('annotate.noAuthor');
  const entries: ListEntry[] = [];
  const marks = new Map<number, PageMark[]>();
  for (const c of onLayers(commentsFor(byUid), layers)) {
    if (c.measure || !on.has(c.page) || !prints(c.annot) || c.hidden) continue;
    const replies = buildThread(all, c.id, kids)
      .replies.filter(({ annot }) => (annot.contents ?? '').trim() !== '')
      .map(({ annot, depth }) => {
        const who = (annot.author ?? '') === '' ? noAuthor : (annot.author ?? '');
        const when = annot.created ?? annot.modified;
        return {
          depth,
          meta: when ? t('print.summary.reply', { name: who, date: format.date(when) }) : who,
          text: annot.contents ?? '',
        };
      });
    // A table for a glance: only comments with words in them (their own, or a reply's).
    if (c.contents.trim() === '' && replies.length === 0) continue;
    const number = format.number(c.number, 0);
    const sheet = sheetNumber(names?.[c.page]);
    entries.push({
      number,
      page: c.page,
      where: sheet ?? format.number(c.page + 1, 0),
      author: c.author || noAuthor,
      status: c.status ? t(STATUS_KEYS[c.status]) : '',
      text: c.contents,
      replies,
    });
    const list = marks.get(c.page) ?? [];
    marks.set(c.page, list);
    list.push({ x: c.annot.rect.origin.x, y: c.annot.rect.origin.y, text: number });
  }
  last = { key, entries, marks };
  return last;
}
