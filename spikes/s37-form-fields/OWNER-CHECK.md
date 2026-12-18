# S37 owner check — Signature, Date, Image and Button form fields

Part A of the M16 owner pack (the project's `M16-pack` folder holds the files, the pictures and the
whole checklist; Part B is the S38 stamps). **Files:** `Synthetic PDF Corpus/forms/interop/`, all
self-made. **Viewers:** Adobe Acrobat Reader ("Reader"), the second desktop PDF editor used for the
earlier checks ("Editor"), and the PDF viewer in Chrome or Edge ("Browser").

Use a fresh copy of each file for each viewer, and do not save over the original. The pictures
`S37-pdfium-*.png` show what Triya PDF's engine draws, and `S37-chrome-*.png` what Chrome draws.
Saved copies the owner sends back are read with
`node --import ./spikes/shared/ts-ext.ts spikes/s37-form-fields/readback.ts <file.pdf> …`.

### A1. `S37_1_buttons.pdf`: buttons and their four actions

1. **Looks right.** It matches `S37-pdfium-1-buttons-p1.png`: colours, raised and flat borders,
   and the accents in "Réinitialiser · Zurücksetzen". The dashed box is empty (a hidden button).
2. **Reset form.** Click it. The reader may ask first. Name becomes empty and "I agree" unticks.
   Type a name again and try "Réinitialiser · Zurücksetzen": it resets too.
3. **Go to page 2.** It shows the top of page 2, and the zoom stays as it was. "Back to page 1"
   on page 2 brings you back.
4. **Open example.com.** It opens https://example.com/ in your browser (most readers ask first).
5. **Print.** It opens the print dialog. In the print preview, "Not printed" is missing and all
   the other buttons are there.
6. **Read-only (resets).** A click does nothing.
7. **Hover me.** Its tooltip says "Tooltip written in the file".

### A2. `S37_2_image_fields.pdf`: image fields

1. **Looks right.** Photo2 shows a wide picture in a square box, with bands above and below.
   Logo1 shows a round badge, and its corners are see-through.
2. **Pick a picture.** Click the empty Photo1 and pick any PNG or JPG. It fills the box and keeps
   its proportions.
3. **Save a copy** after picking, and send it back.

The browser viewer may not let you pick a picture. That is a known limit of the browser, so only
check that A2.1 looks right there.

### A3. `S37_3_date_fields.pdf`: date fields

1. **Looks right.** Date3 shows 12/18/2026 and Date4 shows 18 Dec 2026.
2. **Pick or type a date** in Date1 (yyyy-mm-dd) and Date2 (dd/mm/yyyy). Use the calendar if
   your viewer shows one, then press Tab. The date shows in that field's format.
3. **Refuse a wrong date.** Type `hello` in Date1 and press Tab: the viewer should refuse it with
   a message. (Chrome did: "The input value can't be parsed as a valid date/time (yyyy-mm-dd).")
4. **Save a copy** after filling, and send it back.

### A4. `S37_4_signature_fields.pdf`: signature fields (needs a digital ID)

Reader can make a self-signed test digital ID the first time you click a signature field. Any
test ID is fine, and "identity unknown" or "not trusted" warnings are expected with it.

1. **Looks right.** Signature1 is an empty box. Signature2 and Signature3 show the same blue
   handwritten scribble.
2. **Sign Signature1** with your digital ID and save as a new file. The signature panel says it is
   valid and the document has not changed since.
3. **Sign Signature2, then Signature3** (two more saves). Then look at both boxes and tell me
   which one looks right to you:
   - **Signature2, route (a):** the scribble is a separate stamp on top of the field. It stays on
     top, so it overlaps the look your digital ID adds.
   - **Signature3, route (b):** the scribble is the field's own look. Your digital ID replaces it
     with its own look, cleanly.

   I recommend **route (b)**: the box stays one clean field, and both routes can be signed.

### A5. `S37_5_signed_elsewhere.pdf`: signed with a test certificate

This is `S37_4` after a free signing tool signed Signature2 and Signature3 with a self-made test
certificate (picture: `S37-chrome-5-signed-elsewhere.png`). The signature panel should list
**two signatures**, both with the document **not modified** since signing. An untrusted signer is
expected.

### How to report Part A

1. One line per viewer is enough, for example "Reader: all fine. Editor: A1.4 did nothing.
   Browser: A2.2 can't pick, rest fine."
2. Your answer to A4.3: route (a) or route (b).
3. Send back the copies you saved (A2, A3 and A4) in a chat message. Triya reads them back to
   confirm the values, pictures and signatures survived.
