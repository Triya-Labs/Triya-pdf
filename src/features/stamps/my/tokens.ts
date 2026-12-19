// The live values' names in the UI (M16-13, D-98): the maker's Insert Value
// menu, the Properties pane's stamp values.
import { msg, type MessageKey } from '../../../i18n';
import type { LiveToken } from '../../../model/stamps/values';

export const TOKEN_LABELS: Record<LiveToken, MessageKey> = {
  date: msg('stamps.token.date'),
  time: msg('stamps.token.time'),
  name: msg('stamps.token.name'),
  initials: msg('stamps.token.initials'),
  company: msg('stamps.token.company'),
  file: msg('stamps.token.file'),
  sheet: msg('stamps.token.sheet'),
  sheetName: msg('stamps.token.sheetName'),
  docNo: msg('stamps.token.docNo'),
  rev: msg('stamps.token.rev'),
};
