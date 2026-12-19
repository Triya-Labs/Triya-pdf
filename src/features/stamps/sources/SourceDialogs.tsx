// The dialogs of stamp sources, collections and Place on Pages (M16-15, D-98,
// plan §15): one chunk, loaded when the first of them opens.
//
//  - Naming a picture stamp: From File chooses the file here (and the page of
//    a PDF with several); From Clipboard and From Page Area arrive with their
//    picture. Save to My Stamps keeps it; Save and Place also turns the Stamp
//    tool on with it.
//  - Export: the selected stamp or the whole set as `name.triya-stamps.json`.
//  - Delete Set: an imported set and its stamps, after a confirmation.
//  - Place on Pages: the pages, the place and the size (PlaceOnPagesDialog).
import { Dismiss20Regular } from '@fluentui/react-icons/svg/dismiss';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { format, msg, type MessageKey } from '../../../i18n';
import { MAX_STAMP_NAME } from '../../../model/stamps/myStamps';
import { Button, Dialog, Spinner, TextField } from '../../../ui/components';
import { dialogHelp } from '../../help/openHelp';
import { importedSetId } from '../gallery/catalog';
import { galleryStore } from '../gallery/galleryStore';
import { pictureUrl } from '../gallery/pictureUrl';
import { MY_SET } from '../gallery/catalog';
import { deleteStampSet } from '../my/myStampsStore';
import { PlaceOnPagesDialog } from './PlaceOnPagesDialog';
import {
  chooseSourcePage,
  closeNaming,
  exportCollection,
  readSourceFile,
  saveNamed,
} from './sources';
import { noteSource, sourceStore, useSources, type Naming, type SourceKind } from './sourceStore';

const TITLES: Record<SourceKind, MessageKey> = {
  file: msg('stamps.source.titleFile'),
  clipboard: msg('stamps.source.titleClipboard'),
  area: msg('stamps.source.titleArea'),
};

export default function SourceDialogs() {
  const naming = useSources((s) => s.naming);
  const exporting = useSources((s) => s.exporting);
  const deletingSet = useSources((s) => s.deletingSet);
  const pages = useSources((s) => s.pages);
  return (
    <>
      {naming ? <NamingDialog naming={naming} /> : null}
      {exporting ? <ExportDialog /> : null}
      {deletingSet ? <DeleteSetDialog set={deletingSet} /> : null}
      {pages ? <PlaceOnPagesDialog open={pages} /> : null}
    </>
  );
}

/** A picture stamp gets its name (and, From File, its file) before it is kept. */
function NamingDialog({ naming }: { naming: Naming }) {
  const { t } = useTranslation();
  const ids = useId();
  const busy = useSources((s) => s.busy);
  const problem = useSources((s) => s.problem);
  // The name typed wins over the one a newly chosen file offers.
  const [typed, setTyped] = useState<string | null>(null);
  const [page, setPage] = useState('1');
  const name = typed ?? naming.name;
  const picture = naming.picture;
  const url = picture ? pictureUrl(picture) : null;
  const ready = Boolean(picture) && !busy;
  const save = (place: boolean): void => {
    void saveNamed(name, place);
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) closeNaming();
      }}
      title={t(TITLES[naming.from])}
      description={t('stamps.source.description')}
      closeIcon={<Dismiss20Regular />}
      help={dialogHelp('stamps')}
      className="stamp-source-dialog"
      footer={
        <>
          <Button
            label={t('stamps.source.saveAndPlace')}
            variant="primary"
            type="submit"
            form={`${ids}-form`}
            disabled={!ready}
          />
          <Button
            label={t('stamps.source.save')}
            disabled={!ready}
            onClick={() => {
              save(false);
            }}
          />
          <Button label={t('stamps.my.cancel')} onClick={closeNaming} />
        </>
      }
    >
      <form
        id={`${ids}-form`}
        className="stamp-form"
        data-testid="stamp-source"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) save(true);
        }}
      >
        {naming.from === 'file' ? (
          <div className="ui-field">
            <label className="ui-field-label" htmlFor={`${ids}-file`}>
              {t('stamps.chooseImage')}
            </label>
            <input
              id={`${ids}-file`}
              type="file"
              accept="image/png,image/jpeg,application/pdf,.png,.jpg,.jpeg,.pdf"
              disabled={busy}
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = '';
                if (!file) return;
                setPage('1');
                void readSourceFile(file);
              }}
            />
          </div>
        ) : null}
        <div className="stamp-source-preview" aria-hidden="true">
          {busy ? (
            <Spinner label={t('stamps.source.reading')} />
          ) : url ? (
            <img src={url} alt="" draggable={false} />
          ) : (
            <span>{t('stamps.source.noPicture')}</span>
          )}
        </div>
        {problem ? (
          <p className="ui-field-error" role="alert" data-testid="stamp-source-problem">
            {t(problem)}
          </p>
        ) : null}
        {naming.pdf ? (
          <TextField
            label={t('stamps.source.page', { count: naming.pdf.pages })}
            type="number"
            min={1}
            max={naming.pdf.pages}
            value={page}
            disabled={busy}
            onChange={(e) => {
              setPage(e.currentTarget.value);
            }}
            onBlur={() => {
              const n = Number(page);
              if (Number.isFinite(n) && n >= 1) void chooseSourcePage(n);
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              // Enter here shows the page; it doesn't save.
              e.preventDefault();
              const n = Number(page);
              if (Number.isFinite(n) && n >= 1) void chooseSourcePage(n);
            }}
          />
        ) : null}
        <TextField
          label={t('stamps.source.name')}
          value={name}
          maxLength={MAX_STAMP_NAME}
          disabled={!picture}
          onChange={(e) => {
            setTyped(e.currentTarget.value);
          }}
        />
      </form>
    </Dialog>
  );
}

/** Export: the selected stamp, or the whole set, as a collection file. */
function ExportDialog() {
  const { t } = useTranslation();
  const ids = useId();
  const exporting = useSources((s) => s.exporting);
  const [name, setName] = useState(exporting?.set.name ?? '');
  const [whole, setWhole] = useState(!exporting?.stamp);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!exporting) return null;
  const { stamp, set } = exporting;
  const close = (): void => {
    sourceStore.setState({ exporting: null });
  };
  const stamps = whole || !stamp ? set.stamps : [stamp];
  const clean = name.trim();
  const go = async (): Promise<void> => {
    if (!clean || stamps.length === 0) return;
    setBusy(true);
    setFailed(false);
    const ok = await exportCollection(clean, stamps);
    setBusy(false);
    if (!ok) {
      setFailed(true);
      return;
    }
    close();
    noteSource(t('stamps.collection.exported', { count: stamps.length, name: clean }));
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) close();
      }}
      title={t('stamps.collection.exportTitle')}
      description={t('stamps.collection.exportDescription')}
      closeIcon={<Dismiss20Regular />}
      help={dialogHelp('stamps')}
      footer={
        <>
          <Button
            label={t('stamps.collection.export')}
            variant="primary"
            type="submit"
            form={`${ids}-form`}
            disabled={busy || !clean || stamps.length === 0}
          />
          <Button label={t('stamps.my.cancel')} onClick={close} />
        </>
      }
    >
      <form
        id={`${ids}-form`}
        className="stamp-form"
        data-testid="stamp-export"
        onSubmit={(e) => {
          e.preventDefault();
          void go();
        }}
      >
        <fieldset className="scale-where">
          <legend className="ui-field-label">{t('stamps.collection.what')}</legend>
          <label className="scale-radio">
            <input
              type="radio"
              name={`${ids}-what`}
              checked={!whole}
              disabled={!stamp}
              onChange={() => {
                setWhole(false);
              }}
            />
            {stamp
              ? t('stamps.collection.one', { name: stamp.name })
              : t('stamps.collection.oneNone')}
          </label>
          <label className="scale-radio">
            <input
              type="radio"
              name={`${ids}-what`}
              checked={whole}
              onChange={() => {
                setWhole(true);
              }}
            />
            {t('stamps.collection.whole', {
              set: set.name,
              count: set.stamps.length,
              number: format.number(set.stamps.length, 0),
            })}
          </label>
        </fieldset>
        <TextField
          label={t('stamps.collection.name')}
          value={name}
          maxLength={MAX_STAMP_NAME}
          error={
            failed
              ? t('stamps.collection.exportFailed')
              : clean
                ? undefined
                : t('stamps.collection.nameNeeded')
          }
          onChange={(e) => {
            setName(e.currentTarget.value);
          }}
        />
      </form>
    </Dialog>
  );
}

/** Delete an imported set; stamps already placed stay as they are. */
function DeleteSetDialog({ set }: { set: string }) {
  const { t } = useTranslation();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const close = (): void => {
    sourceStore.setState({ deletingSet: null });
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) close();
      }}
      title={t('stamps.collection.deleteTitle')}
      description={t('stamps.collection.deleteBody', { set })}
      closeIcon={<Dismiss20Regular />}
      initialFocus={cancelRef}
      footer={
        <>
          <Button
            label={t('stamps.my.deleteConfirm')}
            variant="primary"
            onClick={() => {
              close();
              if (galleryStore.getState().paletteSet === importedSetId(set))
                galleryStore.setState({ paletteSet: MY_SET });
              void deleteStampSet(set).then(() => {
                noteSource(t('stamps.collection.deleted', { set }));
              });
            }}
          />
          <Button ref={cancelRef} label={t('stamps.my.cancel')} onClick={close} />
        </>
      }
    />
  );
}
