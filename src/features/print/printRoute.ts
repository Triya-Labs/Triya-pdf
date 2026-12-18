// How each browser prints the sheets (D-97, ADR-039 Amendment 3 decision 4):
// one table, so a failed check on the final hand check moves a browser to
// pictures in one line. Chrome and Edge print the sheet PDF through their own
// PDF viewer in a hidden frame (vector; Edge's new viewer engine is confirmed
// on the final hand check). Firefox's viewer prints 150 dpi pictures on the
// first page's paper only, so it gets our pictures at the chosen quality;
// Safari and other browsers are untested and get pictures too.

export type BrowserKind = 'chromium' | 'edge' | 'firefox' | 'safari' | 'other';
export type Route = 'viewer' | 'pictures';
/** Why sheets print as pictures (null: through the viewer). */
export type PicturesWhy = 'asImage' | 'quality' | 'browser';

export const ROUTES: Record<BrowserKind, Route> = {
  chromium: 'viewer',
  edge: 'viewer',
  firefox: 'pictures',
  safari: 'pictures',
  other: 'pictures',
};

export function browserOf(userAgent: string): BrowserKind {
  if (/\bEdg\//.test(userAgent)) return 'edge';
  if (/\bFirefox\//.test(userAgent)) return 'firefox';
  if (/\b(Chrome|Chromium)\//.test(userAgent)) return 'chromium';
  if (/\bSafari\//.test(userAgent)) return 'safari';
  return 'other';
}

/**
 * The route for a print. The document's own restriction comes first (rule 9:
 * a document that allows only low-quality printing prints pictures at
 * standard quality in every browser); then Print as image; then the browser.
 */
export function routeFor(o: {
  browser: BrowserKind;
  /** `navigator.pdfViewerEnabled`. */
  pdfViewer: boolean;
  asImage: boolean;
  highQualityAllowed: boolean;
}): { route: Route; why: PicturesWhy | null } {
  if (!o.highQualityAllowed) return { route: 'pictures', why: 'quality' };
  if (o.asImage) return { route: 'pictures', why: 'asImage' };
  if (ROUTES[o.browser] !== 'viewer' || !o.pdfViewer) return { route: 'pictures', why: 'browser' };
  return { route: 'viewer', why: null };
}
