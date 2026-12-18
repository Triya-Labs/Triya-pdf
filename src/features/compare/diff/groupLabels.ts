// Group nearby's wording (M16-07, Q25): the list's choices and the short
// form the summary page, the register and presets use.
import { msg, type MessageKey } from '../../../i18n';
import type { Grouping } from '../../../model/compare/detect/entries';

export const GROUP_LABEL: Record<Grouping, MessageKey> = {
  none: msg('compare.diff.group_none'),
  tight: msg('compare.diff.group_tight'),
  normal: msg('compare.diff.group_normal'),
  wide: msg('compare.diff.group_wide'),
};

export const GROUP_SHORT: Record<Grouping, MessageKey> = {
  none: msg('compare.diff.groupShort_none'),
  tight: msg('compare.diff.groupShort_tight'),
  normal: msg('compare.diff.groupShort_normal'),
  wide: msg('compare.diff.groupShort_wide'),
};
