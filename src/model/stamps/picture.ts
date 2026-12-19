// Picture stamps (M16-15, D-98, plan §15; ADR-039 Amendment 2 decision 7): a
// PNG, a JPG or one page of a PDF kept in My stamps, from a file, the
// clipboard or an area of the open page. The picture is data: its kind is
// read from its first bytes, never from a name or a claimed type, and it is
// placed as Image Stamp always placed pictures. Pure.

export const PICTURE_TYPES = ['png', 'jpeg', 'pdf'] as const;
export type PictureType = (typeof PICTURE_TYPES)[number];

export interface StampPicture {
  type: PictureType;
  data: ArrayBuffer;
  /** The size it is placed at, points. */
  width: number;
  height: number;
  /** A PDF page's small PNG, for previews and the placing ghost. */
  thumb?: ArrayBuffer;
}

/** The largest picture kept (as Image Stamp: 20 MB). */
export const PICTURE_MAX_BYTES = 20 * 1024 * 1024;
/** A picture's placed side at most, points (a stamp, not a page). */
export const PICTURE_MAX_SIDE = 2000;
/** A thumbnail kept at most (a small PNG). */
export const THUMB_MAX_BYTES = 512 * 1024;

export const PICTURE_MIME: Record<PictureType, 'image/png' | 'image/jpeg' | 'application/pdf'> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  pdf: 'application/pdf',
};

const starts = (b: Uint8Array, sig: readonly number[], at = 0): boolean =>
  b.length >= at + sig.length && sig.every((v, i) => b[at + i] === v);

/** What the bytes are, by their signature; null when none of the three. */
export function sniffPicture(bytes: Uint8Array): PictureType | null {
  if (starts(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (starts(bytes, [0xff, 0xd8, 0xff])) return 'jpeg';
  // %PDF- within the first kilobyte, as readers accept it.
  const head = bytes.subarray(0, 1024);
  for (let i = 0; i + 5 <= head.length; i++)
    if (starts(head, [0x25, 0x50, 0x44, 0x46, 0x2d], i)) return 'pdf';
  return null;
}

const side = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(v, PICTURE_MAX_SIDE) : null;

const bytesOf = (v: unknown): Uint8Array | null =>
  v instanceof ArrayBuffer ? new Uint8Array(v) : v instanceof Uint8Array ? v : null;

/** A stored or imported picture checked field by field; null when it is not one. */
export function pictureFrom(v: unknown): StampPicture | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  const bytes = bytesOf(o['data']);
  const width = side(o['width']);
  const height = side(o['height']);
  if (!bytes || !width || !height) return null;
  if (bytes.length === 0 || bytes.length > PICTURE_MAX_BYTES) return null;
  const type = sniffPicture(bytes);
  if (!type || type !== o['type']) return null;
  const out: StampPicture = {
    type,
    data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer,
    width,
    height,
  };
  const thumb = bytesOf(o['thumb']);
  if (thumb && thumb.length <= THUMB_MAX_BYTES && sniffPicture(thumb) === 'png')
    out.thumb = thumb.buffer.slice(
      thumb.byteOffset,
      thumb.byteOffset + thumb.length,
    ) as ArrayBuffer;
  return out;
}

/** A picture as a collection file keeps it: a PDF page's small PNG is made again when read. */
export const withoutThumb = (p: StampPicture): StampPicture => ({
  type: p.type,
  data: p.data,
  width: p.width,
  height: p.height,
});

/** The picture a preview shows: itself, or a PDF page's thumbnail (null: none yet). */
export function previewOf(p: StampPicture): { data: ArrayBuffer; mime: string } | null {
  if (p.type !== 'pdf') return { data: p.data, mime: PICTURE_MIME[p.type] };
  return p.thumb ? { data: p.thumb, mime: 'image/png' } : null;
}

// ------------------------------------------------------------------ base64 (collection files)

const CHUNK = 0x8000;

/** Bytes as base64 (a collection file's picture). */
export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += CHUNK)
    s += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(s);
}

/** Base64 as bytes; null when it is not base64 or longer than `max` bytes. */
export function fromBase64(text: string, max: number): Uint8Array | null {
  if (text.length > Math.ceil(max / 3) * 4 + 4) return null;
  let s: string;
  try {
    s = atob(text);
  } catch {
    return null;
  }
  if (s.length > max) return null;
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
