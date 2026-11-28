Current fix-round evidence and the answered Owner card: [V2 report](v2/README.md).
The receipt below is historical; its full-sentence two-row Jog layout was rejected.

# P3-12: machine text clipping

Machine definition choices and Jog status/readouts clip -> all text reads whole at
1680x979 and 3840x2160, DPR 1, New UI, dark theme.

The [V2 fix-round receipt](v2/README.md) extends this original empty/offline
evidence with loaded simulator states, the live layout card and serial #1985
integration. Its strict no-scroll qualification is NOT READY; the original
unconditional completion claim is superseded.

The real application is opened through Vite. The fixture uses an offline UCCNC
machine definition and an enabled gamepad session. No hardware is connected.

## Measured before -> after

| Surface | Before | After |
| --- | --- | --- |
| Home at | "At min" needs 41.79 px; 30/31 px available. "At max" needs 44.95 px. | 45 px available, both read whole. |
| Slaved to | "None" needs 33.96 px; 26/27 px available. | 34 px available, reads whole. |
| Jog | Status needs 198 px; 125/157 px available. Feed extends outside the header. | Status has its own 260/297 px row. Status and mode/feed have no clipped text bounds. |
| Jog header height | 29 px | 45 px |

The select minimum follows its intrinsic option size, including the styled
picker's padding and arrow. Jog wraps the full status below its controls and
reserves the mode/feed readout's content width. The rules apply to the New UI.

## Screens

| Surface | Before | After |
| --- | --- | --- |
| Machine, 1680x979 | [Before](before/main-control-machine-1680x979.png) | [After](after/branch-control-machine-1680x979.png) |
| Jog, 1680x979 | [Before](before/main-control-main-1680x979.png) | [After](after/branch-control-main-1680x979.png) |
| Machine, 3840x2160 | [Before](before/main-control-machine-3840x2160.png) | [After](after/branch-control-machine-3840x2160.png) |
| Jog, 3840x2160 | [Before](before/main-control-main-3840x2160.png) | [After](after/branch-control-main-3840x2160.png) |

Each folder includes measured facts and screenshot/source hashes in
`provenance.json`. Before is clean product source at
`9a4b542772fa5cdf438ee9008f4805e8df5d58a4` (source hash `6da63abf2089`).
After is that commit plus the CSS fix (source hash `e445185c9480`).
The test file is excluded from product source identity.

## Defect proof

One browser regression checks both surfaces at the requested sizes. Select text
is measured with its computed font against the actual padded content width.
Jog text ranges are checked against the header and clipping ancestors.

```powershell
$env:MACHINE_TEXT_CAPTURE_PHASE = 'before'
node node_modules/vitest/vitest.mjs run src/tests/ui2-layout/machineText.p3-12.test.ts
# Without the CSS fix: assertion fails on both surfaces at both sizes.

$env:MACHINE_TEXT_CAPTURE_PHASE = 'after'
node node_modules/vitest/vitest.mjs run src/tests/ui2-layout/machineText.p3-12.test.ts
# With the CSS fix: 1 test passes; no clipped choices or Jog text ranges.
```

Captures are regenerated in `.test-scratch/p3-12/<phase>` using the shared
delete-before-write provenance helper, then copied here. The negative control
was captured before changing product source; no negative-control mutation remains.

The saved images use `main-control-*` / `branch-control-*` names for the existing
SCREENS gate; these are the same captured PNG bytes, not additional captures.

## Focused checks

The related-file query selects 349 files through the shared UI imports. Per the
job's 150-file fallback, verification uses its 11 related CAM/post files plus the
CSS readers/reference checks and the browser regression above. Nine of those 11
CAM/post files had passed before the large related run was stopped; the two
remaining files also pass. The initial run completed 126 files without a test
failure; it is not reported as a completed 349-file run.

The direct checks pass for Control readability, glyph/label pairs, preview
layers, spindle header layout, token rules, reference folders and All settings
fill. The reference-folder check initially failed on Windows: URL `.pathname`
invented a leading slash before the drive letter although the folder exists.
This was TEST-WRONG; converting with `fileURLToPath` fixes the measuring code,
and all eight tests in that file pass. Product source and screenshots are
unchanged by that test repair.
