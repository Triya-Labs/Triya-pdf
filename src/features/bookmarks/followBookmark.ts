// Following a bookmark (M2-10): its page, or a short notice when it has none, so a
// bookmark whose page was deleted is never a silent dead click (pre-release audit bug 10).
import type { PdfLinkTarget } from '@embedpdf/models';
import { documentStore } from '../../app/store/documentStore';
import { t } from '../../i18n';
import { itemAt, keyPath } from '../../model/outline';
import { showStatusToast } from '../snapshot/snapshot';
import { followTarget } from '../view/links';
import { currentOutline } from './bookmarks';

export function followBookmark(target: PdfLinkTarget | undefined): void {
  if (followTarget(target) !== 'missing') return;
  const docId = documentStore.getState().activeId;
  if (docId) showStatusToast(docId, t('bookmarks.noDestination'), false);
}

/**
 * Follows the bookmark at path `key` of the outline as of the current pages: right after a page
 * operation it waits for the outline to be read again, so a bookmark whose page was just deleted
 * says so instead of leading to the page that took its place.
 */
export function followBookmarkAt(docId: string, key: string): void {
  void currentOutline(docId).then((items) => {
    if (!items || documentStore.getState().activeId !== docId) return;
    followBookmark(itemAt(items, keyPath(key))?.target);
  });
}
