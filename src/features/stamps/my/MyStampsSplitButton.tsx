// Comment › Stamp's My Stamps button (M16-13, D-98): the main part turns the
// tool on with the stamp used last (the maker opens when there is none); its
// arrow lists My stamps (each places it), New Stamp…, and Edit and Delete for
// each. Two toolbar stops, each with its own accessible name. M16-14 folds it
// into the Stamp button's gallery.
import { ChevronDown12Regular } from '@fluentui/react-icons/svg/chevron-down';
import { forwardRef, useEffect, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import type { CommandDef } from '../../../app/commands';
import { RibbonButton } from '../../../app/ribbon/RibbonButton';
import { DropdownMenu, type MenuEntry } from '../../../ui/components';
import { loadMyStamps, myStampsStore, openMaker, useMyStamps } from './myStampsStore';
import { pickMyStamp } from './triyaStamp';

export interface MyStampsSplitButtonProps {
  command: CommandDef;
  large: boolean;
  mainRef: Ref<HTMLButtonElement>;
  arrowRef: Ref<HTMLButtonElement>;
  mainTabIndex: number;
  arrowTabIndex: number;
}

export function MyStampsSplitButton({
  command,
  large,
  mainRef,
  arrowRef,
  mainTabIndex,
  arrowTabIndex,
}: MyStampsSplitButtonProps) {
  const { t } = useTranslation();
  const list = useMyStamps((s) => s.list);
  const current = useMyStamps((s) => s.current);
  useEffect(() => {
    void loadMyStamps();
  }, []);
  const label = t('stamps.my.menu');
  const entries: MenuEntry[] = [
    ...(list.length
      ? list.map((s): MenuEntry => ({
          id: `place-${s.id}`,
          label: s.name,
          ...(s.id === current ? { description: t('stamps.my.current') } : {}),
          onSelect: () => {
            pickMyStamp(s.id);
          },
        }))
      : [{ id: 'none', label: t('stamps.my.none'), disabled: true, onSelect: () => undefined }]),
    { kind: 'separator', id: 'sep' },
    {
      id: 'new',
      label: t('stamps.my.newStamp'),
      onSelect: () => {
        openMaker({ mode: 'new' });
      },
    },
    ...(list.length
      ? ([
          {
            kind: 'submenu',
            id: 'edit',
            label: t('stamps.my.edit'),
            entries: list.map((s) => ({
              id: `edit-${s.id}`,
              label: s.name,
              onSelect: () => {
                openMaker({ mode: 'edit', id: s.id });
              },
            })),
          },
          {
            kind: 'submenu',
            id: 'delete',
            label: t('stamps.my.delete'),
            entries: list.map((s) => ({
              id: `delete-${s.id}`,
              label: s.name,
              onSelect: () => {
                myStampsStore.setState({ deleting: s.id });
              },
            })),
          },
        ] satisfies MenuEntry[])
      : []),
  ];
  return (
    <span className="ribbon-split" data-split={command.id}>
      <RibbonButton ref={mainRef} command={command} large={large} tabIndex={mainTabIndex} />
      <DropdownMenu
        trigger={
          <StampsArrow
            ref={arrowRef}
            label={t('ui.splitButton.more', { label })}
            tabIndex={arrowTabIndex}
          />
        }
        entries={entries}
      />
    </span>
  );
}

const StampsArrow = forwardRef<HTMLButtonElement, { label: string; tabIndex: number }>(
  function StampsArrow({ label, tabIndex, ...rest }, ref) {
    return (
      <button
        ref={ref}
        type="button"
        className="ribbon-split-arrow ui-focusable"
        data-my-stamps-menu=""
        tabIndex={tabIndex}
        aria-label={label}
        title={label}
        // Radix's trigger props (aria-haspopup, aria-expanded, handlers) come through `rest`.
        {...rest}
      >
        <ChevronDown12Regular aria-hidden className="ribbon-split-chevron" />
      </button>
    );
  },
);
