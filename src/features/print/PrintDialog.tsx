// File › Print (D-25, D-97, §7.13; one dialog since M16-08, ADR-039 Amendment
// 3): options on the left in short groups, the sheet preview on the right.
// Pages (ranges, odd or even, reverse), Page handling (M16-11: Size, Tile
// large pages, Multiple pages per sheet), Paper (size, units, margins,
// orientation, auto-rotate, auto-centre), Output (grayscale, Print as image
// with its quality), Print what and the layers. Print and Save as PDF use the
// same sheets. Printer, copies and two-sided printing stay in the system's
// print dialog, which one line says (Q11). Export Print-Ready PDF opens this
// dialog set to Match page size and actual size.
import { Dismiss20Regular } from '@fluentui/react-icons/svg/dismiss';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useDocuments } from '../../app/store/documentStore';
import { metaCan } from '../../app/store/capabilities';
import { format, msg, type MessageKey } from '../../i18n';
import { PAPERS, tileMapOf, type PaperId, type Sheet } from '../../model/print/layout';
import { Button, Dialog, ProgressBar, TextField } from '../../ui/components';
import { dialogHelp } from '../help/openHelp';
import {
  DPI,
  MARGIN_MAX,
  OVERLAP_MAX,
  PAPER_GROUPS,
  PAPER_MAX,
  PAPER_MIN,
  PERCENT_MAX,
  PERCENT_MIN,
  PER_SHEET,
  POINTS_PER,
  isMarginValid,
  isOverlapValid,
  isPaperSideValid,
  isPercentValid,
  lengthToPoints,
  paperOf,
  pointsToText,
  type HandlingMode,
  type LengthUnit,
  type Markups,
  type Orientation,
  type PageOrder,
  type PaperChoice,
  type Quality,
  type RangeKind,
  type SizeMode,
  summarizes,
  type Subset,
} from './options';
import { PrintLayers } from './PrintLayers';
import {
  cancelPrint,
  closePrint,
  ensureListed,
  ensurePrepared,
  localPaper,
  pagesOf,
  planOf,
  printStore,
  routeOf,
  setOptions,
  setSheet,
  startPrint,
  startSave,
  tileLabel,
  usePrint,
  type Phase,
} from './printStore';
import { SheetPreview } from './SheetPreview';

const MATCH: PaperChoice = 'match';
const CUSTOM: PaperChoice = 'custom';

const RANGES: [RangeKind, MessageKey][] = [
  ['all', msg('print.range.all')],
  ['current', msg('print.range.currentPage')],
  ['view', msg('print.range.view')],
  ['area', msg('print.range.area')],
  ['custom', msg('print.range.custom')],
];
const SUBSETS: Record<Subset, MessageKey> = {
  all: msg('print.subset.all'),
  odd: msg('print.subset.odd'),
  even: msg('print.subset.even'),
};
const HANDLINGS: [HandlingMode, MessageKey][] = [
  ['size', msg('print.handling.size')],
  ['tile', msg('print.handling.tile')],
  ['multiple', msg('print.handling.multiple')],
];
const ORDERS: Record<PageOrder, MessageKey> = {
  across: msg('print.multiple.across'),
  down: msg('print.multiple.down'),
};
const SIZES: Record<SizeMode, MessageKey> = {
  fit: msg('print.size.fit'),
  actual: msg('print.size.actual'),
  shrink: msg('print.size.shrink'),
  custom: msg('print.size.custom'),
};
const MARKUPS: Record<Markups, MessageKey> = {
  on: msg('print.markups.on'),
  off: msg('print.markups.off'),
  only: msg('print.markups.only'),
};
const ORIENTATIONS: Record<Orientation, MessageKey> = {
  auto: msg('print.orientation.auto'),
  portrait: msg('print.orientation.portrait'),
  landscape: msg('print.orientation.landscape'),
};
const UNITS: Record<LengthUnit, MessageKey> = {
  mm: msg('print.unit.mm'),
  in: msg('print.unit.in'),
};
const UNIT_SHORT: Record<LengthUnit, MessageKey> = {
  mm: msg('print.unit.mmShort'),
  in: msg('print.unit.inShort'),
};
const QUALITY_LABEL: Record<Quality, MessageKey> = {
  standard: msg('print.quality.standard'),
  high: msg('print.quality.high'),
};
const GROUP_LABEL: Record<(typeof PAPER_GROUPS)[number]['id'], MessageKey> = {
  iso: msg('print.paper.group.iso'),
  us: msg('print.paper.group.us'),
  arch: msg('print.paper.group.arch'),
};
const PAPER_NAME: Record<PaperId, MessageKey> = {
  A0: msg('print.paper.name.A0'),
  A1: msg('print.paper.name.A1'),
  A2: msg('print.paper.name.A2'),
  A3: msg('print.paper.name.A3'),
  A4: msg('print.paper.name.A4'),
  A5: msg('print.paper.name.A5'),
  Letter: msg('print.paper.name.Letter'),
  Legal: msg('print.paper.name.Legal'),
  Tabloid: msg('print.paper.name.Tabloid'),
  AnsiC: msg('print.paper.name.AnsiC'),
  AnsiD: msg('print.paper.name.AnsiD'),
  AnsiE: msg('print.paper.name.AnsiE'),
  ArchA: msg('print.paper.name.ArchA'),
  ArchB: msg('print.paper.name.ArchB'),
  ArchC: msg('print.paper.name.ArchC'),
  ArchD: msg('print.paper.name.ArchD'),
  ArchE: msg('print.paper.name.ArchE'),
};
const PHASE: Record<Phase, MessageKey> = {
  prepare: msg('print.phase.prepare'),
  build: msg('print.phase.build'),
  draw: msg('print.phase.draw'),
};
const ERRORS: Record<string, MessageKey> = {
  empty: msg('print.error.empty'),
  syntax: msg('print.error.syntax'),
  outOfRange: msg('print.error.outOfRange'),
  noView: msg('print.error.noView'),
  noSelection: msg('print.error.noSelection'),
  noDocument: msg('print.error.noDocument'),
  noPages: msg('print.error.noPages'),
};
/** Imperial papers are named in inches, ISO ones in millimetres, whatever the units chosen. */
const INCH_PAPERS = new Set<PaperId>(['Letter', 'Legal', 'Tabloid', 'AnsiC', 'AnsiD', 'AnsiE']);
const isInchPaper = (id: PaperId): boolean => INCH_PAPERS.has(id) || id.startsWith('Arch');

export function PrintDialog() {
  const docId = usePrint((s) => s.docId);
  const doc = useDocuments((s) => (docId ? s.docs[docId] : undefined));
  if (!docId || !doc) return null;
  return <PrintDialogBody docId={docId} />;
}

function PrintDialogBody({ docId }: { docId: string }) {
  const { t } = useTranslation();
  const ids = useId();
  const saveRef = useRef<HTMLButtonElement>(null);
  const o = usePrint((s) => s.options);
  const intent = usePrint((s) => s.intent);
  const running = usePrint((s) => s.running);
  const failed = usePrint((s) => s.error === 'failed');
  const session = usePrint((s) => s.session);
  const preparing = usePrint((s) => s.preparing);
  const prepareFailed = usePrint((s) => s.prepareFailed);
  const sheetIndex = usePrint((s) => s.sheet);
  const meta = useDocuments((s) => s.docs[docId]?.meta);
  const viewPage = useDocuments((s) => s.docs[docId]?.view.page ?? 0);
  const highAllowed = !!meta && metaCan(meta, 'printHighQuality');
  const busy = running !== null;

  const plan = planOf(docId, o);
  const pages = plan.ok ? pagesOf(plan) : [];
  const pagesKey = pages.join(',');
  const prepKey = `${o.markups}|${String(o.fileLayers)}|${pagesKey}`;
  // The print copy follows the pages and Print what, a short pause after each change.
  useEffect(() => {
    if (!pagesKey) return;
    const timer = setTimeout(() => {
      ensurePrepared(pagesKey.split(',').map(Number)).catch(() => undefined);
    }, 150);
    return () => {
      clearTimeout(timer);
    };
  }, [prepKey, pagesKey]);

  // Summarize comments: the list is laid out for its paper a short pause after each change.
  usePrint((s) => s.list);
  const listKey = plan.ok ? (plan.list?.key ?? null) : null;
  useEffect(() => {
    if (listKey === null) return;
    const timer = setTimeout(() => {
      const now = planOf(docId, printStore.getState().options);
      if (now.ok) ensureListed(now).catch(() => undefined);
    }, 150);
    return () => {
      clearTimeout(timer);
    };
  }, [docId, listKey]);

  const sheets: Sheet[] = plan.ok ? plan.sheets : [];
  const shown = Math.min(sheetIndex, Math.max(0, sheets.length - 1));
  const sheet = sheets[shown];
  const tileMap = tileMapOf(sheets, shown);
  const ready = session !== null && pages.every((p) => session.pages.includes(p));
  const route = routeOf(docId, o);
  const pictures = route.route === 'pictures';
  const canGo = plan.ok && !busy;
  const unit = o.unit;
  const unitShort = t(UNIT_SHORT[unit]);
  const len = (pt: number, decimals?: number) =>
    format.number(pt / POINTS_PER[unit], decimals ?? (unit === 'mm' ? 0 : 2));

  const paperName = (w: number, h: number): string => {
    const id = paperOf(w, h);
    if (id) return t(PAPER_NAME[id]);
    return t('print.paper.size', { w: len(w), h: len(h), unit: unitShort });
  };
  const paperOption = (id: PaperId): string => {
    const p = PAPERS[id];
    const u: LengthUnit = isInchPaper(id) ? 'in' : 'mm';
    const show = (pt: number) => format.number(pt / POINTS_PER[u], u === 'mm' ? 0 : 1);
    return t('print.paper.option', {
      name: t(PAPER_NAME[id]),
      w: show(p.width),
      h: show(p.height),
      unit: t(UNIT_SHORT[u]),
    });
  };

  // The paper to choose in the system dialog: one size, or a note that sizes differ.
  const sizes = new Map<string, Sheet>();
  for (const s of sheets) {
    const [a, b] = s.width <= s.height ? [s.width, s.height] : [s.height, s.width];
    sizes.set(`${String(Math.round(a))}x${String(Math.round(b))}`, s);
  }
  const one = sizes.size === 1 ? [...sizes.values()][0] : undefined;
  const paperNote = one
    ? t('print.paperNote.one', { paper: paperName(one.width, one.height) })
    : sizes.size > 1
      ? t('print.paperNote.mixed')
      : '';

  const rangeKey = plan.ok ? undefined : ERRORS[plan.error];
  const rangeError = rangeKey ? t(rangeKey) : null;
  const pageCount = plan.ok ? plan.pages.length : 0;
  const go = intent === 'save' ? startSave : startPrint;

  const select = <T extends string>(
    name: string,
    label: string,
    value: T,
    options: readonly T[],
    labelOf: (v: T) => string,
    onChange: (v: T) => void,
    disabled = false,
    className = 'ui-field',
  ) => (
    <div className={className}>
      <label className="ui-field-label" htmlFor={`${ids}-${name}`}>
        {label}
      </label>
      <select
        id={`${ids}-${name}`}
        className="ui-field-input"
        value={value}
        disabled={busy || disabled}
        onChange={(e) => {
          onChange(e.currentTarget.value as T);
        }}
      >
        {options.map((v) => (
          <option key={v} value={v}>
            {labelOf(v)}
          </option>
        ))}
      </select>
    </div>
  );
  const check = (label: string, checked: boolean, onChange: (v: boolean) => void, off = false) => (
    <label className="print-option">
      <input
        type="checkbox"
        checked={checked}
        disabled={busy || off}
        onChange={(e) => {
          onChange(e.currentTarget.checked);
        }}
      />
      {label}
    </label>
  );

  const match = o.paper === 'match';
  const multiple = o.handling === 'multiple';
  // Tiles need a paper smaller than the page, and Match page size has none.
  const setHandling = (handling: HandlingMode) => {
    setOptions(handling === 'tile' && match ? { handling, paper: localPaper() } : { handling });
    setSheet(0);
  };
  const subsetSelect = select(
    'subset',
    t('print.subset.label'),
    o.subset,
    ['all', 'odd', 'even'] as const,
    (v) => t(SUBSETS[v]),
    (subset) => {
      setOptions({ subset });
      setSheet(0);
    },
  );
  const sizeSelect = select(
    'size',
    t('print.size.label'),
    o.size,
    ['fit', 'actual', 'shrink', 'custom'] as const,
    (v) => t(SIZES[v]),
    (size) => {
      setOptions({ size });
    },
  );
  const markupsSelect = select(
    'markups',
    t('print.markups.label'),
    o.markups,
    ['on', 'off', 'only'] as const,
    (v) => t(MARKUPS[v]),
    (markups) => {
      setOptions({ markups });
    },
  );
  const orientationSelect = select(
    'orientation',
    t('print.orientation.label'),
    o.orientation,
    ['auto', 'portrait', 'landscape'] as const,
    (v) => t(ORIENTATIONS[v]),
    (orientation) => {
      setOptions({ orientation });
    },
    match && !multiple,
  );
  const perSheetSelect = select(
    'perSheet',
    t('print.multiple.perSheet'),
    String(o.perSheet),
    PER_SHEET.map(String),
    (v) => format.number(Number(v), 0),
    (v) => {
      setOptions({ perSheet: Number(v) as (typeof PER_SHEET)[number] });
      setSheet(0);
    },
    false,
    'ui-field print-per-sheet',
  );
  const orderSelect = select(
    'order',
    t('print.multiple.order'),
    o.order,
    ['across', 'down'] as const,
    (v) => t(ORDERS[v]),
    (order) => {
      setOptions({ order });
    },
  );
  const unitSelect = select(
    'unit',
    t('print.unit.label'),
    unit,
    ['mm', 'in'] as const,
    (v) => t(UNITS[v]),
    (u) => {
      setOptions({ unit: u });
    },
  );
  const qualitySelect = select(
    'quality',
    t('print.quality.label'),
    highAllowed ? o.quality : 'standard',
    ['standard', 'high'] as const,
    (v) => t(QUALITY_LABEL[v], { dpi: format.number(DPI[v], 0) }),
    (quality) => {
      setOptions({ quality });
    },
    !pictures || !highAllowed,
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closePrint();
      }}
      className="print-dialog"
      title={t('print.title')}
      description={t('print.description', { name: meta?.name ?? '' })}
      closeIcon={<Dismiss20Regular />}
      help={dialogHelp('printing')}
      {...(intent === 'save' ? { initialFocus: saveRef } : {})}
      footer={
        busy ? (
          <Button label={t('print.cancel')} onClick={cancelPrint} />
        ) : (
          <>
            <Button
              label={t('print.print')}
              variant={intent === 'print' ? 'primary' : 'default'}
              disabled={!canGo}
              onClick={() => {
                void startPrint();
              }}
            />
            <Button
              ref={saveRef}
              label={t('print.save')}
              variant={intent === 'save' ? 'primary' : 'default'}
              disabled={!canGo}
              onClick={() => {
                void startSave();
              }}
            />
            <Button label={t('print.close')} onClick={closePrint} />
          </>
        )
      }
    >
      <form
        className="print-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (canGo) void go();
        }}
      >
        <div className="print-options">
          <div className="print-column">
            <fieldset>
              <legend>{t('print.range.legend')}</legend>
              {RANGES.map(([k, label]) => (
                <label key={k} className="print-option">
                  <input
                    type="radio"
                    name={`${ids}-range`}
                    value={k}
                    checked={o.range === k}
                    disabled={busy}
                    onChange={() => {
                      setOptions({ range: k });
                      setSheet(0);
                    }}
                  />
                  {t(label, { n: format.number(viewPage + 1, 0) })}
                </label>
              ))}
              {o.range === 'custom' ? (
                <TextField
                  label={t('print.range.customLabel')}
                  placeholder={t('print.range.customHint')}
                  value={o.custom}
                  disabled={busy}
                  error={rangeError ?? undefined}
                  onChange={(e) => {
                    setOptions({ custom: e.target.value });
                  }}
                />
              ) : rangeError ? (
                <p className="print-error" role="alert">
                  {rangeError}
                </p>
              ) : null}
              <div className="print-row">
                {subsetSelect}
                {check(t('print.reverse'), o.reverse, (reverse) => {
                  setOptions({ reverse });
                })}
              </div>
              <p className="print-note" data-testid="print-count">
                {t('print.pageCount', {
                  count: pageCount,
                  n: format.number(pageCount, 0),
                  sheets: t('print.sheets', {
                    count: sheets.length,
                    n: format.number(sheets.length, 0),
                  }),
                })}
              </p>
            </fieldset>

            <fieldset>
              <legend>{t('print.handling.legend')}</legend>
              <div className="print-handling" data-testid="print-handling">
                {HANDLINGS.map(([k, label]) => (
                  <label key={k} className="print-handling-option">
                    <input
                      type="radio"
                      name={`${ids}-handling`}
                      value={k}
                      checked={o.handling === k}
                      disabled={busy}
                      onChange={() => {
                        setHandling(k);
                      }}
                    />
                    {t(label)}
                  </label>
                ))}
              </div>
              {o.handling === 'size' ? (
                <div className="print-row">
                  {sizeSelect}
                  {o.size === 'custom' ? (
                    <PercentField
                      label={t('print.size.percent')}
                      value={o.percent}
                      disabled={busy}
                      onChange={(percent) => {
                        setOptions({ percent });
                      }}
                    />
                  ) : null}
                </div>
              ) : o.handling === 'tile' ? (
                <>
                  <div className="print-row">
                    <PercentField
                      label={t('print.tile.percent')}
                      value={o.tilePercent}
                      disabled={busy}
                      onChange={(tilePercent) => {
                        setOptions({ tilePercent });
                        setSheet(0);
                      }}
                    />
                    <LengthField
                      label={t('print.tile.overlap', { unit: unitShort })}
                      pt={o.overlap}
                      unit={unit}
                      disabled={busy}
                      valid={isOverlapValid}
                      error={t('print.error.overlap', {
                        max: len(OVERLAP_MAX, unit === 'mm' ? 0 : 1),
                        unit: unitShort,
                      })}
                      onChange={(overlap) => {
                        setOptions({ overlap });
                      }}
                    />
                  </div>
                  <div className="print-row">
                    {check(t('print.tile.cutMarks'), o.cutMarks, (cutMarks) => {
                      setOptions({ cutMarks });
                    })}
                    {check(t('print.tile.labels'), o.tileLabels, (tileLabels) => {
                      setOptions({ tileLabels });
                    })}
                  </div>
                </>
              ) : (
                <>
                  <div className="print-row">
                    {perSheetSelect}
                    {orderSelect}
                  </div>
                  {check(t('print.multiple.border'), o.border, (border) => {
                    setOptions({ border });
                  })}
                </>
              )}
            </fieldset>

            <fieldset>
              <legend>{t('print.markups.legend')}</legend>
              {markupsSelect}
              {check(
                t('print.summary.label'),
                summarizes(o),
                (summary) => {
                  setOptions({ summary });
                },
                o.markups === 'off',
              )}
              <PrintLayers
                docId={docId}
                fileDefault={o.fileLayers}
                disabled={busy}
                onChange={(fileLayers) => {
                  setOptions({ fileLayers });
                }}
              />
            </fieldset>
          </div>

          <div className="print-column">
            <fieldset>
              <legend>{t('print.paper.legend')}</legend>
              <div className="ui-field">
                <label className="ui-field-label" htmlFor={`${ids}-paper`}>
                  {t('print.paper.label')}
                </label>
                <select
                  id={`${ids}-paper`}
                  className="ui-field-input"
                  value={o.paper}
                  disabled={busy}
                  onChange={(e) => {
                    const paper = e.currentTarget.value as PaperChoice;
                    // Match page size has no smaller paper to tile on: one page per sheet again.
                    setOptions(
                      paper === 'match' && o.handling === 'tile'
                        ? { paper, handling: 'size' }
                        : { paper },
                    );
                    setSheet(0);
                  }}
                >
                  <option value={MATCH}>{t('print.paper.match')}</option>
                  {PAPER_GROUPS.map((g) => (
                    <optgroup key={g.id} label={t(GROUP_LABEL[g.id])}>
                      {g.papers.map((id) => (
                        <option key={id} value={id}>
                          {paperOption(id)}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                  <option value={CUSTOM}>{t('print.paper.custom')}</option>
                </select>
              </div>
              {o.paper === 'custom' ? (
                <div className="print-row">
                  <LengthField
                    label={t('print.paper.width', { unit: unitShort })}
                    pt={o.customWidth}
                    unit={unit}
                    disabled={busy}
                    valid={isPaperSideValid}
                    error={t('print.error.paper', {
                      min: len(PAPER_MIN, 1),
                      max: len(PAPER_MAX, 0),
                      unit: unitShort,
                    })}
                    onChange={(customWidth) => {
                      setOptions({ customWidth });
                    }}
                  />
                  <LengthField
                    label={t('print.paper.height', { unit: unitShort })}
                    pt={o.customHeight}
                    unit={unit}
                    disabled={busy}
                    valid={isPaperSideValid}
                    error={t('print.error.paper', {
                      min: len(PAPER_MIN, 1),
                      max: len(PAPER_MAX, 0),
                      unit: unitShort,
                    })}
                    onChange={(customHeight) => {
                      setOptions({ customHeight });
                    }}
                  />
                </div>
              ) : null}
              {orientationSelect}
              <div className="print-row">
                <LengthField
                  label={t('print.margins', { unit: unitShort })}
                  pt={o.margin}
                  unit={unit}
                  disabled={busy || (match && !multiple)}
                  valid={isMarginValid}
                  error={t('print.error.margin', { max: len(MARGIN_MAX, 1), unit: unitShort })}
                  onChange={(margin) => {
                    setOptions({ margin });
                  }}
                />
                {unitSelect}
              </div>
              {check(
                t('print.autoRotate'),
                o.autoRotate,
                (autoRotate) => {
                  setOptions({ autoRotate });
                },
                // Multiple turns each page in its cell; otherwise only on paper of a fixed orientation.
                !multiple && (match || o.orientation === 'auto'),
              )}
              {check(
                t('print.autoCentre'),
                o.autoCentre,
                (autoCentre) => {
                  setOptions({ autoCentre });
                },
                match || multiple,
              )}
            </fieldset>

            <fieldset>
              <legend>{t('print.output.legend')}</legend>
              {check(t('print.output.gray'), o.gray, (gray) => {
                setOptions({ gray });
              })}
              {check(
                t('print.output.asImage'),
                o.asImage || route.why === 'quality',
                (asImage) => {
                  setOptions({ asImage });
                },
                route.why === 'quality',
              )}
              <div className="print-indent">{qualitySelect}</div>
              <OutputNote why={route.why} />
            </fieldset>
          </div>
        </div>

        <SheetPreview
          printId={ready ? session.printId : null}
          sheet={sheet}
          label={tileLabel(sheet)}
          tileMap={tileMap}
          index={shown}
          total={sheets.length}
          gray={o.gray}
          paper={sheet ? paperName(sheet.width, sheet.height) : ''}
          preparing={
            !plan.ok || prepareFailed || ready ? null : (preparing ?? { done: 0, total: 0 })
          }
          failed={prepareFailed}
          disabled={busy}
          onSheet={setSheet}
        />

        <div className="print-footnotes">
          <p className="print-note" data-testid="print-system-note">
            {t('print.system')} {paperNote}
          </p>
          {meta && meta.signatureCount > 0 ? (
            <p className="print-warning" role="note" data-testid="print-signed">
              {t('print.signed')}
            </p>
          ) : null}
          {running ? (
            <div className="print-progress">
              <ProgressBar
                label={t('print.progressName')}
                value={running.total > 0 ? running.done / running.total : null}
              />
              <p className="print-note" role="status">
                {t(PHASE[running.phase], {
                  done: format.number(running.done, 0),
                  total: format.number(running.total, 0),
                })}
              </p>
            </div>
          ) : null}
          {failed ? (
            <p className="print-error" role="alert">
              {t('print.failed')}
            </p>
          ) : null}
        </div>
      </form>
    </Dialog>
  );
}

/** A scale in percent, checked against the dialog's range. */
function PercentField({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  disabled: boolean;
  onChange: (percent: number) => void;
}) {
  const { t } = useTranslation();
  return (
    <TextField
      className="print-short"
      label={label}
      type="number"
      min={PERCENT_MIN}
      max={PERCENT_MAX}
      value={Number.isFinite(value) ? String(value) : ''}
      disabled={disabled}
      error={
        isPercentValid(value)
          ? undefined
          : t('print.error.percent', {
              min: format.number(PERCENT_MIN, 0),
              max: format.number(PERCENT_MAX, 0),
            })
      }
      onChange={(e) => {
        onChange(e.target.valueAsNumber);
      }}
    />
  );
}

function OutputNote({ why }: { why: 'asImage' | 'quality' | 'browser' | null }): ReactNode {
  const { t } = useTranslation();
  if (why === 'browser') return <p className="print-note">{t('print.output.browser')}</p>;
  if (why === 'quality') return <p className="print-note">{t('print.output.quality')}</p>;
  if (why === 'asImage') return <p className="print-note">{t('print.output.saveVector')}</p>;
  return null;
}

/**
 * A length typed in the units chosen: kept as typed while it is edited, in
 * points once it reads as a number; shown again when the units change.
 */
function LengthField({
  label,
  pt,
  unit,
  disabled,
  valid,
  error,
  onChange,
}: {
  label: string;
  pt: number;
  unit: LengthUnit;
  disabled: boolean;
  valid: (pt: number) => boolean;
  error: string;
  onChange: (pt: number) => void;
}) {
  const [text, setText] = useState(() => pointsToText(pt, unit));
  const [shownUnit, setShownUnit] = useState(unit);
  if (shownUnit !== unit) {
    // A change of units shows the same length in the new ones.
    setShownUnit(unit);
    setText(pointsToText(pt, unit));
  }
  const typed = lengthToPoints(text, unit);
  const ok = typed !== null && valid(typed);
  return (
    <TextField
      className="print-short"
      label={label}
      inputMode="decimal"
      value={text}
      disabled={disabled}
      error={ok || disabled ? undefined : error}
      onChange={(e) => {
        const v = e.currentTarget.value;
        setText(v);
        const p = lengthToPoints(v, unit);
        onChange(p ?? Number.NaN);
      }}
    />
  );
}
