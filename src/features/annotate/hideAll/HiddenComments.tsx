// What Hide all comments shows (M16-06, D-95, ADR-039): "Comments hidden" with
// Show in the status bar, the same note over the Comments pane's dimmed list,
// and the short note after work showed them again.
import { Dismiss20Regular } from '@fluentui/react-icons/svg/dismiss';
import { EyeOff16Regular } from '@fluentui/react-icons/svg/eye-off';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useDocuments } from '../../../app/store/documentStore';
import { Button, IconButton } from '../../../ui/components';
import { focusDocumentView } from '../../view/focus';
import { closeShownNote, setCommentsHidden, useCommentsHidden, useShownNote } from './hideAll';

/** The status bar while the active document's comments are hidden: "Comments hidden", Show. */
export function HiddenCommentsStatus() {
  const { t } = useTranslation();
  const id = useId();
  const docId = useDocuments((s) => s.activeId);
  const hidden = useCommentsHidden(docId);
  if (!docId || !hidden) return null;
  return (
    <span className="hidden-comments-status" data-testid="comments-hidden-status">
      <EyeOff16Regular aria-hidden="true" className="hidden-comments-icon" />
      <span id={id} role="status">
        {t('hideAll.status')}
      </span>
      <Button
        size="small"
        variant="subtle"
        label={t('hideAll.show')}
        title={t('hideAll.showHint')}
        aria-describedby={id}
        onClick={() => {
          setCommentsHidden(docId, false);
        }}
      />
    </span>
  );
}

/** Over the Comments pane's list while it is dimmed: "Hidden on the pages", Show. */
export function PaneHiddenNote({ docId }: { docId: string }) {
  const { t } = useTranslation();
  const id = useId();
  if (!useCommentsHidden(docId)) return null;
  return (
    <div className="comments-offpage comments-hidden-note" data-testid="comments-hidden-note">
      <EyeOff16Regular aria-hidden="true" className="comments-offpage-icon" />
      <span id={id} className="comments-offpage-text">
        {t('hideAll.paneNote')}
      </span>
      <Button
        label={t('hideAll.show')}
        size="small"
        variant="subtle"
        title={t('hideAll.showHint')}
        aria-describedby={id}
        onClick={() => {
          setCommentsHidden(docId, false);
        }}
      />
    </div>
  );
}

/**
 * Over the top of the document (floating: the page does not move) after a
 * comment or measure tool, a paste, an import or Go to showed hidden comments
 * again (Q5): a short note that goes by itself.
 */
export function ShownAgainNote({ documentId }: { documentId: string }) {
  const { t } = useTranslation();
  const shown = useShownNote(documentId);
  if (!shown) return null;
  return (
    <section className="permission-banner scale-prompt" aria-label={t('hideAll.noteName')}>
      <p className="permission-banner-text" data-testid="comments-shown-note" role="status">
        {t('hideAll.shownAgain')}
      </p>
      <IconButton
        label={t('frame.closeMessage')}
        icon={<Dismiss20Regular />}
        size="small"
        onClick={() => {
          closeShownNote();
          requestAnimationFrame(() => {
            focusDocumentView(documentId);
          });
        }}
      />
    </section>
  );
}
