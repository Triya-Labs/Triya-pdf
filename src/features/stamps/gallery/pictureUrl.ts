// A picture stamp's picture as a URL an `<img>` can show (M16-15): one object
// URL per picture kept in My stamps, for the gallery, the palette and the
// placing ghost. A PDF page shows its small PNG.
import { previewOf, type StampPicture } from '../../../model/stamps/picture';

const urls = new WeakMap<ArrayBuffer, string>();

/** The URL, or null for a PDF page without its small PNG. */
export function pictureUrl(picture: StampPicture): string | null {
  const shown = previewOf(picture);
  if (!shown) return null;
  let url = urls.get(shown.data);
  if (!url) {
    url = URL.createObjectURL(new Blob([shown.data], { type: shown.mime }));
    urls.set(shown.data, url);
  }
  return url;
}
