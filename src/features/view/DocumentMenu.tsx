// The document's right-click menus (M6-02, ADR-021 D-38 a): one on a comment
// on the page, one on the page background, and one on selected text (M11-08·O1). Right click, Shift+F10 or the Menu
// key opens them; Esc closes and focus returns to the document. Every item is
// a command (same handler and disabled reason as the ribbon and keys); Paste
// from either menu puts the comments at the pointer.
import { useEffect, useRef, useState, type MouseEvent, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { PagePoint } from '../../app/commands/dispatch';
import { isEditable } from '../../app/keys/useShortcuts';
import { msg, type MessageKey } from '../../i18n';
import { ContextMenu, type ContextMenuEntry } from '../../ui/components';
import { setMenuField } from '../forms/ownFields';
import { TextEditMenu } from '../annotate/TextEditMenu';
import { textMenuFromEvent } from '../annotate/textMenu';
import { selectedTextMenu, snippetOf } from '../select/selectedText';
import { onTextSelectionAt, selectedQuery, textSelectionOf } from '../select/textSelection';
import { imageAt } from '../pageImage/pageImage';
import { pointFromRightClick } from '../measure/pointEdit';
import {
  commentMenu,
  IMAGE_ITEMS,
  keyboardAnchor,
  onSelectedComment,
  openers,
  PAGE_MENU,
  selectedComments,
} from './documentMenus';
import { pagePointAt, viewOf } from './pagePoint';

type MenuKind = 'comment' | 'page' | 'text' | 'field';

const MENU_LABEL = {
  comment: msg('contextMenu.comment'),
  page: msg('contextMenu.page'),
  text: msg('contextMenu.text'),
  field: msg('contextMenu.field'),
} as const satisfies Record<MenuKind, MessageKey>;

/** An Image field's menu (M16-09) and a Signature field's (M16-10). */
const FIELD_MENUS: Record<'image' | 'signature', readonly ContextMenuEntry[]> = {
  image: [
    { kind: 'command', id: 'form.chooseImage' },
    { kind: 'command', id: 'form.clearImage' },
  ],
  signature: [
    { kind: 'command', id: 'form.signField' },
    { kind: 'command', id: 'form.clearSignature' },
  ],
};

/** The Image or Signature field a right click (or the keys, from the focused field) is on. */
function ownFieldOf(
  e: MouseEvent<HTMLDivElement>,
): { id: string; kind: keyof typeof FIELD_MENUS } | null {
  const from = e.nativeEvent.isTrusted ? (e.target as Element | null) : document.activeElement;
  const el = from?.closest<HTMLElement>('[data-own-kind="image"], [data-own-kind="signature"]');
  const id = el?.dataset['ownField'];
  const kind = el?.dataset['ownKind'];
  return id && (kind === 'image' || kind === 'signature') ? { id, kind } : null;
}

/** A keyboard open can be followed by the browser's own `contextmenu`: ignored this long. */
const KEYBOARD_ECHO_MS = 500;

export function DocumentMenu({
  documentId,
  children,
}: {
  documentId: string;
  children: ReactElement;
}) {
  const { t } = useTranslation();
  const area = useRef<HTMLDivElement>(null);
  const echoUntil = useRef(0);
  const [target, setTarget] = useState<{ kind: MenuKind; at: PagePoint | null }>({
    kind: 'page',
    at: null,
  });
  // Which field's menu (M16-10): an Image field's or a Signature field's.
  const [fieldKind, setFieldKind] = useState<keyof typeof FIELD_MENUS>('image');
  // The page menu's open is on a picture of the page content (M11-08·O6), and which open it is.
  const [onImage, setOnImage] = useState(false);
  const probing = useRef(0);
  // The selected-text menu's quote of the text ('' until read), and which open it is for.
  const [snippet, setSnippet] = useState('');
  const reading = useRef(0);

  // A right press on selected text keeps it (M11-08·O1): the page's own
  // handlers (text selection, comments) would clear it before the menu opens.
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const onDown = (e: PointerEvent): void => {
      if (e.button === 2 && onTextSelectionAt(documentId, e.clientX, e.clientY))
        e.stopPropagation();
    };
    el.addEventListener('pointerdown', onDown, true);
    return () => {
      el.removeEventListener('pointerdown', onDown, true);
    };
  }, [documentId]);

  useEffect(() => {
    const open = (): void => {
      const el = area.current;
      const p = keyboardAnchor(documentId);
      if (!el || !p) return;
      el.dispatchEvent(
        new window.MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: p.x,
          clientY: p.y,
          button: 2,
        }),
      );
      echoUntil.current = performance.now() + KEYBOARD_ECHO_MS;
    };
    openers.set(documentId, open);
    return () => {
      if (openers.get(documentId) === open) openers.delete(documentId);
    };
  }, [documentId]);

  // Before Radix opens the menu (bubble phase): which menu, and where.
  const onContextMenuCapture = (e: MouseEvent<HTMLDivElement>): void => {
    if (e.nativeEvent.isTrusted && performance.now() < echoUntil.current) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    // A text comment being edited: the text menu (M7-05, B10).
    if (textMenuFromEvent(e.nativeEvent)) return;
    // An Image or Signature field: its own menu (M16-09, M16-10).
    const field = ownFieldOf(e);
    setMenuField(documentId, field?.id ?? null);
    if (field) {
      setFieldKind(field.kind);
      setTarget({ kind: 'field', at: pagePointAt(documentId, e.clientX, e.clientY) });
      return;
    }
    // A form field keeps the browser's menu (cut/copy/paste text).
    if (isEditable(e.target as Element)) {
      e.stopPropagation();
      return;
    }
    const at = pagePointAt(documentId, e.clientX, e.clientY);
    // A right-click on the selected measurement's edge adds a point, on a
    // point removes it (M14-04, Q24); the keys still open the comment menu.
    if (e.nativeEvent.isTrusted && pointFromRightClick(documentId, at)) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    // On selected text, or from the keys while text is selected: the text menu.
    const onText = e.nativeEvent.isTrusted
      ? onTextSelectionAt(documentId, e.clientX, e.clientY)
      : textSelectionOf(documentId).length > 0;
    if (onText) {
      setTarget({ kind: 'text', at });
      setSnippet('');
      const read = ++reading.current;
      void selectedQuery(documentId).then((q) => {
        if (read === reading.current) setSnippet(q ? snippetOf(q) : '');
      });
      return;
    }
    const kind = at && onSelectedComment(at, selectedComments(documentId)) ? 'comment' : 'page';
    setTarget({ kind, at });
    // On a picture: Copy Image and Save Image As… join the page menu once the
    // Render worker has looked (a few milliseconds).
    const probe = ++probing.current;
    setOnImage(false);
    if (kind === 'page' && at)
      void imageAt(at).then((hit) => {
        if (hit && probe === probing.current) setOnImage(true);
      });
  };

  // Back to the document unless an item moved focus on purpose (a dialog, the reply box).
  const onCloseAutoFocus = (e: Event): void => {
    e.preventDefault();
    const active = document.activeElement;
    if (!active || active === document.body) viewOf(documentId)?.focus({ preventScroll: true });
  };

  return (
    <>
      <ContextMenu
        label={t(MENU_LABEL[target.kind])}
        entries={
          target.kind === 'text'
            ? selectedTextMenu(snippet)
            : target.kind === 'field'
              ? FIELD_MENUS[fieldKind]
              : target.kind === 'comment'
                ? commentMenu(documentId)
                : onImage
                  ? [...IMAGE_ITEMS, ...PAGE_MENU]
                  : PAGE_MENU
        }
        {...(target.at ? { args: { at: target.at } } : {})}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <div ref={area} className="document-menu-area" onContextMenuCapture={onContextMenuCapture}>
          {children}
        </div>
      </ContextMenu>
      <TextEditMenu documentId={documentId} />
    </>
  );
}
