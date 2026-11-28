# RESULT - PR #1504 SCREENS

Plan step: P2-5 (Owner 2026-11-21 setter: no attach-after flow).
Op row: none (Control workspace UI; no toolpath change).
Approval scope: architect APPROVE 8d543ec82831afb03341b54180ed2bd0d27f77c5 on #1504.
Allowed visible changes: Attach to T1 removed; Measure disabled with a hover reason until a tool is chosen; informational result boxes removed.

## Measure first

Compared the branch against main before changing anything. No CSS files changed.

| Changed production TSX file | Workspace |
|---|---|
| `src/components/machine/ProbingPanel.tsx` | Control |
| `src/components/machine/ProgramPanel.tsx` | Control |
| `src/components/machine/ToolsProbePanel.tsx` | Control |

ControlPage renders ProgramPanel in Main, ToolsProbePanel in Tools, and ProbingPanel in Probing. The capture gate maps all three to Control; all six Control views were captured.

The remaining changed TSX files are:

- `src/tests/machine/angleConfirmRotates.wo2188.test.tsx` - test only; no shipping workspace.
- `src/tests/machine/cancelToolChangeSaysSo.wo2565.test.tsx` - test only; no shipping workspace.
- `src/tests/machine/guidedToolChange.test.tsx` - test only; no shipping workspace.
- `src/tests/machine/measureToolNoT.wo1672.test.tsx` - test only; no shipping workspace.
- `src/tests/machine/measureToolResume.wo3198.test.tsx` - test only; no shipping workspace.
- `src/tests/machine/probeContactReporting.wo1799.test.tsx` - test only; no shipping workspace.
- `src/tests/machine/probeLampEveryProbingScreen.wo2553.test.tsx` - test only; no shipping workspace.
- `src/tests/machine/probeMeasurementWorkflow.wo1799.test.tsx` - test only; no shipping workspace.
- `src/tests/machine/runFromSnapNotice.test.tsx` - test only; no shipping workspace.
- `src/tests/machine/workZeroIsNotAToolLength.wo1995.test.tsx` - test only; no shipping workspace.
- `src/tests/machine/z0ToolZShowNumber.wo2123.test.tsx` - test only; no shipping workspace.

## Source and verification

Main snapshot captured: `b66a347fac00197e7f6b65e40f963e3b45b96f71`.
Initial merge brought in `a863e2133ae7793072aae05114fdc8b5b0ab75b8` as origin/main advanced during setup.
Final refresh merged current origin/main `e44f7cc047e3e015a434f7f3b3942f967497d41f` as merge commit `664750354003f3e47471324e9bf4dbb906ae5ef9`.
The captured main snapshot and both merged main snapshots have the identical src tree `db15031c64b033cd1213881c86facc30f2077ca0`; capture helpers, package files, Vite and TypeScript configurations are also unchanged between them.
The final main refresh changes only architect skill/dispatch tooling; the captured branch and refreshed branch have identical src, capture helpers and build configuration.
Branch captured after clean merge: `0b15a480ddab13c38494df0de378ff0818633434`.
No source files were edited for this evidence job. Only main merges and evidence files were added.
Forced TypeScript: `node --max-old-space-size=8192 node_modules/typescript/bin/tsc -b --force` passed (exit 0) on the merged branch.
This job changes evidence only; it does not rerun the already-reviewed source test budget or claim to clear its earlier residual reds.

## Capture setup

Production New UI, simulator, imported LienCNC V2 on both project and Control session, 1680x979, DPR 1, dark theme.
The unchanged workspaces.mjs capture command uses the same capture-only preload on each source snapshot. It selects the real imported machine profile before the stock journeys and verifies machine names, viewport and DPR before every screenshot.
The stock journeys load toe-clamps G-code, connect/home the simulator, add six macros and show all work offsets. The simulator reports active T0; these workspace snapshots do not repeat the no-tool/completed-measurement states already approved in ../before-no-tool.png, ../after-no-tool.png, ../before-measured.png and ../after-measured.png.
Port 5231 only. Each run uses an isolated .local data folder. Ports 5190-5192 and Documents\LienCAM were not used.
Raw shoot directories/logs remain in .local/setter-screens/ (ignored); committed main-/branch- PNGs and manifests are the capture artifacts.

## Reproduce

Before switching to a captured source snapshot, copy capture-setup.mjs to .local/setter-screens/liencnc-preload.mjs. Then run the stock shoot command on each snapshot with its own data/output directory; the branch command is:

```powershell
$env:LIENCAM_DATA_DIR = Join-Path $PWD ".local/setter-screens/branch-data-clean"
node --import ./.local/setter-screens/liencnc-preload.mjs tools/capture/workspaces.mjs shoot --out .local/setter-screens/branch --only control-main,control-offsets,control-tools,control-probing,control-routines,control-machine --sizes 1680x979 --port 5231
node tools/capture/workspaces.mjs compare --main .local/setter-screens/main --branch .local/setter-screens/branch --out docs/design/setter-no-attach/screens --only control-main,control-offsets,control-tools,control-probing,control-routines,control-machine
```

## Visual result

SCREENS coverage: missing -> present for Control, with all six views at 1680x979, DPR 1.
All six compare rows round to 0.0% of pixels changed; zero page/layout scrollbars on main and branch; no captured page errors.
Inspected all six comparison sheets and checked exact image differences.
Offsets, Tools, Routines and Machine PNGs are byte-identical.
Main differs only in console timestamp glyphs: 233 pixels in x=450..482, y=886..897.
Probing differs only in console timestamp glyphs: 172 pixels in x=499..527, y=933..942.
These are ordinary capture-time text changes; nothing changed position. No differences beyond the three approved behavior changes were found in layout or controls. No UI fixes were made.
The three approved behavior changes are exercised by the previously approved state-specific captures one directory above; the stock workspace journey has T0 active and no completed probe result, so it does not display those changed states.

No approved workspace reference exists for these Control views; comparison is against the captured main snapshot, whose product/capture inputs equal the merged main.
SCREENS evidence alone does not mark the overall PR gate green or change its review/readiness state. The architect still rechecks the new head.
