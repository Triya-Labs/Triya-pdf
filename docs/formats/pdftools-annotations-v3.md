# Triya PDF annotation export — JSON format, version 3

Written by Comment → Export Comments → JSON since M15-15 ([ADR-036](../adr/036-m15-layers-links-pages.md)
Amendment 3, D-88), and read by Comment → Import Comments. Version 3 is
[version 2](pdftools-annotations-v2.md) plus what Triya PDF keeps **beside** the markups, so an
import gives back the same measurements, not only the same markups:

- each markup's **Triya data** entry (the measuring tool, label, count group and number, cutouts,
  volume depth, the points of an Angle, Radius or Diameter, its own units and decimals; a
  summary table's scope),
- each markup's **original author** (M15-04),
- each markup's **layer** (M15-05) and the layer tree it sits in,
- the **scales and viewports** of the pages that have exported markups.

Import still reads versions 1 and 2 (frozen, unchanged) and refuses any other version.

- Encoding: UTF-8 JSON, one object. Dates are ISO 8601 strings in UTC. Page numbers are 1-based.
- Readers must ignore fields they do not know.

```jsonc
{
  "format": "pdftools-annotations",
  "version": 3,
  "exported": "2026-11-30T12:00:00.000Z",
  "document": { "name": "plan.pdf", "pages": 12 },
  "annotations": [
    {
      // every field of a version 2 record (number, page, id, type, author, replies,
      // states, annotation, …), and:
      "triya": {
        "author": "Ana de Vries", // optional: the original author (see below)
        "data": { "dict": { "T": { "name": "Count" }, "G": { "text": "Door" }, "N": 7 } }, // optional
        "layer": 1, // optional: index into "layers"
      },
      "replies": [{/* a version 2 reply, with its own optional "triya" (author only) */}],
    },
  ],
  "pdfPages": [1, 4],
  "pdf": "JVBERi0xLjcK…",
  "layers": [
    { "name": "Site", "parent": null, "on": true, "locked": false },
    { "name": "Quantities", "parent": 0, "on": true, "locked": true, "print": "never" },
  ],
  "scales": [{ "page": 1, "vp": [{ "dict": { "Type": { "name": "Viewport" } /* … */ } }] }],
}
```

## Ids

`id` (and a reply's `id`, `inReplyTo`, a state's `inReplyTo`, and the model's `id` and
`inReplyToId`) is the markup's `/NM` **in `pdf`**. A markup that has no `/NM` in the document
gets one when `pdf` is made, and the record carries that id, so the records, `triya` and `pdf`
always name the same markup.

## `triya`

Optional on every record and reply; absent when there is nothing to carry.

- `author` — the markup's original author as the document records it (`/PieceInfo /TriyaPDF
/Private /Authors`, M15-04). On import it is kept as the original author of the new markup,
  never replaced by the person importing.
- `data` — the markup's entry in the page's Triya data (`/PieceInfo /TriyaPDF /Private /Items
/<NM>`), as a PDF value in wire form: `null`, booleans, finite numbers, `{ "name": … }`,
  `{ "text": … }`, `{ "hex": … }`, arrays and `{ "dict": { … } }`. References are not allowed.
  The points it holds (`P`, `Rc`, `Ho`) are in the page's user space.
- `stamp` — for a Triya stamp (M16-13, D-98), its entry in the page's Triya data
  (`/PieceInfo /TriyaPDF /Private /Stamps /<NM>`): the design it was drawn from, with its
  `{token}`s, and the values filled in (`/Lv`), in the same wire form as `data`. Its `Rc` is the
  stamp's `/Rect` when exported, in the page's user space.
- `layer` — the index in `layers` of the markup's layer.

## `layers`

The markup layers the exported markups are on, with the layers above them, in the order of the
Layers panel. `parent` is the index of the layer it sits under (always an earlier one) or `null`
at the top. `on` is the layer's default visibility, `locked` its lock, `print` is `"never"` or
`"only"` when the layer is not printed as shown. Names are trimmed and not empty.

## `scales`

For each page with exported markups that has scales or viewports: `page` (1-based) and `vp`, the
page's `/VP` entries as written in the document (wire form, no references).

## Import

The markups are copied from `pdf` as in version 2 (one undo step, saved by the next Ctrl+S, which
stays incremental). Then, in the same undo step:

1. Each markup's `data` is staged in its new page's Triya data under the `/NM` it has in the
   document. A markup placed on a page with another box moves its entry's points with it and gets
   a new fingerprint (`F`).
2. Each stamp's `stamp` is staged the same way (`/Stamps`), unchanged wherever it lands, so it
   stays a Triya stamp whose values can be changed.
3. Each `author` is kept as that markup's original author.
4. Each markup goes on its layer: the layer is found by its path of names (case-insensitive,
   under the same parent) or made, with the `on`, `locked` and `print` the file gives it. A layer
   the document has already keeps its own state.
5. Each page that received markups gets the scales and viewports of `scales` it lacks: its scale
   (the whole-page viewport) when it has none, and each detail viewport whose name it lacks. A
   scale or viewport the page has already is **never changed**: when the file's differs, the
   page's is kept and the import says how many were kept.

Count groups join by name: a count's group is its `G` text. Every imported markup is announced
as a new markup, as for any markup added to the document.

A markup whose `/NM` is already in the document is skipped (a duplicate), as in version 2.

Validation on import: `layers`, `scales` and every `triya` are checked whole: a layer with an
empty name or a `parent` that is not an earlier layer, a `layer` index that is not in `layers`, a
`page` below 1, a `vp` entry that is not a dictionary, an `author` that is not text, or a value
with a reference refuses the file ("damaged"). A version 1 or 2 file never carries these parts.
