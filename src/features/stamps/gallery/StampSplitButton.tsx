// Comment's and Home's Stamp button (M16-14, D-98, plan §14): a split button.
// The main part turns the Stamp tool on with the stamp used last (Standard ›
// Approved the first time); its arrow opens the gallery (StampGallery). Two
// toolbar stops, each with its own accessible name.
import { ChevronDown12Regular } from '@fluentui/react-icons/svg/chevron-down';
import * as Popover from '@radix-ui/react-popover';
import { forwardRef, useEffect, useState, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import type { CommandDef } from '../../../app/commands';
import { runCommand } from '../../../app/commands/dispatch';
import { useCommandState } from '../../../app/commands/useCommandState';
import { RibbonButton } from '../../../app/ribbon/RibbonButton';
import { loadMyStamps, openMaker } from '../my/myStampsStore';
import { pickMyStamp } from '../my/triyaStamp';
import { loadSchemes } from '../schemes/schemeStore';
import { openPalette } from './galleryStore';
import { StampGallery } from './StampGallery';

export interface StampSplitButtonProps {
  command: CommandDef;
  large: boolean;
  mainRef: Ref<HTMLButtonElement>;
  arrowRef: Ref<HTMLButtonElement>;
  mainTabIndex: number;
  arrowTabIndex: number;
}

export function StampSplitButton({
  command,
  large,
  mainRef,
  arrowRef,
  mainTabIndex,
  arrowTabIndex,
}: StampSplitButtonProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const enabled = useCommandState(command.id).enabled;
  useEffect(() => {
    if (!open) return;
    void loadMyStamps();
    void loadSchemes();
  }, [open]);
  const label = t('stamps.gallery.arrow');
  return (
    <span className="ribbon-split" data-split={command.id}>
      <RibbonButton ref={mainRef} command={command} large={large} tabIndex={mainTabIndex} />
      <Popover.Root
        open={open}
        onOpenChange={(o) => {
          setOpen(o && enabled);
        }}
      >
        <Popover.Trigger asChild>
          <GalleryArrow ref={arrowRef} label={label} tabIndex={arrowTabIndex} disabled={!enabled} />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            className="stamp-gallery-popover"
            align="start"
            sideOffset={4}
            collisionPadding={8}
            aria-label={label}
          >
            <StampGallery
              onPick={(key) => {
                setOpen(false);
                pickMyStamp(key);
              }}
              onNewStamp={() => {
                setOpen(false);
                openMaker({ mode: 'new' });
              }}
              onPalette={() => {
                setOpen(false);
                openPalette();
              }}
              onPages={() => {
                setOpen(false);
                void runCommand(PLACE_ON_PAGES);
              }}
            />
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </span>
  );
}

const PLACE_ON_PAGES = 'comment.placeOnPages';

const GalleryArrow = forwardRef<
  HTMLButtonElement,
  { label: string; tabIndex: number; disabled: boolean }
>(function GalleryArrow({ label, tabIndex, disabled, ...rest }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      className="ribbon-split-arrow ui-focusable"
      data-stamp-gallery=""
      tabIndex={tabIndex}
      aria-label={label}
      title={label}
      aria-disabled={disabled || undefined}
      // Radix's trigger props (aria-haspopup, aria-expanded, handlers) come through `rest`.
      {...rest}
    >
      <ChevronDown12Regular aria-hidden className="ribbon-split-chevron" />
    </button>
  );
});
