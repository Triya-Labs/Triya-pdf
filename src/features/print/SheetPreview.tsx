// The Print dialog's sheet preview (D-97, M16-08; ADR-039 Amendment 3
// decision 6): the sheet as it will print, built for that one sheet and drawn
// by PDFium in the Work worker (rule 1), a short pause after each change and
// cancelled by the next (rule 2). First, previous, next and last, a sheet box,
// "Sheet 3 of 18", the paper and the scale. A tile (M16-11) shows its label
// as it prints and, small under it, the whole page with the tile marked.
import { ArrowNext20Regular } from '@fluentui/react-icons/svg/arrow-next';
import { ArrowPrevious20Regular } from '@fluentui/react-icons/svg/arrow-previous';
import { ChevronLeft20Regular } from '@fluentui/react-icons/svg/chevron-left';
import { ChevronRight20Regular } from '@fluentui/react-icons/svg/chevron-right';
import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { format } from '../../i18n';
import { overviewSheet, type Sheet, type TileMap } from '../../model/print/layout';
import { IconButton, ProgressBar } from '../../ui/components';
import { workClient } from '../view/host';

/** The preview's box in CSS pixels. */
const PREVIEW_BOX = { width: 280, height: 340 };
/** Room around the sheet inside the box, in CSS pixels. */
const PREVIEW_PAD = 12;
/** The pause after a change before the sheet is drawn again. */
const SETTLE_MS = 180;
/** The tile overview's page at most, in CSS pixels, and the strip it takes under the sheet. */
const MAP_BOX = { width: 120, height: 60 };
const MAP_STRIP = MAP_BOX.height + 12;

/** Draws one sheet in the Work worker into a canvas, a pause after each change (rules 1, 2). */
function useSheetPicture(
  key: string | null,
  width: number,
  height: number,
): {
  canvas: RefObject<HTMLCanvasElement | null>;
  drawn: string | null;
  box: { width: number; height: number } | null;
} {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState<string | null>(null);
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    if (!key) return;
    // Everything the drawing depends on is in the key, so a new render with the same sheet waits on.
    const [id, sh, g, label] = JSON.parse(key) as [string, Sheet, boolean, string | null];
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
            label,
            width: Math.round(width * dpr),
            height: Math.round(height * dpr),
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
  }, [key, width, height]);
  return { canvas, drawn, box };
}

export function SheetPreview({
  printId,
  sheet,
  label,
  tileMap,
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
  /** The tile's label as it prints (null: none). */
  label: string | null;
  /** Every tile of the page this sheet shows a tile of (null: not a tile). */
  tileMap: TileMap | null;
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
  const [text, setText] = useState(String(index + 1));
  const [shownIndex, setShownIndex] = useState(index);
  if (shownIndex !== index) {
    setShownIndex(index);
    setText(String(index + 1));
  }
  const key = sheet && printId ? JSON.stringify([printId, sheet, gray, label]) : null;
  const strip = tileMap ? MAP_STRIP : 0;
  const { canvas, drawn, box } = useSheetPicture(
    key,
    PREVIEW_BOX.width - 2 * PREVIEW_PAD,
    PREVIEW_BOX.height - 2 * PREVIEW_PAD - strip,
  );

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
        className={`print-preview-box${tileMap ? ' has-tile-map' : ''}`}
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
        {tileMap && printId && total > 0 ? (
          <TileOverview printId={printId} map={tileMap} gray={gray} />
        ) : null}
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

/**
 * Where the tile shown sits on its page: the whole page (or the part tiled)
 * drawn small, every tile outlined and the one shown filled.
 */
function TileOverview({ printId, map, gray }: { printId: string; map: TileMap; gray: boolean }) {
  const { t } = useTranslation();
  const c = map.content;
  const k = Math.min(MAP_BOX.width / c.width, MAP_BOX.height / c.height);
  const size = { width: Math.max(1, c.width * k), height: Math.max(1, c.height * k) };
  // The overview follows the page, not the tile: moving between tiles redraws nothing.
  const key = JSON.stringify([printId, overviewSheet(map), gray, null]);
  const { canvas } = useSheetPicture(key, size.width, size.height);
  const current = map.tiles[map.current];
  const row = Math.floor(map.current / map.cols) + 1;
  const col = (map.current % map.cols) + 1;
  const n = (v: number) => format.number(v, 0);
  const where = {
    page: n(map.pageIndex + 1),
    row: n(row),
    rows: n(map.rows),
    col: n(col),
    cols: n(map.cols),
  };
  const rect = (r: { x: number; y: number; width: number; height: number }) => ({
    x: r.x - c.x,
    y: c.y + c.height - (r.y + r.height),
    width: r.width,
    height: r.height,
  });
  return (
    <div className="print-tile-map" data-testid="print-tile-map">
      <div
        className="print-tile-map-page"
        role="img"
        aria-label={t('print.tile.map', where)}
        style={size}
      >
        <canvas ref={canvas} />
        <svg viewBox={`0 0 ${String(c.width)} ${String(c.height)}`} preserveAspectRatio="none">
          {map.tiles.map((r, i) => (
            <rect key={i} {...rect(r)} />
          ))}
          {current ? <rect className="is-current" {...rect(current)} /> : null}
        </svg>
      </div>
      <span className="print-tile-map-text" aria-hidden="true">
        {t('print.tile.where', where)}
      </span>
    </div>
  );
}
