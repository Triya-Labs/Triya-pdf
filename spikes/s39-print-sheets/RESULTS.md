# Spike S39 — Print sheets (M16-04)

Task M16-04 of [docs/plan/M16.md](../../docs/plan/M16.md) §4 (D-97; ADR-039). Input for
**ADR-039 Amendment 3**. No feature code: the spike lives in `spikes/s39-print-sheets/` and reuses
the app's print-ready flatten, layer patch, object layer, `prunePrintReady`, `renderBand` and the
S34 engine set-up as they are. No owner gate: the saved sheet PDFs are part of the final hand check.

**Verdict: works.** The Work worker builds one **sheet PDF** whose pages are the sheets: each
printed page becomes one form XObject drawn on its sheets with a matrix and a clip. It stays
vector, keeps every font, picture and layer, prints form fields (today's Print with markups on
drops them), keeps an encrypted file's security, and is fast: a 500-page contract at four pages per
sheet in **0.46 s** (125 sheets, 888 kB from 834 kB), an A0 drawing tiled on A4 in **0.11 s**
(25 sheets, 537 kB from 524 kB). **Grayscale route 1** (Luminosity blend group over white) is
exactly gray in PDFium, Poppler and pdf.js and matches the picture route to within 4 levels, so it
is the one we keep. **Preview** is the same builder for one sheet, rendered by PDFium: pixel
identical to the printed sheet in 20 to 90 ms. The **print route** is the browser's PDF viewer in
Chrome and Edge (Edge's new viewer engine is confirmed on the final hand check), and pictures in
Firefox (its viewer prints 150 dpi pictures and one paper size for the whole job).

Run it with `npm run spike:s39 -- --out <dir>` (about 3 minutes, needs qpdf; set `PDFJS_DIR` to a
folder with `pdfjs-dist` 4.x installed to add the pdf.js checks). Numbers below are from
`test-results/s39-node.json`; the browser checks run with
`node --import ./spikes/shared/ts-ext.ts spikes/s39-print-sheets/browser.ts <dir>` and write
`test-results/s39-browser.json`. Tests: `npx vitest run spikes/s39-print-sheets` (18 tests: 15 for
the layout, 3 for the builder).

## Files

| File             | What it is                                                                                                 |
| ---------------- | ---------------------------------------------------------------------------------------------------------- |
| `layout.ts`      | Pure layout, written test-first: paper table, page subsets, Size, Tile and Multiple, matrices and clips    |
| `layout.test.ts` | 15 tests: every mode, turned pages, crop and rotate, regions, the 500-page 4-up and the A0 tile grid       |
| `sheets.ts`      | The builder: flatten by Print what, one form per page, the sheets, grayscale, labels, compact, viewer copy |
| `preview.ts`     | Two preview routes: the builder for one sheet (kept) and PDFium's render with a matrix (dropped)           |
| `session.ts`     | PDFium set-up and the print job as M16-08 will run it                                                      |
| `fixtures.ts`    | Self-made inputs: a 500-page contract with a text field and highlights, an A0 plan with layers and markups |
| `run-node.ts`    | Measurements and checks (PDFium, Poppler, pdf.js, qpdf), samples and pictures                              |
| `browser.ts`     | Chromium under the app's CSP: viewer frames, password prompt, picture route paper sizes                    |
| `s39.test.ts`    | 3 builder tests: 4-up contract with its field, A0 tiled in gray, an encrypted file                         |

## The route

1. **Flatten** (today's print-ready flatten, ADR-013 decision 6) on the print copy: the
   document's bytes with unsaved edits and the layer patch for print (`printOpen`, D-80). Only the
   pages that will print are flattened with `FPDFPage_Flatten(FLAT_PRINT)`, by **Print what**:
   markups on (everything printable), off (form fields only: other annotations are removed first),
   only (markups, no fields). Then one full rewrite; encryption stays. Print permission is checked
   first (rule 9).
2. **Forms and sheets** (our object layer). Each printed page becomes **one form XObject**: its
   content streams (a single plain Flate stream is reused as it is; encrypted files are decrypted
   with the old key and encrypted with the new one), its `/Resources` by reference, its crop box as
   `/BBox`, its `/Group`. PDFium's flatten appends `q 1 0 0 1 0 0 cm /FFTn Do Q`; the builder finds
   that stream and draws it as a second form, so "markups only" is just that form. A form is shared
   by every sheet that shows it: a tiled A0 page is one form drawn on 25 sheets.
   Each sheet is a new page of the paper's size:
   `q <placement> cm <clip> re W n <display-from-user> cm /P1 Do [/M1 Do] Q`, plus cut marks,
   borders and a label in Helvetica. The page tree is replaced by the sheets; the catalog keeps only
   `/Type`, `/Pages`, `/OCProperties`, `/Lang` and `/OutputIntents`.
3. **Compact.** PDFium writes the file once more (one xref section, encryption kept), and
   `prunePrintReady` drops everything nothing reaches: old pages, annotations, `/AcroForm`.

The sheet PDF drops bookmarks, links, page labels and the structure tree: it is for paper. Save as
PDF writes this same file (rule 7: a new file, never the original).

## The layout (pure code)

Coordinates are the **displayed page**: the crop box with `/Rotate` applied, y up. A region (current
view, selected area) is given in the viewer's top-left space and becomes a clip. Each placement has
a matrix from displayed page to sheet, a clip rectangle on the sheet, and `turned`.

- **Paper table:** ISO A0 to A5, Letter, Legal, Tabloid, ANSI C to E, Arch A to E (points), custom,
  and **Match page size**: each sheet is its page (or region) at its own size, no margins
  (today's behaviour; Save as PDF in Match and actual size is today's print-ready file).
- **Pages:** odd and even by page number (1-based), reverse.
- **Orientation:** automatic follows each page; a fixed orientation with auto-rotate turns a page
  a quarter turn counter-clockwise when its orientation differs.
- **Size:** fit, actual, shrink oversized only, custom percent; centred or top-left.
- **Tile:** a page that fits on one sheet prints as one sheet (at the percent, or fitted if it does
  not fit the room inside the margins). Otherwise the orientation with fewer tiles wins (A0 on A4:
  5 × 5 landscape, not 7 × 4), tiles start at the top-left, overlap is clamped below the tile size,
  cut marks sit in the margin (inward when the margin is under 2 mm), and the label ("Page 1, row 2,
  column 3") sits in the bottom margin, or inside when the margin is under 8 pt.
- **Multiple:** 2, 4, 6, 9, 16 (portrait grids 1×2, 2×2, 2×3, 3×3, 4×4, swapped on landscape),
  across or down, a gap of 3 mm, optional borders. Automatic orientation picks the paper that gives
  the first page the larger cell; each page is fitted and centred in its cell and turned when that
  makes it larger (auto-rotate).

## Speed and size

Node 22 in the container, PDFium WASM, one run; times include flatten, building, compact and prune.

| Job                                       | Sheets | Source kB | Sheet PDF kB | Total ms | Flatten ms | Forms reused           |
| ----------------------------------------- | -----: | --------: | -----------: | -------: | ---------: | ---------------------- |
| Contract, 500 pages, 4-up on A4           |    125 |       834 |          888 |      462 |        256 | 551 forms, 500 streams |
| Same, grayscale                           |    125 |       834 |          933 |      500 |        256 |                        |
| Contract, fit on Letter                   |    500 |       834 |         1003 |      579 |        267 |                        |
| A0 plan tiled on A4, 100 %, 10 mm overlap |     25 |       524 |          537 |      112 |         95 | 2 forms on 25 sheets   |
| Same, grayscale                           |     25 |       524 |          546 |      121 |         99 |                        |
| A0 plan fit on A3                         |      1 |       524 |          525 |      101 |         95 |                        |
| A0 plan, Match page size                  |      1 |       524 |          525 |      103 |         98 |                        |
| Dense A1 drawing (corpus) tiled on A3     |      8 |       283 |          287 |       38 |         32 |                        |

The layout itself takes under 1 ms. The WASM heap peaked at 17.8 MB and the Node process at
283 MB. Flatten is the largest step and runs over every printed page: M16-08 gives it checkpoints
for Cancel and progress (rule 2), and keeps the flattened copy while the dialog is open, so a change
of paper, scale or mode rebuilds only the sheets (under 200 ms for 500 pages).

**The picture route for comparison** (today's `renderBand` and PNG, per sheet): contract 4-up at
300 dpi 420 ms and 1.15 MB per sheet (about 52 s and 144 MB for 125 sheets); A0 tile at 300 dpi
563 ms and 1.48 MB per sheet; A0 at its own size at 150 dpi 2.4 s and 11.5 MB.

## Checks

All sheet PDFs pass `qpdf --check` (the ten jobs above, the three Print what files, the encrypted
sheets, the viewer copy, and the turned, mixed and area files).

| Check                                        | Result                                                                                               |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Print what: on                               | field ink 183, highlight 2163, body text 17615 (pixels in probe boxes)                               |
| Print what: off                              | field 183, highlight 0, text 17615                                                                   |
| Print what: only                             | field 0, highlight 3256, text 0                                                                      |
| **Today's `renderBand`, markups on**         | **field ink 0** (the S37 bug: the field is missing); off: 183. The sheet route prints fields in both |
| Layers (Furniture hidden by the print patch) | coloured pixels PDFium print 3506 → 0, Poppler 1190 → 0, pdf.js 3094 → 0                             |
| Grayscale route 1                            | max saturation 0 in PDFium, Poppler 24.02, pdf.js 4.10 (contract and tile too); colour render 255    |
| Route 1 vs route 2 (pictures made gray)      | 0 pixels differ by more than 16 levels (max 4)                                                       |
| pdf.js vs PDFium, gray sheet                 | 7.3 % of pixels differ (antialiasing of 30 000 thin lines), same layout                              |
| Turned and cropped pages (corpus pages/04)   | Match + actual is pixel identical to the page's own render (both pages)                              |
| Mixed sizes (corpus pages/09)                | Match keeps 1191×842, 2384×1684, 1684×1191, 1191×842; fit on A3 gives four 1191×842 sheets           |
| Selected area (A0 title block on A4)         | one sheet, the region clipped and fitted                                                             |
| Encrypted (AES-128, open password)           | sheets keep R 4, P −4 and the open password; they do not open without it                             |
| Restricted (no copy, no changes, print)      | sheets keep P −1340 and the open password; the viewer copy keeps P −1340 with an empty open password |
| Preview, builder route                       | pixel identical to the printed sheet (0 pixels differ) for all four cases                            |
| Preview, matrix route                        | 5 to 46 % of pixels differ (sub-pixel placement, antialiasing, no labels): dropped                   |

**Preview times** (one sheet at 0.9 × the paper size, builder + PDFium render): contract 4-up 10 +
10 ms; A0 tile 3 + 34 ms; A0 on A3 in gray 4 + 84 ms; A1 tile 3 + 34 ms.

## Browsers

**Chromium 158** (the engine of Chrome's viewer), under the app's CSP from
`public/_headers` (`frame-src blob:`, ADR-013 decision 7):

- `navigator.pdfViewerEnabled` is true in headless Chromium. Every sheet PDF loads in a blob frame
  in about 2.6 s with **no CSP violation**: the 4-up contract, the gray A0 tile (gray in the
  viewer too), and the viewer copy of an encrypted file.
- **1.2.0 bug:** today's viewer route prints the print-ready copy, which keeps the open password.
  In the hidden frame Chromium shows **"Password required"**, which nobody sees, so printing a file
  with an open password through the viewer fails. The **viewer copy** fixes it: the same sheets
  encrypted again with an **empty open password, a random owner password and the same permission
  flags** (`EPDF_SetEncryption`, AES-256), held in memory for the frame only. It loads without a
  prompt and keeps every restriction (rule 9). Save as PDF keeps the file's own security.
- **Paper in the system dialog.** The viewer prints each sheet on the paper chosen in the system
  print dialog and fits a sheet only when the sizes differ (Chromium print code reviews 981843003
  and 2272053002); it does not switch the paper by itself. So the Print dialog says which paper to
  choose, for example "Choose A3 in the next dialog", when the sheets are not the default paper.
- **Picture route paper.** Sheets that name their paper with `@page sN { size: W pt H pt; margin: 0 }`
  print at those sizes, one sheet per paper (595×842 then 1191×842 in Chromium's print to PDF). A
  copy of today's print frame CSS (keyword sizes, pages sized `100vw × 100vh`) printed two sheets on
  **three** papers of the default Letter size: viewport units follow the first paper, so a landscape
  sheet after a portrait one spills over. M16-08 sizes every picture sheet in points.

**Edge.** Since Edge 156 the built-in PDF viewer on Windows and macOS uses a new engine of its
own, not Chromium's (Microsoft's `NewPDFReaderEnabled` policy page: the policy that kept the old
viewer is deprecated and obsolete from Edge 162; Microsoft 365 message MC1154300). Edge on Linux
and older Edge versions use Chromium's viewer as above. The new viewer could not be tested here
(Windows and macOS only), so **Edge is on the final hand check**: the sheet PDF printed from the
hidden frame, the paper it picks, and the viewer copy of an encrypted file. M16-08 keeps the route
per browser in one table, so a failed check moves Edge to pictures before the release.

**Firefox** (its viewer is pdf.js, checked from its print service source): printing from the viewer
renders every page to a **150 dpi picture** (`printResolution`) and sets one `@page` size from the
**first page** for the whole job, so different paper sizes cannot print in one job (Bugzilla
1793220). Its viewer route is no better than our picture route, which prints at 300 dpi too, so
**Firefox prints pictures by default** (our print frame, sheets named by size). Save as PDF is
vector in every browser.

## Decisions for ADR-039 Amendment 3

1. **The sheet PDF route above** is how D-97 builds sheets, for Print and for Save as PDF, in the
   Work worker. Vector by default.
2. **Grayscale: route 1**, the Luminosity blend group over white per sheet (vector). Pictures stay
   for Print as image.
3. **Print route:** Chrome and Edge print the sheet PDF through the viewer in the hidden frame
   (Edge confirmed on the final hand check, pictures if it fails);
   Firefox, a browser without a PDF viewer, Print as image and a document whose permissions allow
   only low-quality printing print pictures into the print frame, each sheet sized in points. The
   dialog names the paper to choose in the system dialog.
4. **Encrypted files:** the sheet PDF keeps the security. The viewer frame gets the viewer copy
   (empty open password, same permissions, random owner password, memory only).
5. **Preview:** the builder for the one sheet shown, rendered in the Work worker; cancellable; the
   flattened copy is kept while the dialog is open and redone only when Print what or the layers
   change.
6. **Labels** use Helvetica (WinAnsi); a label outside WinAnsi uses a shipped font (M16-11).

## What the tasks must do

- **M16-08:** move `layout.ts` to `src/model/print/` (tests with it) and the builder to
  `src/workers/work/`; flatten with checkpoints and progress; the viewer copy for encrypted files
  (fixes the 1.2.0 password prompt); picture sheets sized in points (fixes the extra paper);
  Firefox defaults to pictures; Print with markups on keeps form fields (the S37 bug, fixed by the
  sheet route; Print as image calls `FPDF_FFLDraw` too); the paper line in the dialog.
- **M16-11:** Tile and Multiple from the same layout (cut marks, labels, borders, order); a
  shipped font for labels outside WinAnsi.
- **M16-12:** the comment list is more sheets appended by the same builder.
- **Final hand check:** print a 4-up contract and an A0 tile on paper from Chrome, Edge (its new
  viewer engine: printing from the hidden frame, paper, an encrypted file) and Firefox; open the
  saved sheet PDFs in a second desktop PDF editor.
