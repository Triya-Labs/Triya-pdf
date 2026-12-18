// The Print dialog's sheet preview (D-97, M16-08; ADR-039 Amendment 3
// decision 6): the sheet as it will print, built for that one sheet and drawn
// by PDFium in the Work worker (rule 1), a short pause after each change and
// cancelled by the next (rule 2). First, previous, next and last, a sheet box,
// "Sheet 3 of 18", the paper and the scale.
import { ArrowNext20Regular } from '@fluentui/react-icons/svg/arrow-next';
import { ArrowPrevious20Regular } from '@fluentui/react-icons/svg/arrow-previous';
import { ChevronLeft20Regular } from '@fluentui/react-icons/svg/chevron-left';
import { ChevronRight20Regular } from '@fluentui/react-icons/svg/chevron-right';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { format } from '../../i18n';
import type { Sheet } from '../../model/print/layout';
import { IconButton, ProgressBar } from '../../ui/components';
import { workClient } from '../view/host';

/** The preview's box in CSS pixels. */
const PREVIEW_BOX = { width: 280, height: 340 };
/** Room around the sheet inside the box, in CSS pixels. */
const PREVIEW_PAD = 12;
/** The pause after a change before the sheet is drawn again. */
const SETTLE_MS = 180;

export function SheetPreview({
  printId,
  sheet,
  index,
  total,
  gray,
  paper,
  preparing,
  failed,
  disabled,
  onSheet,
}: {
  /** The kept print copy (null: being prepared). */
  printId: string | null;
  sheet: Sheet | undefined;
  index: number;
  total: number;
  gray: boolean;
  /** The sheet's paper as people read it ("A4", "420 × 297 mm"). */
  paper: string;
  preparing: { done: number; total: number } | null;
  failed: boolean;
  disabled: boolean;
  onSheet: (index: number) => void;
}) {
  const { t } = useTranslation();
  const ids = useId();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState<string | null>(null);
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  const [text, setText] = useState(String(index + 1));
  const [shownIndex, setShownIndex] = useState(index);
  if (shownIndex !== index) {
    setShownIndex(index);
    setText(String(index + 1));
  }
  const key = sheet && printId ? JSON.stringify([printId, sheet, gray]) : null;

  useEffect(() => {
    if (!key) return;
    // Everything the drawing depends on is in the key, so a new render with the same sheet waits on.
    const [id, sh, g] = JSON.parse(key) as [string, Sheet, boolean];
    const ac = new AbortController();
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    const timer = setTimeout(() => {
      workClient()
        .run(
          'printPreview',
          {
            printId: id,
            sheet: sh,
            gray: g,
            label: null,
            width: Math.round((PREVIEW_BOX.width - 2 * PREVIEW_PAD) * dpr),
            height: Math.round((PREVIEW_BOX.height - 2 * PREVIEW_PAD) * dpr),
          },
          { signal: ac.signal },
        )
        .promise.then(({ bitmap }) => {
          const c = canvas.current;
          if (ac.signal.aborted || !c) {
            bitmap.close();
            return;
          }
          c.width = bitmap.width;
          c.height = bitmap.height;
          setBox({ width: bitmap.width / dpr, height: bitmap.height / dpr });
          c.getContext('bitmaprenderer')?.transferFromImageBitmap(bitmap);
          setDrawn(key);
        })
        .catch(() => undefined);
    }, SETTLE_MS);
    return () => {
      clearTimeout(timer);
      ac.abort();
    };
  }, [key]);

  const scale = sheet?.placements[0]?.scale;
  const n = format.number(index + 1, 0);
  const of = format.number(total, 0);
  const last = Math.max(0, total - 1);
  const go = (i: number) => {
    onSheet(Math.min(last, Math.max(0, i)));
  };
  const navOff = disabled || total === 0;
  return (
    <figure className="print-preview" data-testid="print-preview">
      <div
        className="print-preview-box"
        style={{ width: PREVIEW_BOX.width, height: PREVIEW_BOX.height }}
      >
        <div
          className="print-preview-sheet"
          role="img"
          aria-label={t('print.preview.label', { n, total: of })}
          data-sheet={key && drawn === key ? String(index) : undefined}
          hidden={!box || total === 0}
          style={box ? { width: box.width, height: box.height } : undefined}
        >
          <canvas ref={canvas} />
        </div>
        {preparing && !printId ? (
          <div className="print-preview-status" role="status">
            <ProgressBar
              label={t('print.preview.preparing')}
              value={preparing.total > 0 ? preparing.done / preparing.total : null}
            />
            <span>{t('print.preview.preparing')}</span>
          </div>
        ) : failed ? (
          <p className="print-error" role="alert">
            {t('print.preview.failed')}
          </p>
        ) : total === 0 ? (
          <p className="print-note">{t('print.preview.none')}</p>
        ) : null}
      </div>
      <div className="print-preview-nav" role="group" aria-label={t('print.preview.nav')}>
        <IconButton
          size="small"
          label={t('print.preview.first')}
          icon={<ArrowPrevious20Regular />}
          disabled={navOff || index === 0}
          onClick={() => {
            go(0);
          }}
        />
        <IconButton
          size="small"
          label={t('print.preview.previous')}
          icon={<ChevronLeft20Regular />}
          disabled={navOff || index === 0}
          onClick={() => {
            go(index - 1);
          }}
        />
        <label className="ui-visually-hidden" htmlFor={`${ids}-sheet`}>
          {t('print.preview.sheet')}
        </label>
        <input
          id={`${ids}-sheet`}
          className="ui-field-input print-preview-number"
          inputMode="numeric"
          value={text}
          disabled={navOff}
          onChange={(e) => {
            setText(e.currentTarget.value);
          }}
          onBlur={() => {
            const v = Number(text);
            if (Number.isInteger(v) && v >= 1) go(v - 1);
            else setText(String(index + 1));
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            const v = Number(text);
            if (Number.isInteger(v) && v >= 1) go(v - 1);
          }}
        />
        <span className="print-preview-of">{t('print.preview.of', { total: of })}</span>
        <IconButton
          size="small"
          label={t('print.preview.next')}
          icon={<ChevronRight20Regular />}
          disabled={navOff || index >= last}
          onClick={() => {
            go(index + 1);
          }}
        />
        <IconButton
          size="small"
          label={t('print.preview.last')}
          icon={<ArrowNext20Regular />}
          disabled={navOff || index >= last}
          onClick={() => {
            go(last);
          }}
        />
      </div>
      <figcaption className="print-preview-caption" data-testid="print-preview-caption">
        {total > 0
          ? t('print.preview.caption', {
              n,
              total: of,
              paper,
              scale: format.percent(scale ?? 1, 0),
            })
          : ''}
      </figcaption>
    </figure>
  );
}
