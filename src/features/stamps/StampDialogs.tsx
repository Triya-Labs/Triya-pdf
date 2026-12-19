import { Dismiss20Regular } from '@fluentui/react-icons/svg/dismiss';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { appStore } from '../../app/store/appStore';
import { msg, type MessageKey } from '../../i18n';
import { Button, Dialog } from '../../ui/components';
import { readStampImage, type ImageProblem } from './imageStamp';
import { stampStore, useStamps } from './stampStore';
import { dialogHelp } from '../help/openHelp';

const IMAGE_PROBLEMS: Record<ImageProblem, MessageKey> = {
  tooLarge: msg('stamps.error.tooLarge'),
  unsupported: msg('stamps.error.unsupported'),
  pdfLocked: msg('stamps.error.pdfLocked'),
  pdfNoCopy: msg('stamps.error.pdfNoCopy'),
  pdfBroken: msg('stamps.error.pdfBroken'),
};

/** Comment → Image Stamp (M3-14): a PNG, JPG or PDF page to place. */
export function ImageStampDialog() {
  const { t } = useTranslation();
  const open = useStamps((s) => s.imageOpen);
  const [problem, setProblem] = useState<ImageProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const ids = useId();
  if (!open) return null;
  const close = (): void => {
    setProblem(null);
    stampStore.setState({ imageOpen: false });
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) close();
      }}
      title={t('stamps.imageTitle')}
      description={t('stamps.imageDescription')}
      closeIcon={<Dismiss20Regular />}
      help={dialogHelp('stamps')}
      footer={<Button label={t('annotate.caret.cancel')} onClick={close} />}
    >
      <div className="ui-field">
        <label className="ui-field-label" htmlFor={`${ids}-file`}>
          {t('stamps.chooseImage')}
        </label>
        <input
          id={`${ids}-file`}
          type="file"
          accept="image/png,image/jpeg,application/pdf,.png,.jpg,.jpeg,.pdf"
          disabled={busy}
          aria-describedby={problem ? `${ids}-problem` : undefined}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (!file) return;
            setBusy(true);
            void readStampImage(file)
              .then((r) => {
                if (r.image) {
                  stampStore.setState({ image: r.image, imageOpen: false });
                  setProblem(null);
                  appStore.getState().setTool('imageStamp');
                } else setProblem(r.problem);
              })
              .finally(() => {
                setBusy(false);
              });
          }}
        />
        {problem ? (
          <p id={`${ids}-problem`} className="ui-field-error" role="alert">
            {t(IMAGE_PROBLEMS[problem])}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
