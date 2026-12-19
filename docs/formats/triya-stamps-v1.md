# Triya PDF stamp collection — format, version 1

**Status: version 1.** Written by M16-13 (D-98, [ADR-039](../adr/039-m16-stamps-print-forms.md)
Amendment 2) when the person exports My stamps from the warning before **Clear all local data**,
and since M16-15 by **Export Stamps…** in the Stamps Palette (the selected stamp or a whole set)
and read by **Import Stamps…**. M16-15 added the optional `picture` entry, which a reader of the
first files leaves out; any change an older reader cannot ignore gets a new `version`, and the app
refuses a version it does not know.

A collection is **plain JSON** (UTF-8), named `<name>.triya-stamps.json`. Each stamp is a
**design** (drawn by the app) or a **picture** (a PNG, a JPG or a one-page PDF the person made a
stamp from). It never holds a placed stamp's values or the answers the person last typed into a
stamp's blanks (those stay on the device).

## Import

Import reads the file as data only: nothing in it is run, and nothing is fetched (rule 4). The
Work worker parses it and checks it field by field:

- a file over 64 MB, or one that is not JSON with `"format": "triya-stamps"`, is refused;
- a `version` above 1 is refused ("made by a newer version");
- at most 500 stamps are read; a stamp that is neither a valid design nor a valid picture is left
  out and counted, and the person is told how many;
- a picture's bytes must be what its `type` says (checked by their first bytes, never by a name),
  at most 20 MB; a PDF picture is opened like any file chosen with From File: one that needs a
  password or forbids copying its content is left out (rule 9);
- the stamps are added as a **set of their own**, named by `name` (a name already in use gets a
  number: "Site office stamps (2)"), next to My stamps in the gallery and the palette. Their names
  are kept as written. **Delete Set…** removes the set.

## Example

```json
{
  "format": "triya-stamps",
  "version": 1,
  "name": "My stamps",
  "exported": "2026-12-19T05:40:00.000Z",
  "stamps": [
    {
      "name": "Approved, checked",
      "design": {
        "layout": "signoff",
        "title": "APPROVED",
        "rows": [
          { "label": "Name", "cells": ["{name}"] },
          { "label": "Date", "cells": ["{date}"] },
          { "label": "Checked by", "cells": ["{Checked by}"] }
        ],
        "shape": "rounded",
        "border": "single",
        "symbol": "tick",
        "color": "#0000c0",
        "titleFont": "inter",
        "bodyFont": "barlowcondensed",
        "dateFormat": "dmony"
      }
    }
  ]
}
```

## Top level

| Field      | Type   | Meaning                                                            |
| ---------- | ------ | ------------------------------------------------------------------ |
| `format`   | string | Always `"triya-stamps"`.                                           |
| `version`  | number | `1`.                                                               |
| `name`     | string | The collection's name; Import makes it a named set.                |
| `exported` | string | ISO 8601 time of export (information only).                        |
| `stamps`   | array  | At most 500 entries, each `{ "name": string, "design": <design> }` |
|            |        | or `{ "name": string, "picture": <picture> }`.                     |

A stamp's `name` is at most 80 characters.

## Picture

```json
{
  "name": "Company seal",
  "picture": { "type": "png", "width": 180, "height": 90, "data": "iVBORw0KGgo…" }
}
```

| Field    | Type                           | Meaning                                                     |
| -------- | ------------------------------ | ----------------------------------------------------------- |
| `type`   | `"png"` \| `"jpeg"` \| `"pdf"` | What `data` is. A PDF's first page is the stamp (a vector). |
| `width`  | number                         | The stamp's own width when placed, points (at most 2000).   |
| `height` | number                         | Its height, points (at most 2000).                          |
| `data`   | string                         | The file's bytes in base64 (standard alphabet); ≤ 20 MB.    |

## Design

The same design a placed stamp keeps in its page's Triya data (`src/model/stamps/triyaData.ts`)
and My stamps keeps on the device. A reader checks it field by field (`designFrom` in
`src/model/stamps/design.ts`): texts are cut to their limits and control characters dropped, an
unknown font is replaced by the default, unknown fields are ignored, and a design without a
layout, a title or a colour is refused.

| Field        | Type                                | Meaning                                                                                                                |
| ------------ | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `layout`     | `"word"` \| `"signoff"` \| `"date"` | Word: a title, a subtitle and a line of values. Sign-off: a header over up to four rows. Date: a caption over a date.  |
| `title`      | string (≤ 80)                       | The word, the sign-off header or the date caption.                                                                     |
| `subtitle`   | string (≤ 120), optional            | Word layout.                                                                                                           |
| `values`     | string (≤ 160), optional            | Word layout: one line such as `"{name} · {date}"`.                                                                     |
| `rows`       | array (≤ 4), optional               | Sign-off: `{ "label": string (≤ 40), "cells": [string (≤ 80), …] }`, at most two cells.                                |
| `date`       | string (≤ 80), optional             | Date layout: usually `"{date}"`.                                                                                       |
| `time`       | string (≤ 80), optional             | Date layout: usually `"{time}"`.                                                                                       |
| `shape`      | string                              | `rectangle`, `rounded`, `oval` or `none`.                                                                              |
| `border`     | string                              | `single`, `double`, `heavy` or `dashed`.                                                                               |
| `symbol`     | string, optional                    | `tick`, `cross`, `arrow`, `clock`, `lock`, `warning`, `information` or `star`.                                         |
| `color`      | string                              | `#rrggbb`; the stamp's one colour.                                                                                     |
| `titleFont`  | string                              | A font library id (`inter`, `barlowcondensed`, …); fonts that ship with the app only.                                  |
| `bodyFont`   | string                              | As `titleFont`, for everything else.                                                                                   |
| `dateFormat` | string, optional                    | How `{date}` is written: `iso` (2026-12-18), `dmy` (18/12/2026), `mdy` (12/18/2026) or `dmony` (18 Dec 2026, default). |
| `timeFormat` | `"24h"` \| `"12h"`, optional        | How `{time}` is written (default `24h`).                                                                               |

### Values and blanks

Words in braces are filled in when the stamp is placed:

| Token         | Filled with                                         |
| ------------- | --------------------------------------------------- |
| `{date}`      | Today, in `dateFormat`                              |
| `{time}`      | Now, in `timeFormat`                                |
| `{name}`      | The reviewer's name (reviewer profile)              |
| `{initials}`  | The reviewer's initials                             |
| `{company}`   | The reviewer's company                              |
| `{file}`      | The document's file name                            |
| `{sheet}`     | The page's sheet number (page labels or sheet list) |
| `{sheetName}` | The page's sheet name                               |
| `{docNo}`     | The document number (asked once per document)       |
| `{rev}`       | The revision (asked once per document)              |

Any other words in braces, such as `{Checked by}`, are a **blank**: the person is asked to fill it
in before the stamp is first placed. A blank's name is the person's own words, in any script.
