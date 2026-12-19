// My stamps saved as a collection file (M16-13, D-98, plan Q20;
// docs/formats/triya-stamps-v1.md): every stamp's name and design, never the
// blanks' answers. Offered before "Clear all local data" deletes them; the
// Stamps Palette's Export and Import come with M16-15.
import { recordError } from '../../../app/diagnostics';
import { t } from '../../../i18n';
import { collectionFileName, collectionText } from '../../../model/stamps/myStamps';
import { downloadBytes } from '../../../storage/fileAccess';
import { loadMyStamps, myStampsStore } from './myStampsStore';

/** Saves My stamps as `My stamps.triya-stamps.json` (a download); false when there were none. */
export async function exportMyStamps(): Promise<boolean> {
  try {
    await loadMyStamps();
    const { list } = myStampsStore.getState();
    if (list.length === 0) return false;
    const name = t('stamps.my.collectionName');
    const text = collectionText(name, list, new Date());
    downloadBytes(new Blob([text], { type: 'application/json' }), collectionFileName(name));
    return true;
  } catch (err) {
    recordError('stamps.export', err);
    return false;
  }
}
