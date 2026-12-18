// The picture print document (M2-15, ADR-013 finding 6; sized in points by
// M16-08, ADR-039 Amendment 3): sheet pictures in a hidden same-origin
// about:blank iframe, printed with its own print(). No CSP change (blob:
// images are allowed). Images are awaited with `load`, never decode() (which
// rejects for large images in a hidden frame).
//
// Each sheet names its paper with its own `@page` rule in points. 1.2.0 sized
// pages in viewport units, which follow the first paper only: a landscape
// sheet after a portrait one spilled onto a third paper (spike S39).

const FRAME_CLASS = 'print-frame';

/** A sheet drawn as pictures: PNG bands, top to bottom, and its size in points. */
export interface PictureSheet {
  bands: Blob[];
  width: number;
  height: number;
}

let current: { frame: HTMLIFrameElement; urls: string[] } | null = null;

/** Removes the last print document and frees its images. */
export function disposePrintFrame(): void {
  if (!current) return;
  current.frame.remove();
  for (const u of current.urls) URL.revokeObjectURL(u);
  current = null;
}

const pt = (n: number): string => `${String(Math.round(n * 100) / 100)}pt`;

/** The print document's CSS: one named page per sheet size. */
export function printCss(sizes: readonly { width: number; height: number }[]): string {
  const rules = sizes.map(
    (s, i) =>
      `@page s${String(i)} { size: ${pt(s.width)} ${pt(s.height)}; margin: 0; }\n` +
      `.sheet.s${String(i)} { page: s${String(i)}; width: ${pt(s.width)}; height: ${pt(s.height)}; }`,
  );
  return [
    '@page { margin: 0; }',
    'html, body { margin: 0; padding: 0; background: #fff; }',
    '.sheet { overflow: hidden; break-after: page; break-inside: avoid; }',
    '.sheet:last-child { break-after: auto; }',
    '.sheet img { display: block; width: 100%; height: auto; }',
    ...rules,
  ].join('\n');
}

/** Builds the print document for `sheets` and resolves once every image has loaded. */
export async function buildPrintFrame(
  sheets: readonly PictureSheet[],
  signal: AbortSignal,
): Promise<HTMLIFrameElement> {
  disposePrintFrame();
  const frame = document.createElement('iframe');
  frame.className = FRAME_CLASS;
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  document.body.append(frame);
  const urls: string[] = [];
  current = { frame, urls };
  const doc = frame.contentDocument;
  if (!doc) throw new Error('no print document');
  const sizes: { width: number; height: number }[] = [];
  const sizeIndex = (w: number, h: number): number => {
    const i = sizes.findIndex((s) => Math.abs(s.width - w) < 0.01 && Math.abs(s.height - h) < 0.01);
    if (i >= 0) return i;
    sizes.push({ width: w, height: h });
    return sizes.length - 1;
  };
  const images: HTMLImageElement[] = [];
  for (const s of sheets) {
    const sheet = doc.createElement('div');
    sheet.className = `sheet s${String(sizeIndex(s.width, s.height))}`;
    for (const b of s.bands) {
      const img = doc.createElement('img');
      const url = URL.createObjectURL(b);
      urls.push(url);
      img.alt = '';
      img.src = url;
      sheet.append(img);
      images.push(img);
    }
    doc.body.append(sheet);
  }
  const style = doc.createElement('style');
  style.textContent = printCss(sizes);
  doc.head.append(style);
  await Promise.all(
    images.map(
      (img) =>
        new Promise<void>((resolve, reject) => {
          if (img.complete && img.naturalWidth > 0) resolve();
          img.addEventListener('load', () => {
            resolve();
          });
          img.addEventListener('error', () => {
            reject(new Error('print image'));
          });
        }),
    ),
  );
  if (signal.aborted) {
    disposePrintFrame();
    throw new DOMException('cancelled', 'AbortError');
  }
  return frame;
}

/**
 * Opens the browser's print dialog for the frame (the one main-thread wait
 * rule 1 allows, ADR-001 B4). The frame is kept until printing ends.
 */
export function printFrame(frame: HTMLIFrameElement): void {
  const win = frame.contentWindow;
  if (!win) return;
  win.addEventListener('afterprint', disposePrintFrame, { once: true });
  win.focus();
  win.print();
}
