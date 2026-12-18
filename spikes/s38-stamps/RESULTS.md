# Spike S38 — Stamps (M16-03)

Task M16-03 of [docs/plan/M16.md](../../docs/plan/M16.md) §3 (D-98; ADR-039). Input for **ADR-039
Amendment 2**. No feature code: the spike lives in `spikes/s38-stamps/` and uses the app's own
appearance writer (`commentFonts/appearance.ts` `assemble`, `faces.ts`, `layout.ts`), the
SaveTracker with its shared fonts (`save/sharedFonts.ts`) and object layer, and the S36 object
route (`spikes/s36-page-content/edit.ts`, `session.ts`) as they are. The owner's files are in
[`Synthetic PDF Corpus/stamps/interop/`](../../Synthetic%20PDF%20Corpus/stamps/README.md), and the
checklist is [OWNER-CHECK.md](OWNER-CHECK.md) (Part B of the M16 owner pack).

**Verdict: works, with findings for the tasks. The owner's check passed on 2026-12-18** (the S38
owner gate before M16-13: "Everything works well"). Stamps drawn by the Render worker's writer are standard Stamp annotations with a
vector appearance: sharp at any zoom, a few kB each, one font object per face in the file. Their
words go into `/Name`, `/Subj` and `/Contents`; their design and values into the page's
`/PieceInfo` keyed by `/NM`, so a value changed later redraws only that stamp. Sixty sheets take
one stamp in one step that shares one drawing (89 kB for 60 sheets against 181 kB stamped one by
one), upright on turned and cropped sheets. Arrange reorders `/Annots` with PDFium's own call and
pop-ups move with their notes. PDFium, Poppler, pdf.js and the Chrome viewer draw all four files
the same; qpdf finds no errors.

Run it with `npm run spike:s38` (about 10 s; add `-- --pictures <dir>` for the pictures, with
`PDFJS_DIR` naming a folder with `pdfjs-dist` 4 for pdf.js). Numbers below are from
`test-results/s38-node.json`. Tests: `npx vitest run spikes/s38-stamps` (15 tests).

## 1. The appearance (route A: one stamp)

A click asks EmbedPDF for a Stamp (`createPageAnnotation`, as every markup), and the Render worker
draws our appearance on it right after the executor call, as it does for a measurement caption
(`measureAppearance.ts`): `exportAppearance` → `assemble` (our operators, font subsets by
HarfBuzz) → `EPDFAnnot_SetAppearanceFromPage`, then `noteMeasureFont` so Ctrl+S keeps one font
object per face. Files: `design.ts` (the three layouts as pure code), `symbols.ts`, `draw.ts`,
`place.ts`.

- **Layouts** (pure, test-first in M16-13): **word** (title, optional subtitle and a values line),
  **sign-off** (a header and up to four rows of label and one or two values, hairline rules),
  **date** (an optional caption, the date big, an optional time). A long title shrinks down to
  11 pt before the stamp grows past 300 pt; an oval is the ellipse through the text box's corners.
  Shapes rectangle, rounded, oval, none; borders single, double, heavy, dashed; eight symbols
  drawn for Triya PDF in the Fluent outline style (tick, cross, arrow, clock, lock, warning,
  information, star). A light tint (8 %) fills the shape; filled-in values are dark ink.
- **Fonts:** only shipped fonts (D-52): Inter bold for titles, Barlow Condensed for values and
  labels; VOID shows a classic restyle in Tinos. The Hindi subtitle falls back to Noto Sans
  Devanagari through the app's chain and shapes correctly.
- **Cost:** 3–7 ms a stamp once the fonts are loaded (the first, 40 ms). Each stamp's subsets are
  1.5–7.9 kB before sharing. The first Ctrl+S of 16 stamps writes 55.9 kB, with **one font object
  per face** (5 faces) after `shareFonts`.
- **Words for other readers:** `/Contents` holds the words line by line ("APPROVED\nS. Patil ·
  18 Dec 2026"; a sign-off as "Name: S. Patil"), `/Subj` the title (or "Date"), `/Name` the
  title as one name (`IssuedForConstruction`, `CheckedBy`; the 14 standard names kept as they
  are). EmbedPDF writes `/Name` only from its enum, and writes `/Name /Custom` back on every
  `updatePageAnnotation` of a stamp. So `/Name` must be a **sticky object-layer key**
  (`objects/patches.ts` `ANNOT_KEYS` gains `Name`, M16-13); the spike stands in for that one-line
  change (`writeIconNames`).
- **Leftovers:** EmbedPDF draws its own appearance when it creates a Stamp, which ours replaces:
  two unreachable objects a stamp, 8.2 kB for the 16 (15 % of the save). Save Optimized drops
  them. Measurements have the same today; not worth a change for 1.3.0.

## 2. Values and later edits

The design (with its `{token}`s) and the values filled in are kept in the page's
`/PieceInfo /TriyaPDF /Private /Stamps`, keyed by `/NM`, beside the measurements' `/Items` in the
same dictionary (`triyaData.ts`):

```
/Stamps << /<NM> << /V 1 /L /Word|/SignOff|/Date /Tt (title) /Sb (subtitle) /Vl (values line)
                    /Dt (date) /Tm (time) /Rw [[(label) (value) …] …] /Sh /Rounded /B /Single
                    /Sy /Tick /C (#15803d) /Ft (inter) /Fb (barlowcondensed)
                    /Lv [(reviewer) (S. Patil) (date) (18 Dec 2026) …] /Rc [x0 y0 x1 y1] >> >>
```

- **Values** are pairs of strings, not a dictionary: a blank's name is the person's own words in
  any script. `/Rc` is the `/Rect` when Triya saved it: a different `/Rect` tells Triya that the
  stamp was moved elsewhere. The data is not bound to the shape: moved, resized or turned in
  another editor, it is still the same design and values.
- **A value change** goes through EmbedPDF (`updatePageAnnotation` with the new `/Contents`, one
  undo step), and the Render worker draws the stamp again in the box it has now: the reader's top
  left corner stays, the scale stays, the width follows the new words, upright on a turned page.
  The Render worker sets `/Rect` itself and hands the new box back. 6–12 ms a stamp. Changing
  three stamps on page 2 of `S38_1` saved 26.8 kB: 3.9 kB of their new appearances, 10.6 kB of
  the **shared fonts rewritten with the new glyphs** (as measurements do), 3.5 kB of the page,
  annotations and data, and 7.4 kB of EmbedPDF leftovers (it redraws a stamp's appearance on
  every update before ours replaces it).
- **`model/measureData.ts`** writes only its own `/Private` keys today (`Type`, `V`, `Items`,
  `Authors`); M16-13 adds `Stamps` to them, or a measurement save drops the page's stamps.

## 3. Picture stamps

Today's Image Stamp route (EmbedPDF's `createPageAnnotation` with `{ data }`) is kept for PNG,
JPG and a PDF page (`S38_2`).

| Source                          | Source file | Ctrl+S, placed alone | At 800 %      |
| ------------------------------- | ----------- | -------------------- | ------------- |
| PNG with transparency (seal)    | 16.7 kB     | 13.6 kB, soft mask   | picture       |
| JPG photo                       | 12.5 kB     | 13.8 kB              | picture       |
| PDF page (vector seal)          | 1.9 kB      | 2.0 kB               | sharp         |
| Page area, 300 dpi picture      | 22.7 kB     | 29.3 kB (583 × 521)  | a little soft |
| Page area, vector copy, trimmed | 3.4 kB      | 1.7 kB               | sharp         |

- The PNG keeps its alpha as a soft mask; every engine shows the page through its corners.
- **A page area as a vector copy carries the whole page** when it is only clipped: the hidden
  title text outside the area was still in the copy (PDFium's text extraction found it). The
  copy must be **trimmed**: the page imported into a new document, every page object wholly
  outside the area removed (`FPDFPage_RemoveObject`), the content regenerated, media and crop
  box set to the area. Here 8 of 50 objects stay; an object crossing the area stays whole
  (clipped when drawn). Trimmed, it is sharp, small and carries no hidden text.
- **Recommendation for From Page Area (M16-15): the trimmed vector copy**, with the copy
  permission of the document (rule 9). The **300 dpi picture** is used instead when a picture
  object is kept (a picture crossing the area would carry its hidden parts; a scanned page is
  one picture), or when the trimmed copy is larger than the picture. A line crossing the area
  keeps its whole path, clipped: geometry, never text.

## 4. One stamp on many pages (route B)

Place on Pages (M16-15) builds the objects in the Work worker on the current state and joins them
with `SaveTracker.applyObjects` (the S36 route), one undo step: **one drawing form** with one copy
of each font for every page, and **per page a small wrapper form** (`/TS Do`, its own `/BBox`,
and the `/Matrix` that keeps it upright on a turned page). `place.ts` `placeOnPages`.

| 60 sheets, one stamp each                   | Ctrl+S   | Objects | Time                |
| ------------------------------------------- | -------- | ------- | ------------------- |
| Route A, one click per sheet (fonts shared) | 181.1 kB | 430     | 3.7 s               |
| Route B, one drawing, a wrapper per page    | 89.0 kB  | 191     | 25 ms (build+apply) |
| Route B, every `/AP /N` the very same form  | 75.7 kB  | 131     | 23 ms               |

- **The wrapper is needed.** A move or resize through EmbedPDF (`updatePageAnnotation`) rewrites
  the stamp's own `/AP /N` object **in place** (`EPDFAnnot_UpdateAppearanceToRect`). With every
  stamp pointing at one form, moving one stamp changed all 60 and drew the turned sheets' stamps
  sideways. With wrappers, only the moved stamp's wrapper changes (`S38_3` sheet 5).
- Per sheet the 89 kB is the annotation (450 B), the page with its Triya entry (660 B, about
  400 B of it the stamp's data) and the wrapper (about 200 B); the drawing and its fonts are about
  5 kB once.
- **Upright and in place** on A3 and A4 sheets, on portrait media turned 90° (sheets 31–35) and on
  cropped sheets (41–45): the anchor (four corners, four edges, centre, with margins) is taken on
  the page as shown, through `/Rotate` and the crop box (`geometry.ts`, unit-tested). Sheet 31
  against sheet 1, and sheet 33 after its value change against sheet 7: **0 pixels differ** in
  the stamp's box in PDFium and in Poppler.
- **Values changed later** on one sheet use route A on that stamp alone (sheets 7 and 33: 19.5 kB
  with sheet 5's move, upright on the turned sheet).
- **Shared fonts after Place on Pages:** `applyObjects` turns the session's saves semantic, and a
  semantic save never shares fonts (`tracker.ts` `buildSemantic`). Stamps drawn later in the same
  session each embed their own subsets (sheets 7 and 33: 8 kB) until the file is reopened. The
  same is true today after any page operation. M16-15 may register the shared drawing's fonts
  with `sharedFonts.ts`; not needed for 1.3.0.

## 5. Markup order (Arrange)

`EPDFPage_MoveAnnots(page, indices, count, to)` (EmbedPDF's PDFium build) moves the listed
annotations together so that the first lands at index `to`; PDFium draws, saves and lists them in
the new order. The Render worker calls it and records the page as changed for Ctrl+S
(`recordMutation`); no object-layer patch is needed. `order.ts` `plan`:

- **Bring to Front / Send to Back:** to the end / the start of `/Annots`.
- **Bring Forward / Send Backward:** one step past the next / previous markup; a pop-up is not a
  step, and stepping past a note steps past its pop-up too.
- **A pop-up moves with its parent**, right after it, in every command.

`S38_4` page 2 after Front 1, Back 2, Back 6, Backward 5, Forward 3: saved `/Annots` order
note, pop-up, stamp, circle, ink, text box, square; reopened, PDFium and EmbedPDF's
`getPageAnnotations` (what the annotation plugin lists) give the same order. An indirect
`/Annots` array (`/Annots 11 0 R`) was also checked while exploring: the save writes the array
object and the order reads back. PDFium, Poppler, pdf.js and the Chrome viewer draw the
new order. A pop-up's `/Parent` stays right.

## 6. On screen

Triya's annotation tiles draw markups (ADR-014 decision 3); the plugin still asks the engine for a
picture of each Stamp (`renderPageAnnotation`) for its own layer. A stamp is 1.3–3.8 ms to draw
alone at 150 % on a 2× screen (13 stamps: 17 ms, against 34 ms for the whole page with them), and
each picture is then encoded, sent and decoded per zoom step. **Stamps drawn by us skip it, as
measurements do** (`setDrawnByUs`). `setDrawnByUs` holds one function today (measurements):
M16-13 makes it a list, or one function that asks both. While a stamp is being dragged the
selection frame shows where it goes; the tiles draw it at its new place on release (as Count).

## 7. In other viewers

| Engine (container)        | S38_1 | S38_2 | S38_3 (sample) | S38_4 |
| ------------------------- | ----- | ----- | -------------- | ----- |
| PDFium (EmbedPDF 2.15.1)  | same  | same  | same           | same  |
| Poppler 24.02             | same  | same  | same           | same  |
| pdf.js 4.10               | same  | same  | same           | same  |
| Chrome 158 viewer (shots) | same  | same  | same           | same  |
| qpdf `--check`            | ok    | ok    | ok             | ok    |

"Same" is by eye on the pictures, and for the stamps on turned sheets by the pixel check in
section 4. The owner's viewers (Adobe Acrobat Reader, a second desktop PDF editor, Chrome or Edge) are the
owner gate: shown, moved, resized and turned there, saved and read back with
`node --import ./spikes/shared/ts-ext.ts spikes/s38-stamps/readback.ts <file.pdf>`, which lists
each stamp's box, `/Name`, turn (`/Rotate`, appearance `/Matrix`), picture and soft mask, Triya
data and whether its box was changed elsewhere, and the markup order with pop-ups.

## Findings for the tasks

- **M16-05 (Arrange):** `EPDFPage_MoveAnnots` in the Render worker, `recordMutation` for the page,
  the `plan` rules above (pop-ups follow, pop-ups are not steps), one undo step (the inverse
  move). No object-layer key.
- **M16-13 (model, maker):** add `Name` to `ANNOT_KEYS` (sticky; EmbedPDF writes `/Custom` back);
  add `Stamps` to `measureData.ts`'s own `/Private` keys; route A as above; the value change keeps
  the reader's top-left corner and the scale; `setDrawnByUs` for Triya stamps beside
  measurements. A stamp is a Triya stamp when the page's `/Stamps` has its `/NM`.
- **M16-14 (gallery):** previews come from `layOut` + `draw` (the same code as the file), so the
  gallery and the file never differ.
- **M16-15 (sources, Place on Pages):** route B with a wrapper per page; the trimmed vector copy
  for a page area; PNG and JPG as Image Stamp places them today.

## Files

`design.ts` (layouts, live values, `/Name`), `symbols.ts`, `draw.ts`, `geometry.ts` (anchors on
turned and cropped pages), `place.ts` (routes A and B), `triyaData.ts`, `order.ts`, `pictures.ts`
(pictures and page areas), `pack.ts` (the owner pack), `check.ts`, `readback.ts`, `run-node.ts`,
`viewer-shots.ts` (Chrome's viewer), `s38.test.ts`.
