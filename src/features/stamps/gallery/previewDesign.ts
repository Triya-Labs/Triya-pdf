// What a stamp's preview shows (M16-14): the design with today's live values
// filled in and each blank shown by its name.
import { documentStore } from '../../../app/store/documentStore';
import { format } from '../../../i18n';
import { withStatusLine } from '../../../model/stamps/builtIn';
import type { StampDesign } from '../../../model/stamps/design';
import {
  blanksOf,
  fill,
  liveValues,
  type LiveContext,
  type Values,
} from '../../../model/stamps/values';
import { profileStore } from '../../settings/profile/profileStore';
import { liveContext } from '../my/triyaStamp';

/** The live values a preview shows: the open document's, or today's and the profile's. */
function previewContext(): LiveContext {
  const docId = documentStore.getState().activeId;
  if (docId) return liveContext(docId, documentStore.getState().docs[docId]?.view.page ?? 0);
  const p = profileStore.getState().profile;
  return {
    now: new Date(),
    profile: p ? { name: p.name, initials: p.initials, company: p.company } : null,
    file: '',
    sheet: { number: '', title: '' },
    docNo: '',
    rev: '',
  };
}

/** The design as a preview draws it: live values filled, each blank shown by its name. */
export function previewDesign(design: StampDesign): StampDesign {
  const c = previewContext();
  // A status stamp shows the document's number and revision only when it has them.
  const d = design.status
    ? withStatusLine(design, { docNo: Boolean(c.docNo.trim()), rev: Boolean(c.rev.trim()) })
    : design;
  const v: Values = liveValues(d, c);
  if (d.status) v['date'] = format.date(new Date());
  for (const b of blanksOf(d)) v[b] = b;
  return fill(d, v);
}
