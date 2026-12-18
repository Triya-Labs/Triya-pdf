# ADR-039: M16 — Stamps, print, form fields and review polish, version 1.3.0

- **Status:** Accepted by the owner on 2026-12-18: the decisions (29 questions answered one at a
  time, then the written decision list, "plan is approved proceed") and the plan
  [docs/plan/M16.md](../plan/M16.md) ("approved").
- **Date:** 2026-12-18
- **Deciders:** owner (Shubham) / agent (M16 planning thread)
- **Adds:** D-93 … D-100. **Amends:** §1.5, §2, §7.1, §7.3, §7.10, §7.11, §7.13, §7.16, §8.1,
  §11, §12, §13, §14 of ARCHITECTURE.md (Rev 0.32); D-23, D-25, D-39, D-61.
- **Spikes to follow:** S37 (form fields), S38 (stamps), S39 (print sheets) and S40 (small marks
  in the overlay) record their results here as Amendments 1 to 4 before the tasks that build on
  them.

## Context

Version 1.2.0 was released on 2026-12-01. The owner then listed what the next release must bring so that Triya
PDF stands level with commercial desktop editors where engineers feel the gap most: a full stamp
palette with a stamp maker, a print dialog with tiling and several pages per sheet, the missing
form fields, and three comment commands. He also showed a pair of drawings where the PDF overlay
left three changed digits without an outline, and asked for the CI and release pipeline to be
fixed. Other products were studied for their features, never copied for their UI or artwork
(rule 15).

What Triya PDF has today:

- **CI** runs the full suite every night. Its perf gate fails the build on any main-thread task
  over 100 ms (§11), and GitHub's runners are slower than the reference machine of §12: every
  scheduled run since 2026-12-02 is red on tasks of 101–140 ms. The release workflow runs lint
  without the memory setting CI uses and failed there on 2026-12-18.
- **The comment menu** has Cut, Copy, Paste, Delete, Reply, Status, Marked, Locked, Printable,
  the style commands and Flatten. Locked and Printable show their state only by a changed icon.
- **Stamps:** a Dynamic Stamp drawn as a PNG from the active status scheme (D-23), and an Image
  Stamp. Nothing is kept for reuse.
- **Form fields:** text, check box, radio, list and dropdown (D-39). §7.10 says "No JavaScript is
  written or run; signature, button, barcode, image and scripted date fields are later."
- **Print:** a dialog with a page range, fit, actual size or a custom percent, markups on, off or
  only, and a quality choice; pages are drawn as pictures. Export Print-Ready PDF is a separate
  dialog (D-25).
- **The overlay's detector** counts ink with no ink of the other revision within 2 px at 150 dpi
  at Normal and groups counts in 6 pt cells (D-61, S28).

## Decision

1. **D-93 CI and release.**
   - The scheduled CI run is weekly (Monday), not daily.
   - **Speed checks on CI warn first.** The long-task check and the acceptance timing table
     report every value. On CI a value over its target and under three times the target is a
     warning on the run; a value over three times the target fails it. On a developer machine
     and on the reference machine the targets of §12 gate as before. Rule 1 stands: a main-thread
     task over 100 ms is a bug; a repeated warning is logged and fixed.
   - The release workflow and CI run their shared checks from one definition, with the same
     memory for lint.
   - A failing test that is not a speed check is fixed at its cause, never retried into green.
2. **D-94 The comment menu.**
   - Locked, Printable and Marked show a **tick** when on (a dash for a mixed selection).
   - **Fit Box by Text Content**, for text boxes, callouts and typewriter comments: the box
     takes the size of its text as wrapped now, top-left corner fixed, a callout's leader kept.
     A command only.
   - **Duplicate** (Ctrl+D, below Copy): a copy on the same page, slightly offset, selected, one
     undo step; for comments, measurements, form fields (a new field name) and links.
   - **Arrange:** Bring to Front, Send to Back, Bring Forward, Send Backward for comments and
     measurements, stored as the order of the page's `/Annots`.
3. **D-95 Hide all comments.** One switch hides everything the Comments pane lists, measurements
   included. It is a view of the open document only: never written into the file, not kept on
   the device, gone on reopening. It lives in the Comments pane's settings menu, the View tab and
   Tell Me, and the status bar says "Comments hidden" with Show while it is on. Picking a comment
   or measure tool shows everything again with a note. Print and every export ignore it.
4. **D-96 Form fields: Signature, Date, Image, Button.** Four tools on the Form tab. Each is a
   standard AcroForm field that other desktop readers can fill or click, written by our object
   layer.
   - **Signature:** an empty signature field that another app can sign with a certificate. In
     Triya PDF a click opens Sign Document and fits the visual signature into the box; Clear
     Signature removes it. Certificate signing stays later (Rev 1 item 3).
   - **Date:** a text field that carries the standard date format marker of other desktop
     readers. Triya PDF reads the marker and shows its own calendar. Four formats. No automatic
     fill.
   - **Image:** the standard image field. In Triya PDF a click picks a PNG or JPG, fitted with
     its proportions kept; Clear Image removes it.
   - **Button:** a labelled push button (label, font, colours, border, flat or raised, tooltip,
     read-only, visibility) with one On click action: Reset the form, Go to a page, Open a web
     link, or Print. No Submit, no Show or Hide a field.
   - **Scripts.** Triya PDF **never runs a script**. The Date and Image fields need the fixed
     script strings that other desktop readers recognise as "a date in this format" and "pick a
     picture". Triya PDF writes exactly those strings, built from a fixed table and never from
     anything a person types, and reads them back as markers by pattern. No other script is ever
     written. This replaces §7.10's "No JavaScript is written".
   - The four button actions also run on buttons in files made elsewhere. Every other action
     does nothing.
5. **D-97 Print.** One dialog replaces the Print dialog and the Export Print-Ready PDF dialog.
   - It decides what goes on each **sheet** and ends in **Print** and **Save as PDF**; every
     option applies to both. The sheets are built once, in the Work worker.
   - **Printer, copies, collate and two-sided printing** stay in the system print dialog, which
     a web app cannot reach. The dialog says so in one line.
   - **Pages:** all, current page, current view, selected area, a range; odd or even; reverse.
   - **Page handling:** Size (fit, actual, shrink oversized, custom percent), **Tile** large
     pages (overlap, cut marks, labels), **Multiple** pages per sheet (2, 4, 6, 9, 16). No
     Booklet.
   - **Paper and layout:** ISO A0–A5, Letter, Legal, Tabloid, ANSI C–E, Arch A–E, custom, Match
     page size; margins; orientation; auto-rotate; auto-centre.
   - **Output:** vector by default; grayscale; Print as image with the quality choice.
   - **Summarize comments:** numbers beside the comments and a comment list (number, page,
     author, text) after the document.
   - A **live sheet preview** with sheet navigation. The last used options are kept on the
     device. No named presets.
6. **D-98 Stamps.** One stamp system replaces the Dynamic Stamp and Image Stamp dialogs.
   - **A stamp** is a standard Stamp annotation with a **vector** appearance drawn by our
     writer, on the Markups layer, with its design and values in Triya data.
   - **Built-in sets:** Standard, Engineering, Sign-off, Dated, and discipline sets (QA/QC,
     piping and mechanical, electrical and instruments, civil and structural), 85 stamps, in one
     modern look drawn for Triya PDF. A **Review status** set is made from the active status
     scheme (D-23).
   - **The guided maker:** text, subtitle, shape, border style, symbol, colour, font and values,
     with a live preview. Built-in stamps are presets of it and can be copied and changed. The
     model leaves room for a free canvas later.
   - **Other sources:** a PNG, JPG or PDF page, a clipboard picture, an area of the open page.
   - **Live values**, filled at placing: date, time, reviewer name; file name, sheet number and
     name, document number, revision; and named blanks typed when placing, last answers kept.
   - **Later:** a placed stamp's values are edited in the Properties pane and the stamp is
     redrawn.
   - **Where:** the Stamp button opens a gallery (filter, recent, favourites, sets); a Stamps
     Palette window manages them. No rail pane.
   - **Placing:** click for the natural size, drag for a size, the tool stays on. **Place on
     Pages** puts a stamp on all pages or a range, at the same spot or anchored to a corner,
     edge or the centre with margins, as one undo step.
   - **My stamps** live on this device. **Collection files** export and import them; an imported
     file is its own named set.
7. **D-99 Small changes in the overlay.** At Normal, every changed mark on a drawing is outlined
   and listed, down to a decimal point or a minus sign. Changes closer than about one text
   height are **collated** into one outline and one entry. A **Group nearby** filter (Tight,
   Normal, Wide) applies live. The comparison targets of §12 stay, and the corpus gains pairs
   with a changed digit, decimal point and minus sign that the acceptance suite must find.
8. **D-100 M16 release, checks and placement.** Everything above ships together as **1.3.0**;
   the tag waits for all of it. The owner checks an **early pack** (form fields and stamps) in
   Adobe Acrobat Reader, a second desktop editor and the Chrome or Edge viewer, then one final
   hand check. Work runs two threads at a time. New UI: one split button and one window for
   stamps, one dialog for print, four Form tools, menu entries; nothing on the left rail.

## Consequences

- **§11 no longer says that any long task over 100 ms fails the build on CI.** It fails at three
  times the target and warns below. The risk is a slow creep that stays under the ceiling; the
  warnings on every run, issue #59 and the unchanged targets on the reference machine are the
  guard.
- **Fixed script strings are written into PDFs** for Date and Image fields. They are the price
  of fields that work in other readers. Redaction strips them from its output, as it strips
  every script (§7.9): a Date field becomes a text field and an Image field a plain button
  there.
- **The object layer writes four field kinds** the form plugin cannot make. S37 must show they
  survive an incremental Ctrl+S, a flatten, Combine Files and the three viewers.
- **Print becomes vector by default**, through the browser's own PDF viewer where the browser
  allows it. Paper handling differs per browser; S39 records it, and pictures stay as the
  fallback and as a choice.
- **Stamps are drawn by us**, like measurement captions, so they are sharp and small, and their
  values stay editable in Triya PDF. Stamps placed by earlier versions stay PNG stamps and have
  no values to edit.
- **My stamps and the last print options are new local data**: both are listed on the Privacy
  page and removed by Clear all local data, which warns about My stamps first.
- **Entries in the differences list change shape** (collated). Presets and the comparison file
  store the Group nearby setting; a file saved before 1.3.0 opens with its entries as saved.
- **Out of scope**, by the owner's answers: certificate signing, Submit buttons, running
  scripts, barcode fields, an icon on a Button, Booklet printing, print presets, a free stamp
  canvas, a second look for every built-in stamp.

## Amendment 1 — S37: Signature, Date, Image and Button fields (M16-02, 2026-12-18)

- **Status:** **Accepted** on 2026-12-18 after the owner's check (the M16-02 owner gate before
  M16-09): Part A of the M16 owner pack was checked in the owner's other PDF viewers, and
  "everything works well". The recommended visual-signature route (b) stands.
- **Evidence:** [spikes/s37-form-fields/RESULTS.md](../../spikes/s37-form-fields/RESULTS.md), the
  pack `Synthetic PDF Corpus/forms/interop/S37_1` … `S37_5`, the checklist
  [OWNER-CHECK.md](../../spikes/s37-form-fields/OWNER-CHECK.md), and 8 tests in
  `spikes/s37-form-fields/s37.test.ts`. `npm run spike:s37` rebuilds the pack and the numbers.

**Findings.** The object layer writes the four kinds as standard AcroForm fields, which PDFium reads
as other readers do: push buttons (buttons and image fields), signature fields, and text fields
with their date scripts, read back exactly. Each change is one narrow incremental Ctrl+S (2 to
8 kB) and never rewrites page content. PDFium with its form drawing, Poppler, the print-ready
flatten and the Chrome viewer draw them alike. Combine Files keeps every kind, script, action and
picture. An independent signer certificate-signs both visual-signature routes, and Triya's
signature check reports both signatures unchanged. Chrome's viewer runs the date scripts (it
refuses a wrong date).

**Decisions (D-96 detail):**

1. **Writing.** The Work worker builds one merged field and widget per field, listed in `/Annots`
   and `/AcroForm /Fields`, and joins it with `SaveTracker.applyObjects` (the S36 route). Every
   widget gets our own appearance. Labels use the form's `/Helv` (standard Helvetica, WinAnsi) in
   `/DR`; a label outside WinAnsi is drawn with a subset of a shipped font, `/DA` staying `/Helv`.
2. **Button.** Push button (`/Ff` bit 17) with `/MK /CA /BG /BC`, `/BS` (`/S` flat, `/B` raised,
   bevel drawn in the appearance), `/TU` tooltip, read-only bit 1, `/F` 4 shown, 2 hidden, 0 not
   printed. One `/A`: `/ResetForm` (no `/Fields`), `/GoTo [page /XYZ null top null]` (top of the
   page, zoom kept), `/URI` (http and https only), `/Named /Print`.
3. **Image.** Icon-only push button (`/MK /TP 1`, `/IF` proportional, centred), the picture as an
   image XObject in an icon form (`/MK /I`), drawn fitted in the appearance; an empty field draws
   its box only. `/A` is the one fixed pick-a-picture script. A JPEG is embedded as it is.
4. **Date.** Text field with the fixed `AFDate_FormatEx` and `AFDate_KeystrokeEx` scripts for one
   of the four formats; the value is the formatted text, `dd mmm yyyy` in English month
   abbreviations. Triya shows its own calendar (`Intl`) and never runs the scripts.
5. **Signature.** An empty `/FT /Sig` field. The visual signature is **route (b)**: the picture is
   the field's own appearance, so a certificate signer elsewhere replaces it cleanly (a stamp on
   top, route (a), stays and overlaps). Triya data on the page names the field and route. A field
   with a `/V` signature dictionary is signed: Triya ignores its visual data and offers no Clear
   Signature.
6. **Reading files from elsewhere.** `/A`, then `/AA /U`; `/Next` ignored; ResetForm with
   `/Fields`; GoTo with a named destination; other actions are kept and shown as not run. A script
   counts as a date or image marker only when its text is exactly a fixed string (any `d m y`
   pattern, or the numbered form); a time pattern stays a text field.
7. **Clicks.** Never forwarded to PDFium (it would run Reset form without asking). Triya reads the
   action and runs its own, asking first for Reset form and Open web link.

**What the tasks must fix along the way:**

- **M16-09:** today's app draws no push button, image or signature widget (tiles render without
  `withForms`, and the Form layer draws only the kinds it fills). The Form layer draws those
  widgets' own appearances as images. Redaction must strip every widget `/AA` and JavaScript `/A`
  (today it keeps them); a date field becomes a text field and an image field a plain button.
- **M16-10:** `signatureCount` counts empty signature fields (`FPDF_GetSignatureCount`), so a form
  with a signature box reads as signed (banner, Save Optimized, redaction, Print-Ready, password,
  authors). Count only fields with a `/V` signature dictionary.
- **M16-08:** Print with markups on drops every form field (`renderBand` never draws widgets);
  Print as image must call `FPDF_FFLDraw` with markups on too. A 1.2.0 bug for every form.

## Amendment 2 — S38: Stamps (M16-03, 2026-12-18)

- **Status:** **Proposed**, waiting for the owner's check (the M16-03 owner gate before M16-13 …
  M16-15): Part B of the M16 owner pack in Adobe Acrobat Reader, a second desktop PDF editor and
  the Chrome or Edge viewer. M16-05 (Arrange) uses decision 6 without waiting.
- **Evidence:** [spikes/s38-stamps/RESULTS.md](../../spikes/s38-stamps/RESULTS.md), the pack
  `Synthetic PDF Corpus/stamps/interop/S38_1` … `S38_4`, the checklist
  [OWNER-CHECK.md](../../spikes/s38-stamps/OWNER-CHECK.md), and 15 tests in
  `spikes/s38-stamps/s38.test.ts`. `npm run spike:s38` rebuilds the pack and the numbers.

**Findings.** Stamps drawn by the Render worker's appearance writer, as measurement captions are,
are standard Stamp annotations with a vector appearance: sharp at any zoom, 3–7 ms each, and one
font object per face in the file after Ctrl+S (16 stamps in five faces: 56 kB). PDFium, Poppler,
pdf.js and the Chrome viewer draw all four pack files alike, and qpdf finds no errors. A value
changed later redraws that stamp alone. Sixty sheets stamped in one step share one drawing
(89 kB, against 181 kB stamped one by one) and stay upright on turned and cropped sheets (0
pixels differ from an unturned sheet). Arrange reorders `/Annots` with PDFium's own call; the saved
file, the reopened engine and the annotation plugin agree, and pop-ups stay with their notes.

**Decisions (D-98 detail):**

1. **One stamp (route A).** A click asks EmbedPDF for a Stamp (`createPageAnnotation`), and the
   Render worker sets our appearance right after the executor call (`assemble`,
   `EPDFAnnot_SetAppearanceFromPage`, `noteMeasureFont`), as for a measurement. Layouts word,
   sign-off and date are pure code shared by the file, the maker's preview and the gallery.
2. **Words for other readers.** `/Contents` holds the stamp's words line by line, `/Subj` its
   title (or "Date"), `/Name` the title as one name (`IssuedForConstruction`; the standard names
   kept). `/Name` is a sticky object-layer key (`ANNOT_KEYS` gains `Name`): EmbedPDF writes only
   its own names and writes `/Custom` back on every update.
3. **Triya data.** `/PieceInfo /TriyaPDF /Private /Stamps`, keyed by `/NM`, beside the
   measurements' `/Items`: the design with its `{token}`s (`/L /Tt /Sb /Vl /Dt /Tm /Rw /Sh /B
/Sy /C /Ft /Fb`), the values as pairs of strings (`/Lv`), and the box as saved (`/Rc`).
   `measureData.ts` keeps `Stamps` among its own keys. Moved, resized or turned elsewhere, a stamp
   keeps its design and values.
4. **A value change** goes through `updatePageAnnotation` (the words, one undo step); the Render
   worker redraws the stamp in its current box, keeping the reader's top-left corner and the
   scale, upright on a turned page, and sets `/Rect` itself.
5. **One stamp on many pages (route B, Place on Pages).** The Work worker builds the objects and
   the Render worker joins them with `SaveTracker.applyObjects`, one undo step: one drawing form
   with one copy of each font, and a small wrapper form per page with its own box and the matrix
   that keeps it upright. Every stamp pointing at the very same form is refused: a move rewrites
   a stamp's own appearance object in place, which changed all 60. The anchor is taken on the
   page as shown (rotation and crop box).
6. **Arrange.** `EPDFPage_MoveAnnots` in the Render worker and the page recorded as changed for
   Ctrl+S (no object-layer key). Front and back go to the end and the start of `/Annots`; forward
   and backward step past one markup; a pop-up is not a step and always moves right after its
   parent.
7. **Picture stamps.** PNG (soft mask kept), JPG and a PDF page as Image Stamp places them today.
   **A page area is a trimmed vector copy:** the page imported alone, every object wholly outside
   the area removed, media and crop box set to the area (sharp, 1.7 kB here, no hidden text). It
   is a 300 dpi picture instead when a picture object is kept or the copy would be larger. A copy
   that is only clipped is refused: it carried the whole page's hidden text.
8. **On screen.** Triya stamps skip the plugin's per-stamp picture (`setDrawnByUs`, beside
   measurements); the annotation tiles draw them.

**What the tasks must do along the way:**

- **M16-05:** Arrange as decision 6, one undo step (the inverse move).
- **M16-13:** `Name` in `ANNOT_KEYS`; `Stamps` in `measureData.ts`'s own keys; `setDrawnByUs`
  holding both measurements and stamps. EmbedPDF's own stamp appearance, replaced by ours, stays
  as unreachable objects (about 0.5 kB a stamp, 2.5 kB a value change); Save Optimized drops them.
- **M16-15:** route B with wrappers; the trimmed page-area copy with the copy permission
  (rule 9). After Place on Pages the session's saves are semantic and share no new fonts until the
  file is reopened (as after any page operation); acceptable for 1.3.0.

## Amendment 5 — Ribbon tab order (2026-12-18)

Numbered after the four amendments that spikes S37 to S40 record.

- **Status:** **Accepted** by the owner on 2026-12-18, added to the approved M16 plan as task
  M16-17 ("Add one thing I missed earlier in the plan: re-order tabs to following order: home,
  view, comment, measure, forms, organize, convert, protect, help"). Amends §8; recorded as D-101.
- **Context:** since M6-14 the Form tab sat between Comment and Measure. Engineers mark up and
  measure drawings far more often than they make form fields, so the owner wants the two
  markup tabs side by side.

**Decisions:**

1. **The ribbon tabs read** File, Home, View, Comment, **Measure**, **Form**, Organize, Convert,
   Compare, Protect, Help. Only Measure and Form change places.
2. **Compare**, which the owner's list does not name, stays between Convert and Protect, where
   it has been since M12-08 (D-58): it works on documents as a whole, like Convert, and Protect
   stays the last working tab before Help.
3. **File** stays first: it opens the backstage, not a ribbon panel.
4. The tab label stays **Form** (the owner's "forms" names the same tab); every command, key and
   Tell Me entry is unchanged. Arrow keys, Home and End in the tab row, Tell Me's ribbon order
   and Help's tab list follow the new order.
