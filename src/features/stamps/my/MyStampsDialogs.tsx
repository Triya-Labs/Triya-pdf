// My stamps' dialogs (M16-13, D-98, plan §13): the maker (its own chunk,
// loaded when first opened), the blanks asked before a stamp's first placing,
// and the confirmation before a stamp is deleted from My stamps.
import { Dismiss20Regular } from '@fluentui/react-icons/svg/dismiss';
import { lazy, Suspense, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { appStore } from '../../../app/store/appStore';
import { documentStore } from '../../../app/store/documentStore';
import { blanksOf, needsDocValues, type Values } from '../../../model/stamps/values';
import { Button, Dialog, TextField } from '../../../ui/components';
import { dialogHelp } from '../../help/openHelp';
import { stampStore } from '../stampStore';
import { rememberAnswers, stampByKey } from '../gallery/catalog';
import { deleteMyStamp, myStampById, myStampsStore, useMyStamps } from './myStampsStore';
import { placeMyStamp, TRIYA_STAMP_TOOL } from './triyaStamp';

const StampMaker = lazy(() => import('./StampMaker'));

export function MyStampsDialogs() {
  const maker = useMyStamps((s) => s.maker);
  const blanks = useMyStamps((s) => s.blanks);
  const deleting = useMyStamps((s) => s.deleting);
  return (
    <>
      {maker ? (
        <Suspense fallback={null}>
          <StampMaker open={maker} />
        </Suspense>
      ) : null}
      {blanks ? <BlanksDialog key={blanks.id} /> : null}
      {deleting ? <DeleteDialog id={deleting} /> : null}
    </>
  );
}

/** The blanks (and the document's number and revision) asked before a stamp's first placing. */
function BlanksDialog() {
  const { t } = useTranslation();
  const ids = useId();
  const ask = useMyStamps((s) => s.blanks);
  const stamp = stampByKey(ask?.id ?? null);
  const docId = ask?.then?.docId ?? documentStore.getState().activeId ?? '';
  const names = stamp ? blanksOf(stamp.design) : [];
  const docValues = stamp ? needsDocValues(stamp.design) : false;
  const info = stampStore.getState().docInfo[docId];
  const kept = myStampsStore.getState().answers;
  const [values, setValues] = useState<Values>(() =>
    kept?.id === stamp?.key ? (kept?.values ?? {}) : { ...(stamp?.blanks ?? {}) },
  );
  const [docNo, setDocNo] = useState(info?.docNo ?? '');
  const [rev, setRev] = useState(info?.rev ?? '');
  const [keep, setKeep] = useState(true);
  if (!ask || !stamp) return null;
  const close = (): void => {
    myStampsStore.setState({ blanks: null });
  };
  const go = (): void => {
    const answers: Values = {};
    for (const n of names) answers[n] = values[n] ?? '';
    rememberAnswers(stamp.key, answers);
    if (docValues && docId)
      stampStore.setState((s) => ({ docInfo: { ...s.docInfo, [docId]: { docNo, rev } } }));
    myStampsStore.setState({ blanks: null, answers: { id: stamp.key, values: answers, keep } });
    if (ask.then) void placeMyStamp(ask.then.docId, ask.then.page, ask.then.where);
    else appStore.getState().setTool(TRIYA_STAMP_TOOL);
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) close();
      }}
      title={t('stamps.blanks.title')}
      description={t('stamps.blanks.description', { name: stamp.name })}
      closeIcon={<Dismiss20Regular />}
      help={dialogHelp('stamps')}
      footer={
        <>
          <Button
            label={ask.then ? t('stamps.blanks.place') : t('stamps.blanks.continue')}
            variant="primary"
            type="submit"
            form={`${ids}-form`}
          />
          <Button label={t('stamps.blanks.cancel')} onClick={close} />
        </>
      }
    >
      <form
        id={`${ids}-form`}
        className="stamp-form"
        data-testid="stamp-blanks"
        onSubmit={(e) => {
          e.preventDefault();
          go();
        }}
      >
        {names.map((n) => (
          <TextField
            key={n}
            label={n}
            value={values[n] ?? ''}
            maxLength={80}
            onChange={(e) => {
              const v = e.currentTarget.value;
              setValues((s) => ({ ...s, [n]: v }));
            }}
          />
        ))}
        {docValues ? (
          <>
            <TextField
              label={t('stamps.docNo')}
              value={docNo}
              maxLength={80}
              onChange={(e) => {
                setDocNo(e.currentTarget.value);
              }}
            />
            <TextField
              label={t('stamps.rev')}
              value={rev}
              maxLength={80}
              onChange={(e) => {
                setRev(e.currentTarget.value);
              }}
            />
          </>
        ) : null}
        <label className="print-option">
          <input
            type="checkbox"
            checked={keep}
            onChange={(e) => {
              setKeep(e.currentTarget.checked);
            }}
          />
          {t('stamps.blanks.keep')}
        </label>
      </form>
    </Dialog>
  );
}

/** Delete a stamp from My stamps; stamps already placed stay as they are. */
function DeleteDialog({ id }: { id: string }) {
  const { t } = useTranslation();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const stamp = myStampById(id);
  const close = (): void => {
    myStampsStore.setState({ deleting: null });
  };
  if (!stamp) return null;
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) close();
      }}
      title={t('stamps.my.deleteTitle')}
      description={t('stamps.my.deleteBody', { name: stamp.name })}
      closeIcon={<Dismiss20Regular />}
      initialFocus={cancelRef}
      footer={
        <>
          <Button
            label={t('stamps.my.deleteConfirm')}
            variant="primary"
            onClick={() => {
              close();
              if (
                appStore.getState().tool === TRIYA_STAMP_TOOL &&
                myStampsStore.getState().current === id
              )
                appStore.getState().setTool('select');
              void deleteMyStamp(id);
            }}
          />
          <Button ref={cancelRef} label={t('stamps.my.cancel')} onClick={close} />
        </>
      }
    />
  );
}
