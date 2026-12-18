import type { Page } from '@playwright/test';

/**
 * Prints pictures, as a browser without a PDF viewer does (Firefox and Safari
 * take that route too, ADR-039 Amendment 3), and counts print() calls on the
 * print frame instead of opening a dialog (headless Chromium has none). Call
 * before page.goto: it watches for new iframes.
 */
export async function stubFramePrint(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'pdfViewerEnabled', { get: () => false });
    const w = window as unknown as { printCalls: number };
    w.printCalls = 0;
    new MutationObserver((records) => {
      for (const r of records)
        for (const n of r.addedNodes)
          if (n instanceof HTMLIFrameElement && n.contentWindow)
            n.contentWindow.print = () => {
              w.printCalls++;
            };
    }).observe(document, { childList: true, subtree: true });
  });
}

export const printCalls = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { printCalls: number }).printCalls);
