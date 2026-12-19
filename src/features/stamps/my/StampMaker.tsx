// The stamp maker (M16-13, D-98, plan §13, Q15): a guided dialog, the design's
// fields on the left and a live preview on the right. The preview is the
// stamp drawn by the same code that writes it into the file (the Render
// worker's stampDraw.ts, as a picture of a one-page PDF of its own), with
// today's live values and each blank shown by its name. Save to My Stamps
// keeps it on this device; Save and Place also turns the tool on with it.
// Loaded on first use (its own chunk, cached offline in the background).
import { Dismiss20Regular } from '@fluentui/react-icons/svg/dismiss';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { recordError } from '../../../app/diagnostics';
import { documentStore } from '../../../app/store/documentStore';
import { msg, type MessageKey } from '../../../i18n';
import { DATE_FORMATS, type DateFormatId } from '../../../model/formFields/markers';
import {
  BORDERS,
  contentsOf,
  LAYOUTS,
  MAX_ROWS,
  newDesign,
  SHAPES,
  SYMBOL_NAMES,
  TEXT_LIMITS,
  TIME_FORMATS,
  type Border,
  type Layout,
  type Shape,
  type StampDesign,
  type SymbolName,
  type TimeFormat,
} from '../../../model/stamps/design';
import { MAX_STAMP_NAME } from '../../../model/stamps/myStamps';
import {
  blanksOf,
  fill,
  LIVE_TOKENS,
  liveValues,
  tokensOf,
  type LiveContext,
  type Values,
} from '../../../model/stamps/values';
import {
  Button,
  ColorPicker,
  Dialog,
  DropdownMenu,
  TextField,
  type MenuEntry,
} from '../../../ui/components';
import { FontPicker } from '../../annotate/fonts/FontPicker';
import { dialogHelp } from '../../help/openHelp';
import { profileStore } from '../../settings/profile/profileStore';
import { renderEngine } from '../../view/host';
import { closeMaker, myStampById, saveMyStamp, type MakerOpen } from './myStampsStore';
import { TOKEN_LABELS } from './tokens';
import { liveContext, pickMyStamp } from './triyaStamp';

const LAYOUT_LABEL: Record<Layout, MessageKey> = {
  word: msg('stamps.maker.layout.word'),
  signoff: msg('stamps.maker.layout.signoff'),
  date: msg('stamps.maker.layout.date'),
};
const SHAPE_LABEL: Record<Shape, MessageKey> = {
  rectangle: msg('stamps.maker.shape.rectangle'),
  rounded: msg('stamps.maker.shape.rounded'),
  oval: msg('stamps.maker.shape.oval'),
  none: msg('stamps.maker.shape.none'),
};
const BORDER_LABEL: Record<Border, MessageKey> = {
  single: msg('stamps.maker.border.single'),
  double: msg('stamps.maker.border.double'),
  heavy: msg('stamps.maker.border.heavy'),
  dashed: msg('stamps.maker.border.dashed'),
};
const SYMBOL_LABEL: Record<SymbolName | 'none', MessageKey> = {
  none: msg('stamps.maker.symbol.none'),
  tick: msg('stamps.maker.symbol.tick'),
  cross: msg('stamps.maker.symbol.cross'),
  arrow: msg('stamps.maker.symbol.arrow'),
  clock: msg('stamps.maker.symbol.clock'),
  lock: msg('stamps.maker.symbol.lock'),
  warning: msg('stamps.maker.symbol.warning'),
  information: msg('stamps.maker.symbol.information'),
  star: msg('stamps.maker.symbol.star'),
};
const DATE_LABEL: Record<DateFormatId, MessageKey> = {
  iso: msg('stamps.maker.dateFormat.iso'),
  dmy: msg('stamps.maker.dateFormat.dmy'),
  mdy: msg('stamps.maker.dateFormat.mdy'),
  dmony: msg('stamps.maker.dateFormat.dmony'),
};
const TIME_LABEL: Record<TimeFormat, MessageKey> = {
  '24h': msg('stamps.maker.timeFormat.24h'),
  '12h': msg('stamps.maker.timeFormat.12h'),
};

/** The fields' keys (the field an inserted value goes into) and the selects' test ids. */
const F = {
  name: 'name',
  title: 'title',
  subtitle: 'subtitle',
  values: 'values',
  date: 'date',
  dateFormat: 'dateFormat',
  timeFormat: 'timeFormat',
  shape: 'shape',
  border: 'border',
  symbol: 'symbol',
} as const;
const TID = {
  name: 'stamp-maker-name',
  title: 'stamp-maker-title',
  values: 'stamp-maker-values',
  savePlace: 'stamp-maker-save-place',
} as const;

/** The preview's largest size on screen (CSS pixels) and its scale at most. */
const PREVIEW_W = 340;
const PREVIEW_H = 220;
const PREVIEW_MAX_SCALE = 2;

/** The live values the preview shows: the open document's, or today's and the profile's. */
function previewContext(): LiveContext {
  const docId = documentStore.getState().activeId;
  if (docId) return liveContext(docId, documentStore.getState().docs[docId]?.view.page ?? 0);
  const p = profileStore.getState().profile;
  return {
    now: new Date(),
    profile: p ? { name: p.name, initials: p.initials, company: p.company } : null,
    file: '',
    sheet: { number: '', title: '' },
    docNo: '',
    rev: '',
  };
}

/** The design as the preview draws it: live values filled, each blank shown by its name. */
function previewDesign(d: StampDesign): StampDesign {
  const v: Values = liveValues(d, previewContext());
  for (const b of blanksOf(d)) v[b] = b;
  return fill(d, v);
}

/** A design changed to `layout`, keeping its look and its title. */
function relayout(
  d: StampDesign,
  layout: Layout,
  words: Parameters<typeof newDesign>[1],
): StampDesign {
  const base = newDesign(layout, words);
  const keep = {
    shape: d.shape,
    border: d.border,
    color: d.color,
    titleFont: d.titleFont,
    bodyFont: d.bodyFont,
    ...(d.symbol ? { symbol: d.symbol } : {}),
  };
  return layout === 'date'
    ? { ...base, ...keep }
    : { ...base, ...keep, title: d.title || base.title };
}

/** Which text field takes an inserted value: its key and its input. */
interface Focused {
  key: string;
  el: HTMLInputElement;
}

export default function StampMaker({ open }: { open: MakerOpen }) {
  const { t } = useTranslation();
  const ids = useId();
  const editing = open.mode === 'edit' ? myStampById(open.id) : null;
  const words = {
    title: t('stamps.maker.default.title'),
    dateCaption: t('stamps.maker.default.dateCaption'),
    name: t('stamps.maker.default.name'),
    date: t('stamps.maker.default.date'),
  };
  const [design, setDesign] = useState<StampDesign>(
    () =>
      editing?.design ?? (open.mode === 'new' && open.from ? open.from : newDesign('word', words)),
  );
  const [name, setName] = useState(
    () =>
      editing?.name ??
      (open.mode === 'new' && open.name ? open.name : t('stamps.maker.defaultName')),
  );
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);
  const focused = useRef<Focused | null>(null);
  /** A change of some fields; an undefined value removes the field (no subtitle, no symbol). */
  const update = (patch: { [K in keyof StampDesign]?: StampDesign[K] | undefined }): void => {
    setProblem(null);
    setDesign(
      (d) =>
        Object.fromEntries(
          Object.entries({ ...d, ...patch }).filter(([, v]) => v !== undefined),
        ) as unknown as StampDesign,
    );
  };

  // ---- the preview
  const [preview, setPreview] = useState<{ url: string; w: number; h: number } | 'failed' | null>(
    null,
  );
  const filled = previewDesign(design);
  const key = JSON.stringify(filled);
  useEffect(() => {
    let live = true;
    let url: string | null = null;
    const timer = setTimeout(() => {
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      void renderEngine()
        .rpc.call('stampPreview', {
          design: JSON.parse(key) as unknown,
          scale: PREVIEW_MAX_SCALE * dpr,
        })
        .promise.then((r) => {
          if (!live) return;
          url = URL.createObjectURL(new Blob([r.png], { type: 'image/png' }));
          setPreview({ url, w: r.width, h: r.height });
        })
        .catch((err: unknown) => {
          recordError('stamps.preview', err);
          if (live) setPreview('failed');
        });
    }, 120);
    return () => {
      live = false;
      clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [key]);

  // ---- fields
  const field = (
    k: string,
    label: string,
    value: string,
    max: number,
    onChange: (v: string) => void,
    testId?: string,
  ): ReactNode => (
    <TextField
      key={k}
      label={label}
      value={value}
      maxLength={max}
      data-testid={testId}
      onFocus={(e) => {
        focused.current = { key: k, el: e.currentTarget };
      }}
      onChange={(e) => {
        onChange(e.currentTarget.value);
      }}
    />
  );
  const select = <T extends string>(
    k: string,
    label: string,
    value: T,
    options: readonly T[],
    labelOf: (v: T) => string,
    onChange: (v: T) => void,
  ): ReactNode => (
    <div className="ui-field" key={k}>
      <label className="ui-field-label" htmlFor={`${ids}-${k}`}>
        {label}
      </label>
      <select
        id={`${ids}-${k}`}
        className="ui-field-input"
        value={value}
        data-testid={`stamp-maker-${k}`}
        onChange={(e) => {
          onChange(e.currentTarget.value as T);
        }}
      >
        {options.map((o) => (
          <option key={o} value={o}>
            {labelOf(o)}
          </option>
        ))}
      </select>
    </div>
  );

  /** Puts `{token}` where the caret is in the field last used (else at the end of the title). */
  const insert = (token: string): void => {
    const f = focused.current;
    const text = `{${token}}`;
    const into = (s: string): string => {
      const el = f?.el;
      const at = el && document.contains(el) ? (el.selectionStart ?? s.length) : s.length;
      const end = el && document.contains(el) ? (el.selectionEnd ?? at) : at;
      return s.slice(0, at) + text + s.slice(end);
    };
    const k = f?.key ?? 'title';
    setProblem(null);
    setDesign((d) => {
      if (k === 'title') return { ...d, title: into(d.title) };
      if (k === 'subtitle') return { ...d, subtitle: into(d.subtitle ?? '') };
      if (k === 'values') return { ...d, values: into(d.values ?? '') };
      if (k === 'date') return { ...d, date: into(d.date ?? '') };
      const row = /^row(\d+)-(label|cell)$/u.exec(k);
      if (row && d.rows) {
        const i = Number(row[1]);
        return {
          ...d,
          rows: d.rows.map((r, j) =>
            j !== i
              ? r
              : row[2] === 'label'
                ? { ...r, label: into(r.label) }
                : { ...r, cells: [into(r.cells[0] ?? ''), ...r.cells.slice(1)] },
          ),
        };
      }
      return { ...d, title: into(d.title) };
    });
    // Back to the field, so typing goes on there.
    requestAnimationFrame(() => {
      f?.el.focus();
    });
  };

  const tokens = tokensOf(design);
  const usesDate = tokens.includes('date');
  const usesTime = tokens.includes('time');
  const rows = design.rows ?? [];
  const setRows = (next: typeof rows): void => {
    update({ rows: next });
  };

  // ---- saving
  const check = (): boolean => {
    if (!name.trim()) {
      setProblem(msg('stamps.maker.error.name'));
      return false;
    }
    const words = [design.title, design.date ?? '', ...rows.map((r) => r.label)].join('');
    if (!words.trim()) {
      setProblem(msg('stamps.maker.error.words'));
      return false;
    }
    return true;
  };
  const save = async (place: boolean): Promise<void> => {
    if (!check()) return;
    setBusy(true);
    const id = await saveMyStamp(design, name, editing?.id);
    setBusy(false);
    if (!id) {
      setProblem(msg('stamps.maker.error.save'));
      return;
    }
    closeMaker();
    if (place) pickMyStamp(id);
  };

  const insertEntries: MenuEntry[] = [
    ...LIVE_TOKENS.map((k) => ({
      id: k,
      label: t(TOKEN_LABELS[k]),
      onSelect: () => {
        insert(k);
      },
    })),
    { kind: 'separator', id: 'sep' },
    {
      id: 'blank',
      label: t('stamps.maker.insertBlank'),
      onSelect: () => {
        insert(t('stamps.maker.blankName'));
      },
    },
  ];

  const symbol = design.symbol ?? 'none';
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && !busy) closeMaker();
      }}
      title={editing ? t('stamps.maker.titleEdit') : t('stamps.maker.titleNew')}
      description={t('stamps.maker.description')}
      closeIcon={<Dismiss20Regular />}
      help={dialogHelp('stamps')}
      className="stamp-maker-dialog"
      footer={
        <>
          <Button
            label={t('stamps.maker.savePlace')}
            variant="primary"
            disabled={busy}
            data-testid={TID.savePlace}
            onClick={() => {
              void save(true);
            }}
          />
          <Button
            label={t('stamps.maker.save')}
            disabled={busy}
            type="submit"
            form={`${ids}-form`}
          />
          <Button label={t('stamps.maker.cancel')} disabled={busy} onClick={closeMaker} />
        </>
      }
    >
      <form
        id={`${ids}-form`}
        className="stamp-maker"
        noValidate
        data-testid="stamp-maker"
        onSubmit={(e) => {
          e.preventDefault();
          void save(false);
        }}
      >
        <div className="stamp-maker-fields">
          {field(
            F.name,
            t('stamps.maker.name'),
            name,
            MAX_STAMP_NAME,
            (v) => {
              setProblem(null);
              setName(v);
            },
            TID.name,
          )}
          <fieldset className="stamp-maker-layouts">
            <legend className="ui-field-label">{t('stamps.maker.layout.legend')}</legend>
            {LAYOUTS.map((l) => (
              <label key={l} className="scale-radio">
                <input
                  type="radio"
                  name={`${ids}-layout`}
                  checked={design.layout === l}
                  onChange={() => {
                    setProblem(null);
                    setDesign((d) => (d.layout === l ? d : relayout(d, l, words)));
                  }}
                />
                {t(LAYOUT_LABEL[l])}
              </label>
            ))}
          </fieldset>

          <fieldset className="stamp-maker-words">
            <legend className="ui-field-label">{t('stamps.maker.words')}</legend>
            {field(
              F.title,
              design.layout === 'date' ? t('stamps.maker.caption') : t('stamps.maker.title'),
              design.title,
              TEXT_LIMITS.title,
              (v) => {
                update({ title: v });
              },
              TID.title,
            )}
            {design.layout === 'word' ? (
              <>
                {field(
                  F.subtitle,
                  t('stamps.maker.subtitle'),
                  design.subtitle ?? '',
                  TEXT_LIMITS.subtitle,
                  (v) => {
                    update({ subtitle: v || undefined });
                  },
                )}
                {field(
                  F.values,
                  t('stamps.maker.values'),
                  design.values ?? '',
                  TEXT_LIMITS.values,
                  (v) => {
                    update({ values: v || undefined });
                  },
                  TID.values,
                )}
              </>
            ) : null}
            {design.layout === 'signoff' ? (
              <div className="stamp-maker-rows">
                {rows.map((r, i) => (
                  <div key={i} className="stamp-maker-row">
                    {field(
                      `row${String(i)}-label`,
                      t('stamps.maker.rowLabel', { n: i + 1 }),
                      r.label,
                      TEXT_LIMITS.label,
                      (v) => {
                        setRows(rows.map((x, j) => (j === i ? { ...x, label: v } : x)));
                      },
                    )}
                    {field(
                      `row${String(i)}-cell`,
                      t('stamps.maker.rowValue', { n: i + 1 }),
                      r.cells[0] ?? '',
                      TEXT_LIMITS.cell,
                      (v) => {
                        setRows(
                          rows.map((x, j) =>
                            j === i ? { ...x, cells: [v, ...x.cells.slice(1)] } : x,
                          ),
                        );
                      },
                    )}
                    <Button
                      size="small"
                      variant="subtle"
                      label={t('stamps.maker.removeRow', { n: i + 1 })}
                      disabled={rows.length <= 1}
                      onClick={() => {
                        setRows(rows.filter((_, j) => j !== i));
                      }}
                    />
                  </div>
                ))}
                <Button
                  size="small"
                  label={t('stamps.maker.addRow')}
                  disabled={rows.length >= MAX_ROWS}
                  onClick={() => {
                    setRows([...rows, { label: '', cells: [''] }]);
                  }}
                />
              </div>
            ) : null}
            {design.layout === 'date' ? (
              <>
                {field(F.date, t('stamps.maker.date'), design.date ?? '', TEXT_LIMITS.cell, (v) => {
                  update({ date: v });
                })}
                <label className="print-option">
                  <input
                    type="checkbox"
                    checked={design.time !== undefined}
                    onChange={(e) => {
                      update({ time: e.currentTarget.checked ? '{time}' : undefined });
                    }}
                  />
                  {t('stamps.maker.showTime')}
                </label>
              </>
            ) : null}
            <div className="stamp-maker-insert">
              <DropdownMenu
                trigger={<Button size="small" label={t('stamps.maker.insert')} />}
                entries={insertEntries}
                inDialog
              />
              <p className="stamp-maker-hint">{t('stamps.maker.hint')}</p>
            </div>
            {usesDate || usesTime ? (
              <div className="stamp-maker-grid">
                {usesDate
                  ? select(
                      F.dateFormat,
                      t('stamps.maker.dateFormat.label'),
                      design.dateFormat ?? 'dmony',
                      DATE_FORMATS.map((f) => f.id),
                      (v) => t(DATE_LABEL[v]),
                      (v) => {
                        update({ dateFormat: v });
                      },
                    )
                  : null}
                {usesTime
                  ? select(
                      F.timeFormat,
                      t('stamps.maker.timeFormat.label'),
                      design.timeFormat ?? '24h',
                      TIME_FORMATS,
                      (v) => t(TIME_LABEL[v]),
                      (v) => {
                        update({ timeFormat: v });
                      },
                    )
                  : null}
              </div>
            ) : null}
          </fieldset>

          <fieldset className="stamp-maker-look">
            <legend className="ui-field-label">{t('stamps.maker.look')}</legend>
            <div className="stamp-maker-grid">
              {select(
                F.shape,
                t('stamps.maker.shape.label'),
                design.shape,
                SHAPES,
                (v) => t(SHAPE_LABEL[v]),
                (v) => {
                  update({ shape: v });
                },
              )}
              {select(
                F.border,
                t('stamps.maker.border.label'),
                design.border,
                BORDERS,
                (v) => t(BORDER_LABEL[v]),
                (v) => {
                  update({ border: v });
                },
              )}
              {select(
                F.symbol,
                t('stamps.maker.symbol.label'),
                symbol,
                ['none', ...SYMBOL_NAMES] as const,
                (v) => t(SYMBOL_LABEL[v]),
                (v) => {
                  update({ symbol: v === 'none' ? undefined : v });
                },
              )}
              <div className="ui-field">
                <label className="ui-field-label" htmlFor={`${ids}-colour`}>
                  {t('stamps.maker.colour')}
                </label>
                <ColorPicker
                  id={`${ids}-colour`}
                  label={t('stamps.maker.colour')}
                  value={design.color}
                  onChange={(color) => {
                    update({ color });
                  }}
                />
              </div>
              <div className="ui-field">
                <span className="ui-field-label" id={`${ids}-tfont`}>
                  {t('stamps.maker.titleFont')}
                </span>
                <FontPicker
                  labelId={`${ids}-tfont`}
                  label={t('stamps.maker.titleFont')}
                  value={design.titleFont}
                  libraryOnly
                  onChange={(titleFont) => {
                    update({ titleFont });
                  }}
                />
              </div>
              <div className="ui-field">
                <span className="ui-field-label" id={`${ids}-bfont`}>
                  {t('stamps.maker.bodyFont')}
                </span>
                <FontPicker
                  labelId={`${ids}-bfont`}
                  label={t('stamps.maker.bodyFont')}
                  value={design.bodyFont}
                  libraryOnly
                  onChange={(bodyFont) => {
                    update({ bodyFont });
                  }}
                />
              </div>
            </div>
          </fieldset>
          <p className="ui-field-error" role="alert" data-testid="stamp-maker-problem">
            {problem ? t(problem) : ''}
          </p>
        </div>

        <figure className="stamp-maker-preview" data-testid="stamp-maker-preview">
          <div className="stamp-maker-preview-box">
            {preview === 'failed' ? (
              <p className="prop-empty">{t('stamps.maker.previewFailed')}</p>
            ) : preview ? (
              <img
                src={preview.url}
                alt={t('stamps.maker.previewAlt', {
                  words: contentsOf(filled).replace(/\n/gu, ' · '),
                })}
                style={(() => {
                  const k = Math.min(
                    PREVIEW_MAX_SCALE,
                    PREVIEW_W / preview.w,
                    PREVIEW_H / preview.h,
                  );
                  return { width: preview.w * k, height: preview.h * k };
                })()}
              />
            ) : null}
          </div>
          <figcaption className="stamp-maker-hint">{t('stamps.maker.previewNote')}</figcaption>
        </figure>
      </form>
    </Dialog>
  );
}
