# S38 owner check — stamps

Part B of the M16 owner pack (the project's `M16-pack` folder holds the files, the pictures and the
whole checklist; Part A is the S37 form fields). **Files:** `Synthetic PDF Corpus/stamps/interop/`,
all self-made. **Viewers:** Adobe Acrobat Reader ("Reader"), the second desktop PDF editor used for
the earlier checks ("Editor"), and the PDF viewer in Chrome or Edge ("Browser").

Use a fresh copy of each file for each viewer, and never save over the original. The pictures
`S38-chrome-*.png` show what Chrome draws, which is what Triya PDF's engine draws too. The Browser
viewer can only show stamps, so B1.1, B2.1, B3.1 and B4.1 are its whole check. Saved copies the
owner sends back are read with
`node --import ./spikes/shared/ts-ext.ts spikes/s38-stamps/readback.ts <file.pdf> …`.

### B1. `S38_1_stamps.pdf`: vector stamps

1. **Looks right.** Page 1 matches `S38-chrome-1-stamps-p1.png`: 13 stamps in Triya's own modern
   look, with their colours, borders (single, double, heavy, dashed oval, none) and symbols, the
   Hindi line under HOLD POINT, and VOID in a serif font. Page 2 matches
   `S38-chrome-1-stamps-p2.png`: R. Mehta and 19 Dec 2026 on all three.
2. **Sharp.** Zoom to 800 % on any stamp: edges and letters stay crisp (they are drawn, not
   pictures).
3. **Listed sensibly.** In the comments list each stamp shows as a stamp with its words, for
   example "APPROVED / S. Patil · 18 Dec 2026", and no stamp is called "Custom" or "Draft".
4. **Move, resize, turn.** Move APPROVED (top left), make CHECKED BY larger with a corner handle,
   and turn HOLD POINT if the viewer can turn stamps. Each keeps its drawing and stays sharp.
5. **Save a copy** after B1.4 and send it back.
6. **Print preview** shows all the stamps.

### B2. `S38_2_picture_stamps.pdf`: picture stamps

1. **Looks right.** It matches `S38-chrome-2-pictures-p1.png`. The green seal's corners and the
   gaps between its rings are see-through (a PNG with transparency); the photo is a plain JPG;
   the blue seal is a PDF page.
2. **Page area at 800 %.** Zoom to 800 % on the two flange corners at the bottom:
   "Page area as a 300 dpi picture" is a little soft, "Page area as a vector copy" stays sharp
   (as `S38-pdfium-2-area-picture-800.png` and `S38-pdfium-2-area-vector-800.png`).
3. **Move and resize** the green seal: its see-through parts stay see-through. **Save a copy** and
   send it back.

### B3. `S38_3_sixty_sheets.pdf`: one stamp on 60 sheets

1. **Every sheet stamped.** Page through: every sheet has ISSUED FOR CONSTRUCTION above its title
   block, upright and in the same place, on A3 sheets, on A4 sheets 21–25, on the turned sheets
   31–35 and on the cropped sheets 41–45 (`S38-chrome-3-sheets-*.png`).
2. **The odd ones.** Sheet 5's stamp was moved to the middle and made larger. Sheets 7 and 33
   say "Rev D · 19 Dec 2026"; all the others say "Rev C · 18 Dec 2026".
3. **Listed.** The comments list shows 60 stamps, one per sheet.
4. **One moved, the rest stay.** Move and resize the stamp on sheet 1 and on the turned sheet 31.
   The stamps on sheets 2 and 32 do not move or change (all 60 share one drawing). **Save a copy**
   and send it back.

### B4. `S38_4_markup_order.pdf`: markup order (Arrange)

1. **Looks right.** Page 1, bottom to top: red square, APPROVED stamp, blue ink, text box, yellow
   circle, sticky note. Page 2 is the same six after Arrange: the red square is on top of
   everything, and the sticky note is at the very bottom (`S38-chrome-4-order-p*.png`).
2. **Pop-up with its note.** On page 2 open the sticky note's pop-up: it is the note's own text
   ("6 Sticky note: its pop-up stays with it after Arrange").
3. **Comments list order.** Optional: if the viewer has Bring to Front or Send to Back, use it on
   page 1 and save a copy to send back.

### How to report Part B

1. One line per viewer is enough, for example "Reader: all fine. Editor: B1.4 can't turn stamps,
   rest fine. Browser: fine."
2. Whether the stamps' look (B1.1) is right for the built-in stamps, or what to change.
3. Send back the copies you saved (B1.5, B2.3, B3.4 and, if made, B4.3) in a chat message. Triya
   reads them back to confirm each stamp kept its words, its Triya values and its drawing.
