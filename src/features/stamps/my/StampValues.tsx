// A selected Triya stamp's values in the Properties pane (M16-13, D-98, plan
// Q23): each live value and blank its design has, as filled in when it was
// placed. A change draws the stamp again with the reader's top-left corner
// and its scale kept, as one undo step (triyaStamp.ts `setStampValues`).
// Stamps from other applications and earlier versions have no values here.
import { useTranslation } from 'react-i18next';
import { metaCan } from '../../../app/store/capabilities';
import { useDocuments } from '../../../app/store/documentStore';
import { isLiveToken, tokensOf } from '../../../model/stamps/values';
import { TextProp } from '../../annotate/properties/fields';
import { GridSection } from '../../annotate/properties/GridSection';
import { useSelectedAnnotations } from '../../annotate/selection';
import { stampOf } from '../../measure/pageData';
import { TOKEN_LABELS } from './tokens';
import { setStampValues } from './triyaStamp';

export function StampValues({ docId }: { docId: string }) {
  const { t } = useTranslation();
  const sel = useSelectedAnnotations(docId);
  const canEdit = useDocuments((s) => metaCan(s.docs[docId]?.meta, 'annotate'));
  const one = sel.length === 1 ? sel[0] : undefined;
  const st = one ? stampOf(docId, one) : null;
  if (!one || !st) return null;
  const tokens = tokensOf(st.template);
  const locked = !canEdit || (one.flags?.includes('locked') ?? false);
  return (
    <GridSection id="stampValues" title={t('stamps.values.heading')}>
      <div data-testid="stamp-values">
        {tokens.length === 0 ? (
          <p className="prop-empty">{t('stamps.values.none')}</p>
        ) : (
          tokens.map((k) => (
            <TextProp
              key={k}
              label={isLiveToken(k) ? t(TOKEN_LABELS[k]) : k}
              value={st.values[k] ?? ''}
              disabled={locked}
              onCommit={(v) => {
                void setStampValues(docId, one.id, { ...st.values, [k]: v });
              }}
            />
          ))
        )}
        {tokens.length ? <p className="prop-empty-hint">{t('stamps.values.hint')}</p> : null}
      </div>
    </GridSection>
  );
}
