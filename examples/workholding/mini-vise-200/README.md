# Mini vise 200 mm

New geometry built with the product native extrusion/cut kernel, not a copy of
the supplied STEP. Coordinates are mm in the reference assembly frame.

| Feature | Original | Defeatured | Deviation |
| --- | --- | --- | --- |
| Base envelope XYZ | 200 x 80 x 20 | 200 x 80 x 20 | 0 |
| Fixed jaw XYZ | 20 x 80 x 24.88 | 20 x 80 x 24.88 | 0 |
| Moving jaw XYZ | 20 x 80 x 24.88 | 20 x 80 x 24.88 | 0 |
| Stop block XYZ | 20 x 80 x 24.88 | 20 x 80 x 24.88 | 0 |
| Jaw/stop lower and upper Z | 15.13 / 40.01 | 15.13 / 40.01 | 0 |
| Base rail Y faces | 8 / 72 | 8 / 72 | 0 |
| Rail shoulder / top Z | 15.13 / 20 | 15.13 / 20 | 0 |
| Jaw face step Z | 33.51 | 33.51 | 0 |
| Jaw step depth | 3.72 | 3.72 | 0 |
| Lower fixed / moving X | 180 / 80.125920823 | Same | <0.000001 |
| Upper fixed / moving X | 183.72 / 76.405920823 | Same | <0.000001 |
| Current lower-face opening | 99.874079177 | Same | <0.000001 |
| Jaw/stop blind bore diameter / depth | 10 / 7 | 10 / 7 | 0 |
| Slot centers X / Y | 25.2..174.8 / 20, 60 | Same | 0 |
| Slot upper / underside width | 6.4 / 10.4 | 6.4 / 10.4 | 0 |
| Underside slot depth | 7 | 7 | 0 |
| Center bores / counterbores diameter | 6 / 11 | 6 / 11 | 0 |
| Center bore X / Y | 8, 98, 143 / 40 | Same | 0 |
| Center counterbore floor Z | 13 | 13 | 0 |
| All four solid volumes | Reference measurement | Matched | <0.01 mm3 each |
| Cosmetic lettering and branding | None retained | None | Excluded |

The fixed group is Base + Fixed jaw. Moving jaw + Stop block form the moving
group. The opening axis is -X. At opening zero the moving lower face meets
X=180. At opening 140 the stop rear reaches X=0, with both moving solids fully
supported on the 200 mm rail. The upper-face gap is 7.44 mm larger.

The single joint describes the ordered repositioning envelope. The stop is
repositioned and bolted for actual clamping; screw stroke is not supplied or
certified. There are no machine actions in these files.

Import mini-vise-200.workholding.json using the product workholding import.
The STEP has four generically named solids: Base, Fixed jaw, Moving jaw,
Stop block. Existing starter wiring is unchanged.

Verification: src/tests/evidence/WO-3467/mini.test.ts rebuilds the native model,
reimports STEP, compares all four bounds/volumes with reference measurements,
checks jaw/rail planes, makes/exports/reimports through the product store, and
checks every moving vertex at full/closed/half/closed while fixed vertices stay
put. The production-import mesh is pictured in this order's evidence folder.

Round 4: this is one of seven reusable generic vise options. The production-import
[picture overview](../../../src/tests/evidence/WO-3467/pictures/round4-overview.png)
shows each option; orange marks the whole moving group. Availability in the
product example picker is a separate wiring task.
