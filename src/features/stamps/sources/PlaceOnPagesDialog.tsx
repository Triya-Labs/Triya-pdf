// Place on Pages (M16-15, D-98, plan §15, Q21): which pages (all or a range,
// then odd or even ones), where (the spot the selected stamp has, or a
// corner, an edge or the centre with margins) and how large. The page is
// taken as the reader sees it (rotation and crop box); the stamps are placed
// as one undo step by the Work worker, with progress and Cancel
// (placeOnPages.ts). A stamp with blanks is asked for them here.
import { Dismiss20Regular } from '@fluentui/react-icons/svg/dismiss';
import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { documentStore } from '../../../app/store/documentStore';
import { format, msg, type MessageKey } from '../../../i18n';
import {
  ANCHORS,
  pagesToStamp,
  SCALE_MAX,
  SCALE_MIN,
  type Anchor,
  type PageSubset,
  type Position,
} from '../../../model/stamps/pagesPlace';
import { blanksOf, needsDocValues, type Values } from '../../../model/stamps/values';
import { Button, Dialog, TextField } from '../../../ui/components';
import { dialogHelp } from '../../help/openHelp';
import { transferBlocked } from '../../pages/pageOps';
import { parseRange } from '../../print/options';
import { rememberAnswers, stampByKey } from '../gallery/catalog';
import { closePalette } from '../gallery/galleryStore';
import { myStampsStore } from '../my/myStampsStore';
import { stampStore } from '../stampStore';
import { pagesStampOf, placeOnPages } from './placeOnPages';
import { sourceStore, type PagesOpen } from './sourceStore';

const ANCHOR_NAMES: Record<Anchor, MessageKey> = {
  'top-left': msg('stamps.pages.anchor.topLeft'),
  top: msg('stamps.pages.anchor.top'),
  'top-right': msg('stamps.pages.anchor.topRight'),
  left: msg('stamps.pages.anchor.left'),
  centre: msg('stamps.pages.anchor.centre'),
  right: msg('stamps.pages.anchor.right'),
  'bottom-left': msg('stamps.pages.anchor.bottomLeft'),
  bottom: msg('stamps.pages.anchor.bottom'),
  'bottom-right': msg('stamps.pages.anchor.bottomRight'),
};

const RANGE_ERRORS = {
  empty: msg('pages.error.empty'),
  syntax: msg('pages.error.syntax'),
  outOfRange: msg('pages.error.outOfRange'),
} as const;

const SUBSETS = ['all', 'odd', 'even'] as const;
const SUBSET_NAMES: Record<PageSubset, MessageKey> = {
  all: msg('stamps.pages.subsetAll'),
  odd: msg('stamps.pages.subsetOdd'),
  even: msg('stamps.pages.subsetEven'),
};
const SCOPE = 'scope';
const WHERE = 'where';
const ANY = 'any';

const MM = 72 / 25.4;
/** Margins offered and allowed, millimetres. */
const MARGIN_DEFAULT = '10';
const MARGIN_MAX = 500;

const close = (): void => {
  sourceStore.setState({ pages: null });
};

export function PlaceOnPagesDialog({ open }: { open: PagesOpen }) {
  const { t } = useTranslation();
  const ids = useId();
  const docId = 'docId' in open ? open.docId : (documentStore.getState().activeId ?? '');
  const doc = documentStore.getState().docs[docId];
  const pageCount = doc?.meta.pageCount ?? 0;
  // The stamp as it was when the dialog opened.
  const stamp = useMemo(() => (docId ? pagesStampOf(docId, open) : null), [docId, open]);
  const key = 'key' in open ? open.key : null;
  const names = stamp?.template && !stamp.values ? blanksOf(stamp.template) : [];
  const docValues = Boolean(stamp?.template && !stamp.values && needsDocValues(stamp.template));
  const info = stampStore.getState().docInfo[docId];

  const [custom, setCustom] = useState(false);
  const [range, setRange] = useState('');
  const [subset, setSubset] = useState<PageSubset>('all');
  const [same, setSame] = useState(Boolean(stamp?.placed));
  const [anchor, setAnchor] = useState<Anchor>('top-right');
  const [marginX, setMarginX] = useState(MARGIN_DEFAULT);
  const [marginY, setMarginY] = useState(MARGIN_DEFAULT);
  const [scale, setScale] = useState('100');
  const [values, setValues] = useState<Values>(() => {
    const kept = myStampsStore.getState().answers;
    return kept?.id === key ? kept.values : { ...(stampByKey(key)?.blanks ?? {}) };
  });
  const [docNo, setDocNo] = useState(info?.docNo ?? '');
  const [rev, setRev] = useState(info?.rev ?? '');

  if (!stamp || !doc) {
    return (
      <Dialog
        open
        onOpenChange={(o) => {
          if (!o) close();
        }}
        title={t('stamps.pages.title')}
        description={t('stamps.pages.noDocument')}
        closeIcon={<Dismiss20Regular />}
        footer={<Button label={t('stamps.palette.close')} onClick={close} />}
      />
    );
  }

  const parsed = custom ? parseRange(range, pageCount) : null;
  const rangeError = parsed && !parsed.ok ? RANGE_ERRORS[parsed.error] : null;
  const own = stamp.placed?.page;
  const pages = pagesToStamp(pageCount, parsed ? (parsed.ok ? parsed.pages : []) : null, subset)
    // The selected stamp's own page already has it.
    .filter((p) => p !== own);
  const mx = Number(marginX);
  const my = Number(marginY);
  const pct = Number(scale);
  const marginBad = (v: string, n: number): boolean =>
    v.trim() === '' || !Number.isFinite(n) || n < 0 || n > MARGIN_MAX;
  const scaleBad =
    scale.trim() === '' || !Number.isFinite(pct) || pct < SCALE_MIN * 100 || pct > SCALE_MAX * 100;
  const placeBad = !same && (marginBad(marginX, mx) || marginBad(marginY, my) || scaleBad);
  const blocked = transferBlocked(docId);
  const canGo = !blocked && !rangeError && !placeBad && pages.length > 0;

  const go = (): void => {
    if (!canGo) return;
    const position: Position =
      same && stamp.placed
        ? { spot: stamp.placed.spot }
        : { anchor, marginX: mx * MM, marginY: my * MM, scale: pct / 100 };
    const answers: Values = {};
    for (const n of names) answers[n] = values[n] ?? '';
    if (key && names.length) rememberAnswers(key, answers);
    if (docValues)
      stampStore.setState((s) => ({ docInfo: { ...s.docInfo, [docId]: { docNo, rev } } }));
    close();
    closePalette();
    // The stamp is worked out again, so a document number just typed is in it.
    void placeOnPages(docId, pagesStampOf(docId, open) ?? stamp, pages, position, answers);
  };

  const radio = (
    group: string,
    checked: boolean,
    label: string,
    onChange: () => void,
    disabled = false,
  ) => (
    <label className="scale-radio">
      <input
        type="radio"
        name={`${ids}-${group}`}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
      />
      {label}
    </label>
  );

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) close();
      }}
      title={t('stamps.pages.title')}
      description={t('stamps.pages.description', { name: stamp.name })}
      closeIcon={<Dismiss20Regular />}
      help={dialogHelp('stamps')}
      className="stamp-pages-dialog"
      footer={
        <>
          <p className="styles-window-message" role="status" data-testid="stamp-pages-count">
            {blocked
              ? t(blocked)
              : t('stamps.pages.count', {
                  count: pages.length,
                  number: format.number(pages.length, 0),
                })}
          </p>
          <Button
            label={t('stamps.pages.place')}
            variant="primary"
            type="submit"
            form={`${ids}-form`}
            disabled={!canGo}
          />
          <Button label={t('stamps.my.cancel')} onClick={close} />
        </>
      }
    >
      <form
        id={`${ids}-form`}
        className="stamp-form stamp-pages-form"
        data-testid="stamp-pages"
        onSubmit={(e) => {
          e.preventDefault();
          go();
        }}
      >
        <fieldset className="scale-where">
          <legend className="ui-field-label">{t('stamps.pages.pages')}</legend>
          {radio(
            SCOPE,
            !custom,
            t('stamps.pages.all', { count: pageCount, number: format.number(pageCount, 0) }),
            () => {
              setCustom(false);
            },
          )}
          {radio(SCOPE, custom, t('pages.scope.custom'), () => {
            setCustom(true);
          })}
          {custom ? (
            <TextField
              label={t('pages.scope.customLabel')}
              placeholder={t('pages.scope.customHint')}
              value={range}
              error={rangeError ? t(rangeError) : undefined}
              onChange={(e) => {
                setRange(e.currentTarget.value);
              }}
            />
          ) : null}
          <div className="ui-field">
            <label className="ui-field-label" htmlFor={`${ids}-subset`}>
              {t('stamps.pages.subset')}
            </label>
            <select
              id={`${ids}-subset`}
              className="ui-field-input"
              value={subset}
              onChange={(e) => {
                setSubset(e.currentTarget.value as PageSubset);
              }}
            >
              {SUBSETS.map((v) => (
                <option key={v} value={v}>
                  {t(SUBSET_NAMES[v])}
                </option>
              ))}
            </select>
          </div>
          {own !== undefined ? (
            <p className="stamp-pages-note">
              {t('stamps.pages.ownPage', { page: format.number(own + 1, 0) })}
            </p>
          ) : null}
        </fieldset>

        <fieldset className="scale-where">
          <legend className="ui-field-label">{t('stamps.pages.where')}</legend>
          {stamp.placed
            ? radio(WHERE, same, t('stamps.pages.sameSpot'), () => {
                setSame(true);
              })
            : null}
          {stamp.placed
            ? radio(WHERE, !same, t('stamps.pages.atAnchor'), () => {
                setSame(false);
              })
            : null}
          {!same ? (
            <>
              <div
                className="stamp-anchor-grid"
                role="radiogroup"
                aria-label={t('stamps.pages.anchorLabel')}
              >
                {ANCHORS.map((a) => (
                  <label key={a} className="stamp-anchor" data-checked={a === anchor}>
                    <input
                      type="radio"
                      name={`${ids}-anchor`}
                      className="ui-visually-hidden"
                      aria-label={t(ANCHOR_NAMES[a])}
                      checked={a === anchor}
                      onChange={() => {
                        setAnchor(a);
                      }}
                    />
                    <span className="stamp-anchor-mark" aria-hidden="true" />
                  </label>
                ))}
              </div>
              <p className="stamp-pages-note" aria-hidden="true">
                {t(ANCHOR_NAMES[anchor])}
              </p>
              <div className="stamp-pages-row">
                <TextField
                  label={t('stamps.pages.marginX')}
                  type="number"
                  min={0}
                  max={MARGIN_MAX}
                  step={ANY}
                  value={marginX}
                  error={marginBad(marginX, mx) ? t('stamps.pages.marginError') : undefined}
                  onChange={(e) => {
                    setMarginX(e.currentTarget.value);
                  }}
                />
                <TextField
                  label={t('stamps.pages.marginY')}
                  type="number"
                  min={0}
                  max={MARGIN_MAX}
                  step={ANY}
                  value={marginY}
                  error={marginBad(marginY, my) ? t('stamps.pages.marginError') : undefined}
                  onChange={(e) => {
                    setMarginY(e.currentTarget.value);
                  }}
                />
                <TextField
                  label={t('stamps.pages.size')}
                  type="number"
                  min={SCALE_MIN * 100}
                  max={SCALE_MAX * 100}
                  step={ANY}
                  value={scale}
                  error={scaleBad ? t('stamps.pages.sizeError') : undefined}
                  onChange={(e) => {
                    setScale(e.currentTarget.value);
                  }}
                />
              </div>
            </>
          ) : null}
        </fieldset>

        {names.length > 0 || docValues ? (
          <fieldset className="scale-where">
            <legend className="ui-field-label">{t('stamps.pages.values')}</legend>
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
          </fieldset>
        ) : null}
      </form>
    </Dialog>
  );
}
