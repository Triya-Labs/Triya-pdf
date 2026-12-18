// Button, Image and Signature fields over the page (M16-09, D-96, ADR-039
// Amendment 1). Page tiles are drawn without form fields, and these widgets
// have no HTML control of their own, so in 1.2.0 they were invisible (spike
// S37 finding). Here each one shows its own appearance (/AP /N), drawn by the
// Render worker as an image and drawn again when the field changes.
//
// Outside the design tools a Button runs its action, an Image field picks a
// picture and a Signature field opens Sign Document for it (M16-10,
// ownFields.ts); a click never reaches PDFium. A field signed with a
// certificate is shown only, as the Signatures pane lists it.
import {
  PdfAnnotationSubtype,
  type PdfAnnotationObject,
  type PdfWidgetAnnoObject,
} from '@embedpdf/models';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useStore } from 'zustand';
import type { OwnFieldFacts } from '../../model/formFields/own';
import { hostStore, renderEngine } from '../view/host';
import { ownFactsStore } from './ownFacts';
import {
  buttonBlocked,
  choosePicture,
  openSignField,
  pictureBlocked,
  runButton,
  signatureBlocked,
} from './ownFields';

/** The scale an appearance is drawn at: a power of two at or above the screen's, at most 8. */
const drawScale = (scale: number): number =>
  Math.min(8, Math.max(0.5, 2 ** Math.ceil(Math.log2(Math.max(0.01, scale * devicePixelRatio)))));

/**
 * The widget's appearance as an image filling its box. Drawn again when the
 * document's fields change (`ownFactsStore` version), its size changes, or
 * the zoom crosses a power of two. `widget` is the field as the Render worker
 * has it (while a box is dragged, the image stretches with it).
 */
export function AppearanceImage({
  docId,
  pageIndex,
  widget,
  scale,
}: {
  docId: string;
  pageIndex: number;
  widget: Pick<PdfWidgetAnnoObject, 'id' | 'rect'>;
  scale: number;
}) {
  const version = useStore(ownFactsStore, (s) => s.version[docId] ?? 0);
  const [url, setUrl] = useState<string | null>(null);
  const { width, height } = widget.rect.size;
  const factor = drawScale(scale);
  const { id } = widget;
  // A move doesn't change the look: drawn again after it is written (the version).
  const origin = useRef(widget.rect.origin);
  useEffect(() => {
    origin.current = widget.rect.origin;
  });
  useEffect(() => {
    const { x, y } = origin.current;
    const doc = hostStore.getState().registry?.getStore().getState().core.documents[
      docId
    ]?.document;
    const page = doc?.pages[pageIndex];
    if (!doc || !page || width <= 0 || height <= 0) return;
    let live = true;
    let made: string | null = null;
    const annotation = {
      id,
      type: PdfAnnotationSubtype.WIDGET,
      pageIndex,
      rect: { origin: { x, y }, size: { width, height } },
    } as unknown as PdfAnnotationObject;
    renderEngine()
      .engine.renderPageAnnotation(doc, page, annotation, { scaleFactor: factor, dpr: 1 })
      .wait(
        (blob) => {
          if (!live) return;
          made = URL.createObjectURL(blob);
          setUrl(made);
        },
        () => {
          if (live) setUrl(null);
        },
      );
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [docId, pageIndex, id, width, height, factor, version]);
  return url ? <img className="form-own-look" src={url} alt="" draggable={false} /> : null;
}

type Common = Record<string, unknown> & { title?: string; 'aria-label'?: string };

/** One Button, Image or Signature field in the Form layer (not while designing). */
export function OwnFieldControl({
  docId,
  pageIndex,
  scale,
  widget,
  fact,
  common,
}: {
  docId: string;
  pageIndex: number;
  scale: number;
  widget: PdfWidgetAnnoObject;
  fact: OwnFieldFacts | undefined;
  common: Common;
}) {
  const { t } = useTranslation();
  const look = (
    <AppearanceImage docId={docId} pageIndex={pageIndex} widget={widget} scale={scale} />
  );
  const style = common['style'] as object | undefined;
  // Not read yet, or signed with a certificate: shown, not clicked.
  if (!fact || (fact.kind === 'signature' && fact.signed))
    return (
      <div className="form-own form-own-static" style={style} aria-hidden="true">
        {look}
      </div>
    );
  // The tooltip, else what the button says on its face, else the field's name.
  const label = fact.tooltip || (fact.kind === 'button' && fact.label) || fact.name;
  const blocked =
    fact.kind === 'image'
      ? pictureBlocked(docId, fact)
      : fact.kind === 'signature'
        ? signatureBlocked(docId, fact)
        : buttonBlocked(docId, fact);
  const title = blocked ? `${label} — ${t(blocked)}` : label;
  const hint = blocked
    ? undefined
    : fact.kind === 'image'
      ? t('forms.image.clickToChoose')
      : fact.kind === 'signature'
        ? fact.hasPicture
          ? t('forms.signature.clickToSignAgain')
          : t('forms.signature.clickToSign')
        : undefined;
  return (
    <button
      {...common}
      type="button"
      aria-label={label}
      title={title}
      className={`form-field form-own form-${fact.kind}`}
      aria-disabled={blocked ? true : undefined}
      aria-description={blocked ? undefined : hint}
      data-own-field={fact.id}
      data-own-kind={fact.kind}
      data-picture={fact.kind === 'button' ? undefined : String(fact.hasPicture)}
      onClick={() => {
        if (fact.kind === 'image') void choosePicture(docId, fact);
        else if (fact.kind === 'signature') openSignField(docId, fact);
        else runButton(docId, fact);
      }}
    >
      {look}
    </button>
  );
}
