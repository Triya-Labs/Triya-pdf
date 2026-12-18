// Hide all comments (M16-06, D-95, ADR-039): what the switch hides, which tools
// show the comments again (Q5), and that the switch is per document and goes
// with a closed document.
import { PdfAnnotationSubtype as S } from '@embedpdf/models';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  commentsHidden,
  forgetClosed,
  hideAllStore,
  isHideable,
  makesComments,
  setCommentsHidden,
  showForWork,
} from '../../src/features/annotate/hideAll/hideAll';

describe('what Hide all comments hides', () => {
  it('hides what the Comments pane lists, measurements and stamps included', () => {
    for (const type of [S.TEXT, S.FREETEXT, S.SQUARE, S.LINE, S.POLYGON, S.INK, S.STAMP])
      expect(isHideable({ type }), String(type)).toBe(true);
  });

  it('keeps form fields, links and redaction marks', () => {
    for (const type of [S.WIDGET, S.LINK, S.REDACT])
      expect(isHideable({ type }), String(type)).toBe(false);
  });
});

describe('tools that show hidden comments again (Q5)', () => {
  it('a comment, stamp, signature or measure tool does', () => {
    for (const tool of [
      'highlight',
      'textComment',
      'square',
      'dynamicStamp',
      'signatureInk',
      'attachFile',
      'measureLength',
      'measureCount',
    ])
      expect(makesComments(tool), tool).toBe(true);
  });

  it('pointer, link, scale, form field and redaction tools do not', () => {
    for (const tool of [
      'select',
      'hand',
      'snapshot',
      'link',
      'calibrate',
      'scaleViewport',
      'formTextField',
      'selectFields',
      'redactArea',
    ])
      expect(makesComments(tool), tool).toBe(false);
  });
});

describe('the switch', () => {
  beforeEach(() => {
    hideAllStore.setState({ hidden: {}, note: null });
  });

  it('belongs to one document', () => {
    setCommentsHidden('a', true);
    expect(commentsHidden('a')).toBe(true);
    expect(commentsHidden('b')).toBe(false);
  });

  it('work shows them again once, with the note', () => {
    setCommentsHidden('a', true);
    expect(showForWork('a')).toBe(true);
    expect(commentsHidden('a')).toBe(false);
    expect(hideAllStore.getState().note?.docId).toBe('a');
    // Already shown: nothing to say.
    expect(showForWork('a')).toBe(false);
    // Hiding again takes the note away.
    setCommentsHidden('a', true);
    expect(hideAllStore.getState().note).toBeNull();
  });

  it('is forgotten when the document closes, so reopening shows everything', () => {
    setCommentsHidden('a', true);
    setCommentsHidden('b', true);
    forgetClosed({ b: {} });
    expect(hideAllStore.getState().hidden).toEqual({ b: true });
  });
});
