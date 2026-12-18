// Field Properties of a Button or Image field (M16-09, D-96, owner Q9 and
// Q10): name, tooltip, read only and visibility; a Button's label and On
// click action (None, Reset the form, Go to a page, Open a web link, Print);
// the look: font, size and text colour of the label, fill, border colour,
// width and style (flat or raised). Each change is one undo step through the
// Work worker's field writer. A Signature field (M16-10) has the same field
// rows and look, without a label; one signed with a certificate shows its
// type and name only, and says why. Every control has a visible label (rule 12); colours
// use the standard swatch picker; read-only without modify + annotate (rule 9).
import type { PdfWidgetAnnoObject } from '@embedpdf/models';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { documentStore, useDocuments } from '../../app/store/documentStore';
import { metaCan } from '../../app/store/capabilities';
import { msg, type MessageKey } from '../../i18n';
import {
  isWebLink,
  type ButtonAction,
  type ReadButtonAction,
} from '../../model/formFields/actions';
import { FIELD_FONTS, type FieldFont } from '../../model/formFields/fonts';
import {
  MAX_BORDER_WIDTH,
  MAX_LABEL_SIZE,
  MIN_LABEL_SIZE,
  VISIBILITIES,
  type OwnFieldProps,
  type Visibility,
} from '../../model/formFields/own';
import {
  CheckField,
  ColorField,
  InfoField,
  NumberField,
  SelectField,
  TextProp,
} from '../annotate/properties/fields';
import { GridSection } from '../annotate/properties/GridSection';
import { currentSheets, sheetStore } from '../sheets/sheetStore';
import { holdField, useOwnFields } from './ownFacts';
import { updateOwnField, type OwnEditError } from './ownFields';

/** No border or fill (the swatch picker's value). */
const NO_COLOR = 'transparent'; // i18n-ignore: a CSS keyword

const KIND_KEYS = {
  button: msg('forms.props.kind.button'),
  image: msg('forms.props.kind.image'),
  signature: msg('forms.props.kind.signature'),
} as const;

const FONT_KEYS: Record<FieldFont, MessageKey> = {
  helvetica: msg('annotProps.font.helvetica'),
  times: msg('annotProps.font.times'),
  courier: msg('annotProps.font.courier'),
};

const VISIBILITY_KEYS: Record<Visibility, MessageKey> = {
  shown: msg('forms.props.visibility.shown'),
  hidden: msg('forms.props.visibility.hidden'),
  noPrint: msg('forms.props.visibility.noPrint'),
};

type ActionChoice = ReadButtonAction['kind'];

const ACTION_KEYS: Record<ActionChoice, MessageKey> = {
  none: msg('forms.props.action.none'),
  reset: msg('forms.props.action.reset'),
  'reset-some': msg('forms.props.action.resetSome'),
  goto: msg('forms.props.action.goto'),
  uri: msg('forms.props.action.uri'),
  print: msg('forms.props.action.print'),
  other: msg('forms.props.action.other'),
};

/** The four actions Triya writes, and None (owner Q9). */
const WRITTEN: readonly ButtonAction['kind'][] = ['none', 'reset', 'goto', 'uri', 'print'];

const ERROR_KEYS: Record<OwnEditError, MessageKey | null> = {
  'name-taken': msg('forms.props.nameTaken'),
  'name-invalid': msg('forms.props.nameInvalid'),
  failed: null,
};

const hexOrNone = (c: string): string | null => (c === NO_COLOR ? null : c.toUpperCase());

function useCanDesign(): boolean {
  return useDocuments((s) => {
    const meta = s.activeId ? s.docs[s.activeId]?.meta : undefined;
    return metaCan(meta, 'modify') && metaCan(meta, 'annotate');
  });
}

/**
 * A page from what was typed: a sheet number first (the page that carries it),
 * else a page number. Null: neither. The sheet names already read serve (a
 * field change doesn't change them); they are read first only for a text
 * that is no page number.
 */
async function pageOf(docId: string, typed: string): Promise<number | null> {
  const text = typed.trim();
  if (!text) return null;
  const count = documentStore.getState().docs[docId]?.meta.pageCount ?? 0;
  const n = /^\d+$/u.test(text) ? Number(text) : 0;
  const isPage = n >= 1 && n <= count;
  const read = sheetStore.getState().docs[docId]?.names;
  const sheets = read ?? (isPage ? [] : await currentSheets(docId).catch(() => []));
  const sheet = sheets.findIndex((s) => s.number && s.number === text);
  if (sheet >= 0) return sheet;
  return isPage ? n - 1 : null;
}

/** Enter in a text row commits it, as leaving the row does; the row keeps the focus. */
function commitOnEnter(form: HTMLFormElement | null): (() => void) | undefined {
  if (!form) return undefined;
  const onKey = (e: KeyboardEvent): void => {
    const input = e.target;
    if (e.key !== 'Enter' || !(input instanceof HTMLInputElement) || input.type !== 'text') return;
    input.blur();
    input.focus();
  };
  form.addEventListener('keydown', onKey);
  return () => {
    form.removeEventListener('keydown', onKey);
  };
}

export function OwnFieldProperties({
  docId,
  widget,
}: {
  docId: string;
  widget: PdfWidgetAnnoObject;
}) {
  const { t } = useTranslation();
  const canDesign = useCanDesign();
  const facts = useOwnFields(docId);
  const [error, setError] = useState<MessageKey | null>(null);
  // An action picked whose page or address is still to be typed.
  const [draft, setDraft] = useState<ActionChoice | null>(null);
  const f = facts?.find((x) => x.id === widget.id);
  if (!f) return <p className="prop-empty">{t('forms.props.reading')}</p>;
  const disabled = !canDesign;
  const live = (): boolean => documentStore.getState().activeId === docId;
  const change = (props: OwnFieldProps): void => {
    if (!live()) return;
    setError(null);
    holdField(docId, widget);
    void updateOwnField(docId, f, props).then((e) => {
      setError(e ? ERROR_KEYS[e] : null);
    });
  };
  const kindRow = <InfoField label={t('forms.props.type')} value={t(KIND_KEYS[f.kind])} />;
  if (f.kind === 'signature' && f.signed)
    return (
      <div className="annot-props" data-testid="field-properties">
        <p className="prop-summary">{t('forms.props.title')}</p>
        <p className="prop-readonly">{t('forms.signature.certified')}</p>
        <div className="prop-grid">
          {kindRow}
          <InfoField label={t('forms.props.name')} value={f.name} />
        </div>
      </div>
    );
  const action = draft ?? f.action.kind;
  return (
    <form
      className="annot-props"
      data-testid="field-properties"
      aria-label={t('forms.props.title')}
      onSubmit={(e) => {
        e.preventDefault();
      }}
      ref={commitOnEnter}
    >
      <p className="prop-summary">{t('forms.props.title')}</p>
      {disabled ? <p className="prop-readonly">{t('forms.props.denied')}</p> : null}
      {error ? (
        <p className="prop-readonly" role="alert">
          {t(error)}
        </p>
      ) : null}
      <GridSection id="field" title={t('forms.props.section.field')}>
        {kindRow}
        <TextProp
          label={t('forms.props.name')}
          value={f.name}
          disabled={disabled}
          onCommit={(name) => {
            if (name.trim() !== f.name) change({ name });
          }}
        />
        {f.kind === 'button' ? (
          <TextProp
            label={t('forms.props.label')}
            value={f.label}
            disabled={disabled}
            onCommit={(label) => {
              if (label !== f.label) change({ label });
            }}
          />
        ) : null}
        <TextProp
          label={t('forms.props.tooltip')}
          value={f.tooltip}
          disabled={disabled}
          onCommit={(tooltip) => {
            if (tooltip.trim() !== f.tooltip) change({ tooltip });
          }}
        />
        <CheckField
          label={t('forms.props.readOnly')}
          value={f.readOnly}
          disabled={disabled}
          onCommit={(readOnly) => {
            change({ readOnly });
          }}
        />
        <SelectField
          label={t('forms.props.visibility.label')}
          value={f.visibility}
          options={VISIBILITIES.map((v) => ({ value: v, label: t(VISIBILITY_KEYS[v]) }))}
          disabled={disabled}
          onCommit={(visibility) => {
            change({ visibility });
          }}
        />
      </GridSection>
      {f.kind === 'button' ? (
        <GridSection id="action" title={t('forms.props.section.action')}>
          <SelectField
            label={t('forms.props.action.label')}
            value={action}
            options={[
              ...WRITTEN.map((k) => ({ value: k, label: t(ACTION_KEYS[k]) })),
              // A button made elsewhere keeps its action until another is picked.
              ...(WRITTEN.includes(f.action.kind as ButtonAction['kind'])
                ? []
                : [{ value: f.action.kind, label: t(ACTION_KEYS[f.action.kind]) }]),
            ]}
            disabled={disabled}
            onCommit={(kind) => {
              setDraft(null);
              if (kind === f.action.kind) return;
              if (kind === 'none' || kind === 'reset' || kind === 'print') {
                change({ action: { kind } });
                return;
              }
              // A page or an address first: written once it is typed.
              if (kind === 'goto' || kind === 'uri') setDraft(kind);
            }}
          />
          {action === 'goto' ? (
            <TextProp
              label={t('forms.props.action.page')}
              value={f.action.kind === 'goto' ? String(f.action.page + 1) : ''}
              disabled={disabled}
              onCommit={(typed) => {
                void pageOf(docId, typed).then((page) => {
                  if (page === null) {
                    setError(msg('forms.props.action.pageInvalid'));
                    return;
                  }
                  setDraft(null);
                  if (f.action.kind !== 'goto' || f.action.page !== page)
                    change({ action: { kind: 'goto', page } });
                });
              }}
            />
          ) : null}
          {action === 'uri' ? (
            <TextProp
              label={t('forms.props.action.address')}
              value={f.action.kind === 'uri' ? f.action.uri : ''}
              disabled={disabled}
              onCommit={(typed) => {
                const uri = typed.trim();
                if (!isWebLink(uri)) {
                  setError(msg('forms.props.action.addressInvalid'));
                  return;
                }
                setDraft(null);
                if (f.action.kind !== 'uri' || f.action.uri !== uri)
                  change({ action: { kind: 'uri', uri } });
              }}
            />
          ) : null}
        </GridSection>
      ) : null}
      <GridSection id="appearance" title={t('forms.props.section.appearance')}>
        {f.kind === 'button' ? (
          <>
            <SelectField
              label={t('forms.props.font')}
              value={f.caption.font}
              options={FIELD_FONTS.map((x) => ({ value: x, label: t(FONT_KEYS[x]) }))}
              disabled={disabled}
              onCommit={(font) => {
                change({ caption: { ...f.caption, font } });
              }}
            />
            <NumberField
              label={t('forms.props.fontSize')}
              value={f.caption.size}
              unit={t('annotProps.pt')}
              min={MIN_LABEL_SIZE}
              max={MAX_LABEL_SIZE}
              digits={1}
              disabled={disabled}
              onCommit={(size) => {
                change({ caption: { ...f.caption, size } });
              }}
            />
            <ColorField
              label={t('forms.props.textColor')}
              value={f.caption.color}
              disabled={disabled}
              onCommit={(c) => {
                const color = hexOrNone(c);
                if (color) change({ caption: { ...f.caption, color } });
              }}
            />
          </>
        ) : null}
        <ColorField
          label={t('forms.props.fillColor')}
          value={f.look.fill ?? NO_COLOR}
          allowNone
          disabled={disabled}
          onCommit={(c) => {
            change({ look: { ...f.look, fill: hexOrNone(c) } });
          }}
        />
        <ColorField
          label={t('forms.props.borderColor')}
          value={f.look.border ?? NO_COLOR}
          allowNone
          noneLabel={t('forms.props.noBorder')}
          disabled={disabled}
          onCommit={(c) => {
            const border = hexOrNone(c);
            change({
              look: { ...f.look, border, width: border && f.look.width <= 0 ? 1 : f.look.width },
            });
          }}
        />
        <NumberField
          label={t('forms.props.borderWidth')}
          value={f.look.width}
          unit={t('annotProps.pt')}
          min={0}
          max={MAX_BORDER_WIDTH}
          digits={1}
          disabled={disabled || !f.look.border}
          onCommit={(width) => {
            change({ look: { ...f.look, width } });
          }}
        />
        <SelectField
          label={t('forms.props.borderStyle.label')}
          value={f.look.style}
          options={[
            { value: 'flat' as const, label: t('forms.props.borderStyle.flat') },
            { value: 'raised' as const, label: t('forms.props.borderStyle.raised') },
          ]}
          disabled={disabled || !f.look.border}
          onCommit={(style) => {
            change({ look: { ...f.look, style } });
          }}
        />
      </GridSection>
    </form>
  );
}
