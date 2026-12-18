// A Date field in the Form layer (M16-10, D-96, ADR-039 Amendment 1, owner
// Q7): a text field whose two marker scripts name a date format, made by
// Triya or elsewhere with a format it can read. A typed date is checked
// against the format when it is committed (Enter, leaving the field) and
// stored as text written in that format; one it can't read is refused with a
// short message. The calendar button (or Alt+Down in the field) opens Triya's
// own keyboard calendar. Triya never runs the field's scripts (rule 4).
import * as Popover from '@radix-ui/react-popover';
import { CalendarLtr16Regular } from '@fluentui/react-icons/svg/calendar-ltr';
import type { FormFieldValue, PdfWidgetAnnoObject } from '@embedpdf/models';
import { useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDate, parseDate, type YMD } from '../../model/formFields/markers';
import type { DateFieldFacts } from '../../model/formFields/own';
import { showStatusToast } from '../snapshot/snapshot';
import { DateCalendar, FOCUSED_DAY } from './DateCalendar';

type Common = Record<string, unknown> & {
  'aria-label': string;
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
  style: CSSProperties & { left: number; top: number; width: number; height: number };
};

/** Ctrl+S and Ctrl+P from the field commit what is typed first (as in any text field). */
const commitsFirst = (e: KeyboardEvent<HTMLElement>): boolean =>
  (e.ctrlKey || e.metaKey) && !e.altKey && ['s', 'p'].includes(e.key.toLowerCase());

export function DateField({
  docId,
  widget: w,
  fact,
  locked,
  common,
  onCommit,
}: {
  docId: string;
  widget: PdfWidgetAnnoObject;
  fact: DateFieldFacts;
  locked: boolean;
  common: Common;
  onCommit: (value: FormFieldValue) => void;
}) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(w.field.value);
  const [focused, setFocused] = useState(false);
  const [open, setOpen] = useState(false);
  // A reloaded widget: its value wins, except over text being typed.
  const [seen, setSeen] = useState(w);
  if (seen !== w) {
    setSeen(w);
    if (!focused) setDraft(w.field.value);
  }
  const { pattern } = fact;

  /** Writes `d` in the field's format and commits it. */
  const put = (d: YMD): void => {
    const text = formatDate(d.y, d.m, d.d, pattern);
    setDraft(text);
    if (!locked && text !== w.field.value) onCommit({ kind: 'text', text });
  };

  /** Commits what is typed; `leaving`: an unreadable date goes back to the stored one. */
  const save = (leaving: boolean): void => {
    const text = draft.trim();
    if (text === '') {
      if (draft !== '') setDraft('');
      if (!locked && w.field.value !== '') onCommit({ kind: 'text', text: '' });
      return;
    }
    const d = parseDate(text, pattern);
    if (d) {
      put(d);
      return;
    }
    if (locked || text === w.field.value) return;
    showStatusToast(docId, t('forms.date.unreadable', { format: pattern }), false);
    if (leaving) setDraft(w.field.value);
  };

  const { style, ...rest } = common;
  // The calendar button sits at the field's right end, as tall as the field.
  const size = Math.min(style.height, Math.max(style.width / 3, 0));
  const label = common['aria-label'];

  return (
    <>
      <input
        {...rest}
        ref={input}
        style={{ ...style, paddingRight: size }}
        className="form-field form-text form-date"
        type="text"
        value={draft}
        readOnly={locked}
        aria-description={locked ? undefined : t('forms.date.hint', { format: pattern })}
        aria-invalid={
          !locked && draft.trim() !== '' && !parseDate(draft, pattern) ? true : undefined
        }
        data-date-format={pattern}
        onChange={(e) => {
          setDraft(e.target.value);
        }}
        onFocus={() => {
          setFocused(true);
        }}
        onBlur={() => {
          setFocused(false);
          save(true);
        }}
        onKeyDown={(e) => {
          if (e.altKey && e.key === 'ArrowDown' && !locked) {
            e.preventDefault();
            setOpen(true);
            return;
          }
          if (e.key === 'Enter' || commitsFirst(e)) save(false);
          common.onKeyDown(e);
        }}
      />
      <Popover.Root open={open} onOpenChange={setOpen} modal>
        <Popover.Trigger asChild>
          <button
            type="button"
            className="form-date-button"
            style={{
              left: style.left + style.width - size,
              top: style.top,
              width: size,
              height: style.height,
            }}
            aria-label={t('forms.date.calendar', { name: label })}
            title={t('forms.date.calendar', { name: label })}
            disabled={locked}
            data-form-control=""
            onKeyDown={common.onKeyDown}
          >
            <CalendarLtr16Regular aria-hidden className="form-date-icon" />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            className="form-calendar"
            role="dialog"
            aria-label={t('forms.date.calendar', { name: label })}
            align="end"
            sideOffset={4}
            collisionPadding={8}
            onOpenAutoFocus={(e) => {
              e.preventDefault();
              const el = e.currentTarget as HTMLElement | null;
              el?.querySelector<HTMLElement>(FOCUSED_DAY)?.focus();
            }}
            onCloseAutoFocus={(e) => {
              // Back to the field, which shows the date picked.
              e.preventDefault();
              input.current?.focus();
            }}
          >
            <DateCalendar
              value={draft.trim() ? parseDate(draft, pattern) : null}
              onPick={(d) => {
                put(d);
                setOpen(false);
              }}
            />
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </>
  );
}
