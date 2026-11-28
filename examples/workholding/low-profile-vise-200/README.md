# Low-profile vise 200 mm

A new native LienCAM kernel model, reconstructed from measured reference
geometry. The supplied reference STEP was neither edited nor copied here.
All coordinates and dimensions below are mm in the source assembly frame.

| Feature | Original | Defeatured | Deviation |
| --- | --- | --- | --- |
| Base envelope XYZ | 200 x 80 x 15 | 200 x 80 x 15 | 0 on each axis |
| Fixed jaw envelope XYZ | 20 x 80 x 21 | 20 x 80 x 21 | 0 on each axis |
| Fixed jaw X, Z bounds | 0..20, 15..36 | 0..20, 15..36 | 0 |
| Moving jaw envelope XYZ | 20 x 80 x 26 | 20 x 80 x 26 | 0 on each axis |
| Moving jaw X, Z bounds at 140 opening | 160..180, 10..36 | 160..180, 10..36 | 0 |
| Stop block X, Y, Z bounds | 180..200, 0..80, 10..36 | 180..200, 0..80, 10..36 | 0 |
| Lower opposed faces X | 20, 160 | 20, 160 | 0 |
| Upper opposed faces X | 16, 164 | 16, 164 | 0 |
| Jaw step height Z | 30 | 30 | 0 |
| Base rail side faces Y | 10, 70 | 10, 70 | 0 |
| Base rail relief floor Z | 10 | 10 | 0 |
| Base rail relief starts X | 20 | 20 | 0 |
| Moving/stop guide faces Y | 9.7, 70.3 | 9.7, 70.3 | 0 |
| Moving/stop underside seat Z | 15 | 15 | 0 |
| Clearance each side of guide | 0.3 | 0.3 | 0 |
| Lower-face current opening | 140 | 140 | 0 |
| Lower-face opening with jaw and anchor grouped | 0..140 | 0..140 | 0 |
| Fixed jaw bores/counterbores diameter | 4.4 / 8.2 | 4.4 / 8.2 | 0 |
| Moving/stop bores/counterbores diameter | 4.5 / 8.2 | 4.5 / 8.2 | 0 |
| Jaw counterbore floor Z | 26 | 26 | 0 |
| Long base slot centers X, Y | 25..185; 20, 60 | 25..185; 20, 60 | 0 |
| Long base slot width / underside width | 4.2 / 7.2 | 4.2 / 7.2 | 0 |
| Underside slot/pocket depth | 4 | 4 | 0 |
| Fixed base bores / nut pockets across flats | 3.9 / 7.2 | 3.9 / 7.2 | 0 |
| Central base bores / counterbores diameter | 7 / 14 | 7 / 14 | 0 |
| Central base hole centers X at Y=40 | 53.5, 72.5, 96.5, 127.5, 139.5, 182.5 | Same | 0 |
| Central counterbore floor Z | 12 | 12 | 0 |
| Stop transverse bores diameter, Y, Z | 3.9; 13, 67; 29 | Same | 0 |
| Cosmetic edge rounds | R3 where present | Sharp | Removed |
| Logos, lettering, brand marks | Excluded from reconstruction | None | Removed if present |

The two overlapping central counterbores retain their circular union, not an
invented through-slot. All mounting drillings, slots and nut pockets are retained.
Cosmetic R3 edge rounds are omitted; no collision-critical jaw/rail dimension
above is rounded or scaled. Bounds are compared with the original imported
geometry to tighter than 0.01 mm; named face planes are checked to 0.001 mm.

## Files and use

- `low-profile-vise-200.step`: four solids, Base, Fixed jaw, Moving jaw, Stop block.
- `low-profile-vise-200.workholding.json`: reusable vise, signed +X slide, 0..140 mm.
- `README.md`: this dimension comparison and reproduction instructions.

Import the workholding file through the existing workholding import command.
The rigid fixed component contains Base + Fixed jaw. The moving
component contains Moving jaw + Stop block. At zero the lower faces meet at X=20; at 140
the stop rear reaches the rail end at X=200. The upper faces have an 8 mm
larger separation because of the two 4 mm steps.

The definition groups the jaw and repositionable stop as one moving unit. The
stop is repositioned and bolted for actual clamping; this single joint models
the ordered positioning envelope, not two independent physical motions. A lead
screw was not present in the supplied assembly; 140 mm is not a screw-stroke
or machining-capacity certification. No starter example is rewired by this work.

## Reproduce and verify

Run from the repository root in PowerShell:

```powershell
$env:VISE_WRITE_EVIDENCE = "1"
$env:WRITE_EVIDENCE = "1"
npx vitest run src/tests/evidence/WO-3467/low-profile.test.ts --reporter=verbose
Remove-Item Env:VISE_WRITE_EVIDENCE
Remove-Item Env:WRITE_EVIDENCE
npx vitest run src/tests/evidence/WO-3467/low-profile.test.ts --reporter=verbose
```

Construction uses `tools/workholding/build-low-profile.ts`, calling the same
GeomService native extrusion/cut kernel used by the product. The test exports
STEP, sets only generic STEP metadata labels, re-imports through the production
STEP importer, and tessellates the four BREP solids. As in the accepted study,
the two stationary tessellations are concatenated into the fixed display row
and the jaw/stop tessellations into the moving row before make/export; the current UI has no multi-body
Make a vise selection. Only browser persistence caches are replaced in the test.

The real makeVise, exportWorkholdingFile, importWorkholdingFile,
setWorkholdingJointValue and resolveWorkholding actions prove 140 -> 0 -> 70
-> 0 mm. Every moving vertex translates only along +X and every stationary
vertex remains fixed. The committed STEP is also compared to a fresh native
build, ignoring only the writer timestamp; committed tessellations and the
exported workholding file are compared on ordinary verification runs.

Round 4: this is one of seven reusable generic vise options. The production-import
[picture overview](../../../src/tests/evidence/WO-3467/pictures/round4-overview.png)
shows each option; orange marks the whole moving group. Availability in the
product example picker is a separate wiring task.
