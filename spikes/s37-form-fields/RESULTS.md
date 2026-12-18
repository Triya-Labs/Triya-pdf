# Spike S37 — Signature, Date, Image and Button form fields (M16-02)

Task M16-02 of [docs/plan/M16.md](../../docs/plan/M16.md) §2 (D-96; ADR-039). Input for
**ADR-039 Amendment 1**. No feature code: the spike lives in `spikes/s37-form-fields/` and reuses the
S36 object layer (`spikes/s36-page-content/edit.ts`, `session.ts`) and the app's own flatten, print,
redaction, Combine Files and signature check as they are. The owner's files are in
[`Synthetic PDF Corpus/forms/interop/`](../../Synthetic%20PDF%20Corpus/forms/README.md), and the
checklist is [OWNER-CHECK.md](OWNER-CHECK.md) (Part A of the M16 owner pack).

**Verdict: works, with findings for the tasks. The owner's check passed on 2026-12-18** ("everything
works well" in his other PDF viewers), so ADR-039 Amendment 1 is accepted with route (b). The
object layer writes all four kinds as standard AcroForm fields. PDFium reads each one as the kind
other readers see (push button, signature, text field with its date scripts), every change is one
narrow incremental Ctrl+S, and PDFium (with its form drawing), Poppler, the print-ready flatten and
the Chrome viewer draw them alike. Combine Files keeps every kind, script, action and picture. An
independent signer certificate-signs both visual-signature routes, and the app's own signature check
reports both signatures unchanged. **Route (b), the picture in the field's own appearance, is the
recommended visual signature.**

Run it with `npm run spike:s37` (about 6 s; add `-- --pictures <dir>` for the pictures). Numbers
below are from `test-results/s37-node.json`. Tests: `npx vitest run spikes/s37-form-fields`
(8 tests).

## The route

The S36 route (ADR-036 Amendment 2, decision 1), unchanged: the Work worker builds whole objects on
the document's current state (`Edit`), and the Render worker joins them with
`SaveTracker.applyObjects(docId, objects, firstNew, 'modify')`. One undo step, and the next Ctrl+S
writes them as one incremental revision (rule 7; capability modify, rule 9). The form plugin's
`createPageAnnotation` makes only text, check box, radio, combo and list fields, so the four new
kinds go this way. Filling an existing field (a date's value) stays with PDFium's
`setFormFieldValue`, as the Form layer does today.

Each field is one merged field-and-widget dictionary, listed in the page's `/Annots` and the
`/AcroForm /Fields`. The first new field adds `/AcroForm` when the file has none, with
`/DR << /Font << /Helv >> >>` (standard Helvetica, WinAnsi) and `/DA`. Every widget has its own
appearance (`/AP /N`) drawn by us, so no reader has to build one (`/NeedAppearances` is not set).

```
Button   << /Type /Annot /Subtype /Widget /FT /Btn /Ff 65536 /T (ResetForm) /NM (…) /Rect […]
            /P <page> /F 4 /MK << /CA (Reset form) /BG [r g b] /BC [r g b] >>
            /BS << /W 1 /S /B >> /DA (/Helv 11 Tf 0 g) /AP << /N <form> >> /A <one action> >>
Image    the same push button with /MK << /TP 1 /IF << /SW /A /S /P /A [0.5 0.5] /FB false >>
            /I <icon form> /BG /BC >>  /A << /S /JavaScript /JS (event.target.buttonImportIcon();) >>
Date     << … /FT /Tx /V () /DA (/Helv 10 Tf 0 g)
            /AA << /F << /S /JavaScript /JS (AFDate_FormatEx("dd/mm/yyyy");) >>
                   /K << /S /JavaScript /JS (AFDate_KeystrokeEx("dd/mm/yyyy");) >> >> >>
Signature << … /FT /Sig /AP << /N <border> >> >>   (no /V: unsigned)
```

- **Button.** `/Ff` push button (bit 17), read-only is bit 1. Shown `/F 4`, hidden `/F 2`, not
  printed `/F 0`. Raised is `/BS /S /B` with two bevel bands (white and half the fill colour) drawn
  in the appearance, flat is `/S /S`. The caption is centred, shrunk to fit and clipped, drawn with
  `/Helv` from the form's `/DR`. The tooltip is `/TU`.
- **Actions**, one `/A` per button:
  - Reset form: `<< /S /ResetForm >>` (no `/Fields`: every field).
  - Go to page: `<< /S /GoTo /D [<page> /XYZ null <top> null] >>`, the top of the page, zoom kept.
  - Open web link: `<< /S /URI /URI (https://…) >>`. Only `http` and `https` are written;
    anything else is refused.
  - Print: `<< /S /Named /N /Print >>`.
- **Image.** The picture is an image XObject (Flate RGB, with an `/SMask` only when it has alpha)
  inside an icon form whose BBox is the picture's size. `/MK /I` is that form, and the appearance
  draws the background, the border and the form fitted proportionally, centred. An empty field's
  appearance is the background and border only. Clear Image removes `/MK /I` and draws the empty
  appearance again.
- **Date.** A text field with the two fixed scripts for its format. The four formats are
  `yyyy-mm-dd`, `dd/mm/yyyy`, `mm/dd/yyyy` and `dd mmm yyyy`. The value is the formatted text.
- **Signature.** An empty `/FT /Sig` field with a border appearance. The visual signature goes one
  of two routes (below), and Triya data on the page names it:
  `/PieceInfo /TriyaPDF /Private /Signatures << /<id> << /Field (Signature3) /Route /Widget >> >>`.

**Scripts are written from a fixed table and never run** (rule 4; D-96). PDFium's WASM build has no
JavaScript engine, so nothing in the app can run them. Reading a file, a script counts only when its
text is exactly one of the fixed strings (`markers.ts`, `classify`): anything else is "other" and
makes no field a date or an image field.

## What was checked

| Check                                                   | Result                                                                                                                                                                                                                                    |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PDFium's view (`getPageAnnoWidgets`)                    | Buttons and image fields PUSHBUTTON (flag 65536, read-only 65537), signatures SIGNATURE, dates TEXTFIELD. Tooltips read. PDFium's own script reader returns both date scripts exactly. `FPDFAnnot_GetFormFieldAtPoint` finds every field. |
| Ctrl+S (incremental, page content never rewritten)      | Buttons: 7.7 kB, 24 objects. Image fields: 2.5 kB, then 6.6 kB for two pictures. Dates: 3.4 kB, then 2.4 kB to fill two. Signatures: 2.1 kB, then 6.4 kB (route a) and 6.5 kB (route b).                                                  |
| Drawn: PDFium with form drawing, Poppler, print-ready   | The same in all three. Not printed and Hidden are left out of the print-ready file. An empty image or date field draws only its box.                                                                                                      |
| Print-ready flatten (`flattenCopy`)                     | 0 fields and 0 scripts left in all four files.                                                                                                                                                                                            |
| Combine Files (`combine`, all four files)               | All 22 fields keep their kind, all 11 scripts, both pictures and the Triya data. Go to page 2 points at the new page 2. With page 2 left out, its action keeps no destination (finding 5).                                                |
| Redaction (`applyRedactions`)                           | No leak, but the date and image scripts stay in the output (finding 3).                                                                                                                                                                   |
| A click forwarded to PDFium (`FORM_OnLButtonDown/Up`)   | Reset form runs inside PDFium, without asking. Print, Open link and Read-only do nothing (finding 4).                                                                                                                                     |
| Signed elsewhere (pyHanko, MIT, a local test tool only) | Both routes signable. pyHanko: both signatures valid, the last covers the whole file. Triya's `checkSignatures`: both "unchanged" (revisions 5 and 6). qpdf `--check` passes.                                                             |
| Chrome's PDF viewer                                     | Draws all four files as PDFium does. It runs the date scripts: typing a wrong date shows "The input value can't be parsed as a valid date/time (yyyy-mm-dd)."                                                                             |
| Today's app (Playwright, e2e build)                     | Buttons, image fields and signature fields are not drawn at all; the dates are plain text boxes; three empty signature fields make the banner say "This document has 3 digital signatures" (findings 1 and 2).                            |
| qpdf `--check`                                          | All five files pass.                                                                                                                                                                                                                      |

Pictures (not committed): `pdfium-*.png`, `poppler-*.png` and `chrome-*.png` in the M16 owner pack
and the `M16-02` project folder.

## Signature: route (a) or route (b)

The brief: the route that leaves the field certificate-signable elsewhere wins.

- **(a) A Stamp sized to the box**, tied to the field in Triya data. The field keeps its empty
  appearance.
- **(b) The picture in the field's own appearance** (`/AP /N` draws it fitted, as an image field
  does). The field stays unsigned: no `/V`.

Both are signable: pyHanko signed Signature2 (a) and Signature3 (b) with `--existing-only`, and
both validate. What differs is the look after signing. The signer replaces the field's appearance
with its own, so in (b) the visual signature gives way cleanly, while in (a) the stamp stays on top
and overlaps the signer's appearance (`S37-chrome-5-signed-elsewhere.png`). Route (b) also keeps
one object: the picture moves, prints, flattens and combines with its field, with nothing to keep in
step. **Recommendation: route (b)**, accepted with the owner's check on 2026-12-18.

After signing, the Triya data still names a visual route. M16-10 must treat a field with a `/V`
signature dictionary as signed and ignore the Triya visual data then (no Clear Signature on a
certificate-signed field).

## Findings for the tasks

1. **Today's app draws no push button, image field or signature field** (M16-09, M16-10). The
   render plugin is registered without `withForms`, so tiles never call `FPDF_FFLDraw`, and the
   Form layer draws only the kinds it fills (`kindOf` returns null for push buttons and
   signatures). The fields are invisible in Triya today, and so are the signed signature
   appearances of files from elsewhere. Turning `withForms` on for tiles would draw every text
   field's value twice under the Form layer's inputs (they are transparent when Highlight Fields is
   off). **Recommendation:** the Form layer draws each push-button, image and signature widget's own
   appearance as an image (the engine's `renderPageAnnotation`), redrawn when the field changes.
   Thumbnails are left as they are.
2. **Empty signature fields count as signatures** (M16-10). `meta.signatureCount` comes from
   `FPDF_GetSignatureCount`, which counts every `/FT /Sig` field. With three empty fields the
   banner says "This document has 3 digital signatures", and every check that uses the count
   thinks the file is signed: Save Optimized and redaction warn, Print-Ready and the password
   dialog warn, the tab card says signed, and original authors are not recorded. The count must
   be the fields with a `/V` signature dictionary (as `checkSignatures` already lists).
3. **Redaction keeps widget scripts** (M16-09). Today's sanitizer removes the catalog's and pages'
   scripts (`/OpenAction`, `/AA`, `/Names /JavaScript`) but keeps a widget's `/AA` and a JavaScript `/A`: the redacted date and image fields keep their
   scripts (no leak is reported). ADR-039 says redaction strips every script. The prototype
   `stripWidgetScripts` (in `check.ts`) drops every widget `/AA` and every JavaScript `/A`: 0
   scripts left, a date field becomes a text field and an image field a plain button. M16-09 adds
   this to `redact/sanitize.ts` and its leak check.
4. **Never forward a click to PDFium** (M16-09). A click forwarded with `FORM_OnLButtonDown/Up`
   runs a Reset form inside PDFium without asking, and does nothing for the other actions. Triya
   reads the action (`actions.ts`, `readAction`) and runs its own: Reset asks first, Go to page
   uses the viewer, Open link asks first (§10), Print opens the Print dialog.
5. **Combine Files with the target page left out** (M16-09, small). `combine` drops the
   destination but keeps `<< /S /GoTo >>` with no `/D`, which every reader ignores. M16-09 can
   leave it or drop the action; the Properties pane then shows no action.
6. **Print with markups on drops every form field** (M16-08; known to M16-04). `renderBand` with
   markups on renders with `FPDF_ANNOT` only, which never draws widgets while a form environment is
   open: on the buttons page, 0 field pixels with markups on against 5,859 with markups off. The
   vector route through the print-ready flatten is right. Print as image must also call
   `FPDF_FFLDraw` when markups are on. This is a bug in 1.2.0 for every form.

## Reading files made elsewhere

`readAction` and `readDateMarker` set what Triya shows for fields it did not write:

- **Actions:** `/A` first, then `/AA /U` (mouse up). A `/Next` chain is ignored. ResetForm with
  `/Fields` resets only those (or all but those with flag 1). GoTo with a named destination is read
  as `goto-named`, to be looked up in `/Dests` or `/Names /Dests`. JavaScript, Submit, Hide, other Named actions and non-web
  URIs show as "an action Triya PDF doesn't run" and are kept as they are.
- **Dates:** `AFDate_FormatEx` and `AFDate_KeystrokeEx` with any pattern built from `d dd m mm mmm
mmmm yy yyyy` and the separators `/ - . , space`, plus the old numbered `AFDate_Format(n)`. A
  pattern with a time in it stays a text field.
- **Image fields:** a push button whose `/A` or `/AA /U` is exactly the pick-a-picture script.

## Decisions to record (ADR-039 Amendment 1)

1. The four kinds are written by the object layer, one merged field and widget each, with our own
   appearance and the form's `/Helv` (WinAnsi). A label with characters outside WinAnsi is drawn
   with a subset of a font that ships with the app, keeping `/DA /Helv` (M16-09 chooses).
2. The four actions are written as above. Reading follows "Reading files made elsewhere".
3. The date value is stored as formatted text. `dd mmm yyyy` uses English month abbreviations,
   because the other readers' date scripts parse English; Triya's calendar shows dates with `Intl`.
4. An empty image field draws its box only; Triya's own hint is an overlay in the app. A JPEG is
   embedded as it is (`DCTDecode`); M16-09 checks it.
5. Visual signature: route (b).
6. Findings 1 to 6 go to the tasks named.
