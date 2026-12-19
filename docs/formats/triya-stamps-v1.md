# Triya PDF stamp collection — format, version 1

**Status: version 1.** Written by M16-13 (D-98, [ADR-039](../adr/039-m16-stamps-print-forms.md)
Amendment 2) when the person exports My stamps (for now from the warning before **Clear all local
data**). M16-15 adds Export and Import in the Stamps Palette and may add fields an older reader can
ignore; any other change gets a new `version`, and the app refuses a version it does not know.

A collection is **plain JSON** (UTF-8), named `<name>.triya-stamps.json`. It holds stamp
**designs**, never pictures of them, never a placed stamp's values, and never the answers the
person last typed into a stamp's blanks (those stay on the device). Import reads it as data only:
nothing in it is run (rule 4).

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

| Field      | Type   | Meaning                                                             |
| ---------- | ------ | ------------------------------------------------------------------- |
| `format`   | string | Always `"triya-stamps"`.                                            |
| `version`  | number | `1`.                                                                |
| `name`     | string | The collection's name; Import makes it a named set.                 |
| `exported` | string | ISO 8601 time of export (information only).                         |
| `stamps`   | array  | At most 500 entries, each `{ "name": string, "design": <design> }`. |

A stamp's `name` is at most 80 characters.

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
