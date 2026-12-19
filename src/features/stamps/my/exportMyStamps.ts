// My stamps saved as a collection file (M16-13, D-98, plan Q20;
// docs/formats/triya-stamps-v1.md): every stamp's name and design, never the
// blanks' answers. Offered before "Clear all local data" deletes them. The
// file is written by the Work worker (pictures as base64; rule 1), as the
// Stamps Palette's Export does (M16-15).
import { recordError } from '../../../app/diagnostics';
import { t } from '../../../i18n';
import { collectionFileName } from '../../../model/stamps/myStamps';
import { withoutThumb } from '../../../model/stamps/picture';
import { downloadBytes } from '../../../storage/fileAccess';
import { workClient } from '../../view/host';
import { loadMyStamps, myStampsStore } from './myStampsStore';

/** Saves My stamps as `My stamps.triya-stamps.json` (a download); false when there were none. */
export async function exportMyStamps(): Promise<boolean> {
  try {
    await loadMyStamps();
    const { list } = myStampsStore.getState();
    if (list.length === 0) return false;
    const name = t('stamps.my.collectionName');
    const { data } = await workClient().run('stampCollectionBuild', {
      name,
      stamps: list.map((s) =>
        s.picture
          ? { name: s.name, picture: withoutThumb(s.picture) }
          : { name: s.name, design: s.design },
      ),
    }).promise;
    downloadBytes(new Blob([data], { type: 'application/json' }), collectionFileName(name));
    return true;
  } catch (err) {
    recordError('stamps.export', err);
    return false;
  }
}
