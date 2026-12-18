// A form field's box while fields are designed (M6-14): see fieldDesign.tsx.
import { PDF_FORM_FIELD_TYPE, type PdfWidgetAnnoObject } from '@embedpdf/models';
import type { AnnotationRendererProps } from '@embedpdf/plugin-annotation/react';
import { useTranslation } from 'react-i18next';
import { useStore } from 'zustand';
import { useApp } from '../../app/store/appStore';
import { isDesignTool, kindOfType } from './fieldModel';
import { ownFactsStore, useOwnFields } from './ownFacts';
import { isOwnWidget } from './fields';
import { AppearanceImage } from './OwnFieldControl';

const KIND_KEYS = {
  text: 'forms.props.kind.text',
  checkbox: 'forms.props.kind.checkbox',
  radio: 'forms.props.kind.radio',
  list: 'forms.props.kind.list',
  combo: 'forms.props.kind.combo',
  button: 'forms.props.kind.button',
  image: 'forms.props.kind.image',
  signature: 'forms.props.kind.signature',
  date: 'forms.props.kind.date',
} as const;

export function FieldBox({
  widget,
  committed,
  isSelected,
  onClick,
  documentId,
  pageIndex,
  scale,
}: {
  widget: PdfWidgetAnnoObject;
  /** The field as written (not moved or resized yet): its appearance is drawn from it. */
  committed: PdfWidgetAnnoObject;
  isSelected: boolean;
  onClick?: AnnotationRendererProps['onClick'];
  documentId: string;
  pageIndex: number;
  scale: number;
}) {
  const { t } = useTranslation();
  const design = useApp((s) => isDesignTool(s.tool));
  const own = isOwnWidget(widget);
  // Button and Image fields are told apart by what the Work worker reads (M16-09).
  useOwnFields(documentId, design && own);
  const ownKind = useStore(ownFactsStore, (s) =>
    own ? s.facts[documentId]?.find((f) => f.id === widget.id)?.kind : undefined,
  );
  // An empty Signature field shows its name, as other fields do (M16-10).
  const blank = useStore(ownFactsStore, (s) => {
    const f = own ? s.facts[documentId]?.find((x) => x.id === widget.id) : undefined;
    return f?.kind === 'signature' && !f.hasPicture && !f.signed;
  });
  // A Date field is a text field with a date format (M16-10).
  const date = useStore(
    ownFactsStore,
    (s) => !own && !!s.dates[documentId]?.some((d) => d.id === widget.id),
  );
  if (!design) return <></>;
  const kind =
    (date ? 'date' : null) ??
    kindOfType(widget.field.type) ??
    ownKind ??
    (widget.field.type === PDF_FORM_FIELD_TYPE.SIGNATURE
      ? 'signature'
      : widget.field.type === PDF_FORM_FIELD_TYPE.PUSHBUTTON
        ? 'button'
        : null);
  const toggle = kind === 'checkbox' || kind === 'radio';
  return (
    <div
      className="field-design"
      data-field-design={widget.field.name}
      data-kind={kind ?? 'other'}
      data-selected={isSelected || undefined}
      title={kind ? `${widget.field.name} (${t(KIND_KEYS[kind])})` : widget.field.name}
      style={{ pointerEvents: !onClick || isSelected ? 'none' : 'auto' }}
      onPointerDown={onClick}
    >
      {own ? (
        <AppearanceImage
          docId={documentId}
          pageIndex={pageIndex}
          widget={committed}
          scale={scale}
        />
      ) : null}
      {/* A button's own look shows its label; its name is in the tooltip. */}
      {toggle || (own && !blank) ? null : (
        <span className="field-design-name">{widget.field.name}</span>
      )}
    </div>
  );
}
