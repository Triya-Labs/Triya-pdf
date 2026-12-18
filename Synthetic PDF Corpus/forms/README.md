# Form corpus (self-made)

Files for the new form fields of version 1.3.0 (M16, D-96). The owner pack of spike S37 (M16-02) is
in `interop/`, written by `npm run spike:s37`; never edit these files by hand.

| File                         | What it holds                                                                                |
| :--------------------------- | :------------------------------------------------------------------------------------------- |
| `S37_1_buttons.pdf`          | A text field, a check box and ten push buttons: the four actions, looks, tooltip, visibility |
| `S37_2_image_fields.pdf`     | Three image fields: one empty, a wide photo in a square box, a badge with transparent parts  |
| `S37_3_date_fields.pdf`      | Four date fields, one per format; two filled                                                 |
| `S37_4_signature_fields.pdf` | Three empty signature fields; 2 and 3 hold a visual signature by route (a) and route (b)     |
| `S37_5_signed_elsewhere.pdf` | `S37_4` with Signature2 and Signature3 certificate-signed by a self-made test certificate    |

`S37_5` is rebuilt only where pyHanko is installed (see
[spikes/s37-form-fields/RESULTS.md](../../spikes/s37-form-fields/RESULTS.md)), with a new test key
each time. The checks and the owner's checklist are in `spikes/s37-form-fields/`.
