# Spike S40 — Small marks in the overlay (M16-07)

Task M16-07 of [docs/plan/M16.md](../../docs/plan/M16.md) §7 (D-99, Q24, Q25; ADR-039). Input for
**ADR-039 Amendment 4**. The spike runs the app's own pipeline (real PDFium, the Work worker's
material code, the Compare worker's handlers and the session, in process, as the corpus suite
does) on every overlay pair of the comparison corpus, and on whole-sheet rasters for routes the
app does not build. No owner gate in the plan.

**Verdict: works, route 1 (a second look where ink differs).** Where the first look (150 dpi,
2 px at Normal) saw one-sided ink it does not already list, the sheet is drawn again at 300 dpi in
small windows and counted by the same detector. At Normal it outlines **all 72 seeded changes**
of the new pair 20 (a changed digit, a decimal point added, removed or moved, a minus sign added
or removed; 1.8, 2.5 and 3.5 mm; as text, as curves, and as curves re-plotted 3.7 mm across), the
two control sheets report **nothing**, and on every one of the 21 overlay pairs **every entry of
1.2.0 is listed unchanged, with its key**; nothing new appears outside pair 20. The comparison
targets of ARCHITECTURE §12 are kept with a wide margin. Collating (Group nearby) shortens the
lists: pair 01 from 31 to 12 entries at Normal, pair 19 from 28 to 10 (its hatch from 19 outlines
to one), pair 17 from 26 to 9.

Run it with `S40=<sections> npx vitest run spikes/s40-small-marks/s40.test.ts` (skipped without
`S40`); sections: `baseline`, `resolution`, `route`, `cost`, `blobs`, `preview` (PNG sheets with
the entries outlined, `S40_PAIRS`, `S40_GROUP`), `dump` (every entry of every pair; run on the
1.2.0 code it made `out/old-dump.json`, which `route` and `blobs` compare against). Results go to
`spikes/s40-small-marks/out/` (git-ignored).

## Files

| File             | What it is                                                                                          |
| ---------------- | --------------------------------------------------------------------------------------------------- |
| `harness.ts`     | PDFium set-up, the app's pipeline on a corpus pair (with raster cost counters), whole-sheet rasters |
| `s40.test.ts`    | The sections above: seeds found, strays, entries kept, lost and new against 1.2.0, time             |
| new pairs 20, 21 | `e2e/fixtures/comparison-corpus/smallMarks.ts`, built by `npm run corpus` like every pair           |

## The new pairs (self-made, in the corpus)

- **Pair 20, pipe support schedule, A2, five sheets.** Three schedule blocks at 3.5, 2.5 and 1.8 mm
  with eight seeded changes each: QTY 5 → 3, 3 → 8, 1 → 7; ELEV 4.200 → -4.200 (minus added),
  -0.350 → 0.350 (minus removed); LOAD 15 → 1.5 (point added), 2.5 → 25 (point removed),
  12.50 → 125.0 (point moved); and a note "FIXING BOLT M12 x 40" → "M16 x 50 & WASHER". Sheet 1
  as real text; sheet 2 as stroke-font curves (as CAD exports draw text); sheet 3 a dense
  unchanged table (half text, half curves); sheet 4 an unchanged framing plan; sheet 5 sheet 2's
  curves with Rev B re-plotted 3.7 mm across and 2.1 mm down (so it is drawn through an
  alignment).
- **Pair 21, the same schedule as a scan**: sheet 2 rasterised by our own stroke rasteriser at
  200 dpi, 1-bit, with specks and dropouts; Rev B turned 0.15° and shifted. Reported, not gating.

## 1.2.0 on the new pairs (`baseline`)

| Sheet               | Normal                                                                                              | High               |
| ------------------- | --------------------------------------------------------------------------------------------------- | ------------------ |
| 20/1 text           | 24 of 24 (the text layer finds them)                                                                | 24 of 24           |
| 20/2 curves         | **18 of 24**: 5 → 3 and 3 → 8 at 2.5 mm; 5 → 3, 3 → 8, 1 → 7 and the minus removed at 1.8 mm missed | 22 of 24           |
| 20/3, 20/4 controls | nothing                                                                                             | nothing            |
| 21 scan             | 22 of 24, 49 other entries (paper noise)                                                            | 24 of 24, 35 other |

A changed digit mostly covers the old one, and a decimal point or minus sign sits within 2 px of
its neighbours at 150 dpi, so their ink stays inside Normal's tolerance. High (1 px) still misses
two at 1.8 mm.

## Routes compared

**Route 0: the whole sheet at 300 dpi** (`resolution`). Finds 48 of 48 on sheets 1 and 2, but takes
2.5 to 4 times as long on every pair (pair 18 744 → 2694 ms, pair 13 2361 → 9254 ms in Node), and
at High lists 13 entries on pair 15 (the same drawing plotted at A1 and A3) and 3 more on pair 08
that are not changes; scans get 32 more strays. Dropped.

**Route 1: a second look where ink differs** (`route`, `cost`; built). Kept. Details below.

**Route 2: ink blobs** (`blobs`; not built). Each side's ink in connected pieces at 150 dpi; a piece
is a change when the other side has no piece with the same box (±1 px) and shape (overlap at the
best ±1 px shift). With overlap 0.9 it finds all 72 seeds on pair 20 (re-plotted sheet included),
no strays, controls clean, pair 16 clean. But on **pair 15** (the same drawing at A1 and A3) 1,354
to 1,512 pieces have no match, since a scaled plot changes every piece's shape; pair 08 (hairlines,
5.5 pt micro-text) gets 10 to 28 entries 1.2.0 does not have; it labels whole sheets (0.25 to 3 s
a sheet more, and not banded) and a piece touching a line hides its change inside the line's
piece. Dropped.

**Route 3: the pages' own paths** (not built; reasoned). Both sides' path segments in B's frame,
matched within a tolerance. It would see a changed glyph drawn as curves exactly, but real text is
not in the paths (the text layer already covers it), and what is drawn is not what is in the
content: paths under a white fill, clipped away or on a hidden layer would read as changes, the
same drawing re-exported with paths cut differently (dashes, hatching, joined polylines) would
read as changes, and a scaled plot (pair 15) needs a tolerance per scale. Raster ink is what the
reviewer sees, so the detector stays on ink.

## Route 1 in detail

- **Where.** A sheet compared **as is** (A drawn with no transform): both rasters share the pixel
  grid, so every cell with one-sided ink at any distance is a candidate. A sheet drawn **through
  an alignment**: every edge may be a pixel off, so only cells with ink 2 px or more from the
  other side's (what High counts) are candidates. Cells of regions Normal already lists, and the
  cells next to them, are left out (what the second look finds there is that entry's edge). Not on
  scans: paper noise keeps the first look's tolerance (pair 21 is unchanged from 1.2.0).
- **How.** Candidates within 2 cells share a window; overlapping windows merge; a window is its
  cells' box plus one cell, drawn band by band (at most 4 Mpx a band) by the Work worker's
  `compareRaster` with `left` and `cols`, and counted by the same `DiffDetector` with 6 px cells
  at 300 dpi (the sheet's 3 pt cells). Nothing but the window's band and two label rows is held;
  the counts are kept per sheet cell next to the first look's.
- **Tolerance.** Normal 2 fine px (half the first look's distance), High 1, Low keeps the first
  look only; a second-look region needs 6 fine pixels and is dropped when it is within 3 pt of a
  first-look entry. So the first look's entries are found exactly as before, keep their keys, and
  ticks saved before 1.3.0 still apply.
- **Text height** for collating: the words' height where the text layer has words; else the
  tallest glyph-like piece of ink (1 to 20 pt tall, at most twice as wide as tall) the second look
  saw in or next to the change; else the change's smaller side; between 2 and 10 pt.

| Measure (Node, in process)               | Result                                                                                         |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Pair 20 seeds at Normal (sheets 1, 2, 5) | 24, 24 and 24 of 24; no other entry; sheets 3 and 4 nothing                                    |
| 1.2.0 entries on pairs 01 … 21           | every one listed unchanged (kept 505, lost 0); new entries only on pair 20 (13)                |
| Pixels drawn again                       | at most 0.6 Mpx a pair; the ARCH E pair 13 0.5 Mpx (32 Mpx before settled cells were left out) |
| Scan pair 21                             | as 1.2.0 (no second look): 22 of 24 at Normal; 21 entries grouped (65 ungrouped)               |

**In the app** (`e2e/perf/compare-acceptance.spec.ts`, Chromium, this container, one run each):

| Pair                        | 1.2.0 first sheet / all listed  | 1.3.0 first sheet / all listed  | Target (§12)      |
| --------------------------- | ------------------------------- | ------------------------------- | ----------------- |
| 18, A1 sheet                | 483 ms / 1,309 ms               | 504 ms / 1,334 ms               | 3 s / 2 s a sheet |
| 17, five A3 sheets          | 437 ms / 1,298 ms (260 a sheet) | 425 ms / 1,269 ms (254 a sheet) | 3 s / 2 s a sheet |
| 10, four mixed sheets       | 361 ms / 1,264 ms (316 a sheet) | 410 ms / 1,246 ms (312 a sheet) | 3 s / 2 s a sheet |
| 14, dense A1 (reported)     | 553 ms / 1,872 ms               | 697 ms / 2,021 ms               | reported          |
| 13, ARCH D and ARCH E       | 663 ms / 3,007 ms               | 521 ms / 3,381 ms               | reported          |
| 20, five A2 schedule sheets |                                 | 505 ms / 2,851 ms (570 a sheet) | 3 s / 2 s a sheet |

No main-thread task over 100 ms (the spec's guard). Single runs vary by about ±15 % here.

## Group nearby (Q25)

Changes whose boxes are closer than 0.5 (Tight), 1 (Normal) or 2 (Wide) text heights, the larger
of the two, join (transitively) into one entry: its box is the union, its words in reading order,
its kind from both sides' pixels, its key the first part's with "+n", and it names its parts' keys.
The minimum size applies after collating. On pair 20's curves sheet: 33 entries ungrouped, 32
Tight, 28 Normal, 16 Wide; a changed 4 → 5 (two outlines, its top and its foot) is one outline at
Normal; "M16", "50" and "& WASHER" are 2.5 and 3.5 text heights apart and stay three entries,
even at Wide (on sheet 1 the text layer joins the line's words into one entry, as in 1.2.0). Previews (`preview`) showed pair 01's flange view merging into one box at Normal
where 1.2.0's boxes overlapped, and pair 19's revision table rows merging per column.

## Decisions for M16-07

1. Route 1, as above; routes 0, 2 and 3 dropped for the reasons given.
2. Group nearby default **Normal**; presets keep it (a preset from before 1.3.0 gets Normal); a
   comparison file keeps it, and a file from before 1.3.0 opens **ungrouped, as saved** ("Off",
   offered only then).
3. Ticks are kept by the parts' keys: a collated entry is ticked when every part is, and ticking
   it ticks every part, so ticks hold whatever the grouping.
4. The corpus suite's M12 tests list ungrouped (each checks one change); pair 20 and Group nearby
   have their own tests.
