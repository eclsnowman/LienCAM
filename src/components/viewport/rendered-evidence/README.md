# P2-RENDER-MODE - round 4

Material lives on the part's Appearance. The Show card keeps only the five
Look choices; the extra Display Mode row and its surface controls are gone.

- `round4-part-appearance.png`: Full Suite, New UI Design, Plate selected,
  Appearance open with copper, brushed finish, size 1, intensity 1, angle 45 deg.
- `round4-two-materials.png`: the same project in Rendered; Plate is copper,
  while the other three solids are aluminium. The production renderer's actual
  material colors are checked against those assignments.
- `round4-look-only.png`: the Look row without an additional Display Mode row.

All three are freshly generated, unedited 1680x979 browser captures. The
Appearance capture waits for both the ready kernel and a visible model body,
then selects that body through its New UI tree row.

`round4-results.json` records source identity, GPU, assignments and all three
0-changed-pixel checks: retained original baseline, Rendered round trip, and
+ Edges after changing the part's material. One development StrictMode startup
cancellation is retained in `recoveredDevDiagnostics`; the runtime subsequently
reaches ready with the visible body. No other browser errors are accepted.

The two optional fields are `material` and `finish` on ImportedGeometry and
ModelItemRecord (Design parts). `finish` carries its kind, size, strength and
angle. Existing project serialization preserves both records by spreading
those fields; the round-trip test uses the real Save and Open actions.
STL/OBJ edits write their durable geometry row, not the temporary Design
wrapper that is removed when the mesh editor closes. Design solids share the
owning model item's fields across bodies and placed copies.

The inherited machining material comes from `Setup.stock.material`, read from
the first containing setup in project order. For an unassigned or unrecognized
stock material, `project.designSettings.materialId` supplies the document
material when recognized, then aluminium is the final fallback. An absent
finish is machined, size 1, intensity 1, angle 0. Other looks ignore the fields.

The browser negative control replaces only the mesh-part target with the old
model-item target. It fails at "Appearance did not persist on the STL part";
no repository source mutation is used.

The five-file follow-up passes all 32 tests, including the material Save/Open
round trip, per-part viewport updates, absence of material controls from Look,
and the missing-stock fallback found by the expanded batch. The final forced
TypeScript build after that fallback is clean.

The one expanded 737-file batch is **not green**: 719 files passed, 18 files
failed, 38 tests failed and 10 worker RPC timeout errors were recorded. The
follow-up fixes one failed file / two cases. **17 unresolved files / 36 failed
tests remain**, with per-file stale-test assessments in `round4-reds.md`.
Thirteen failed files match earlier round 3 evidence; four come from wider
coverage. The batch was not repeated. Exact results, source identities and
commands are in `round4-verification.json`.

Reproduction (with Vite listening on port 5299 and the retained baseline):

```powershell
node src/components/viewport/renderedDisplay.capture.mjs --part-appearance --out "$env:TEMP\render-mode-round4-final" --baseline "$env:TEMP\render-mode-evidence\full-suite-before.rgba"
```

Focused batch reproduction uses named file filters (not whole folders), read
inside Node to avoid the Windows command-line length limit:

```powershell
node --input-type=module -e "import { startVitest } from 'vitest/node'; import { readFileSync } from 'node:fs'; const files = readFileSync('src/components/viewport/rendered-evidence/round4-focused-files.txt', 'utf8').trim().split(/\r?\n/); const ctx = await startVitest('test', files, { watch: false, run: true, reporters: ['dot', 'json'], outputFile: 'round4-focused.json' }); await ctx?.close();"
```

Earlier-round evidence follows for history.

# P2-RENDER-MODE - round 2 evidence

All eight PNGs are unedited 1680x979 captures of the New UI through the
production application. The tray uses the production STEP importer and setup
workflow. Full Suite uses the saved example project. Paired pictures retain
the same camera and selection.

- `full-suite-default.png` / `full-suite-rendered.png`: Setup workspace.
- `full-suite-toolpaths-default.png` / `full-suite-toolpaths-rendered.png`:
  Toolpath workspace, Adaptive Clearing 1 selected, saved toolpaths visible.
- `tray-default.png` / `tray-rendered.png`: aluminium, brushed finish.
- `tray-machined-closeup.png` / `tray-coarse-closeup.png`: the same tray and
  camera, 4x inspection zoom, finish size 2; machined marks versus coarse texture.

## What changed after round 1

Rendered materials have a private PMREM studio environment with three broad
softboxes, metal environment intensity 0.65 and material-local exposure 0.6.
The normal environment, light rig, ACES exposure and stored materials stay
unchanged. The darker exposure retains the lab reference's highlight bands
without clipping the tray's top faces to white. Stock still has its normal
blue tint, as required by the overlay contract.

Entering Rendered no longer forces the whole viewport into shaded-no-edges.
It also no longer replays the visibility/shading sync, which had erased the
Toolpath workspace's stock ghost opacity. Only private part materials are
swapped, with source transparency and selection emission retained. Stock,
paths, selection, work origin and gizmos draw after accumulation against
unjittered surface depth. The browser check compares their visibility, layers
and material state in both Setup and Toolpath.

A fitted, cached shadow map includes a private floor receiver immediately
below the lowest part. The capture check temporarily hides that receiver and
compares the framebuffer, proving that the part shadow reaches the floor.
Normal bias is 0.35 mm; shadow maps do not update on orbit after convergence.

Playback's no-op overlay updates no longer restart surface refinement. A
converged image can be presented again with live overlays. Camera, placement,
geometry, AO, clipping, selection lighting and finish changes invalidate it;
input returns to raster on the next draw. The quiet interval is 64 ms, while
submission remains capped at two samples and 6 ms per frame.

## Measurements and verification

Final checks pass: 192/192 focused files, 1,604/1,604 tests, and the forced
TypeScript build. The nine-file Viewport recheck passes 102/102 tests.

| Final production check | Result |
| --- | --- |
| Default comparison and round trip | 0 changed pixels / 0 changed bytes |
| Tray orbit, 60 frames | 2.6 ms median, 5.5 ms p95 |
| Idle refinement, 32 samples | 318.9 ms |
| Input during refinement | 24 ms completed draw, 0 accumulated samples |
| Setup / Toolpath decoration state | 135 / 143 objects unchanged |
| Ground-shadow contribution | 1,356 pixels, maximum channel difference 23 |
| Eight finish changes | 3.5-4.5 ms, shader programs 18 -> 18 |

`results.json` records the final production source, GPU, timing, pixel checks,
overlay comparisons, ground-shadow contribution and program reuse.
`verification.json` records the focused test and forced TypeScript outcomes.

The unchanged main baseline is a2b66e147fa, captured before round 1. The main
viewport framebuffer is 1680x791 inside the 1680x979 window. Its 5,315,520 RGBA
bytes compare directly, excluding hover tooltips and the separately drawn cube.
The baseline SHA-256 is:
`ea81affd84180ddb2fb723e2340d8513e06526fcdfa295b040e99e6edfa24ead`.
The final run checks both this baseline and the rendered/default round trip.

The related-file scan returns 542 files. The standing store-fanout restriction
selects 192 files: related cam/cam3d/kernel/post/benchmark/heights files plus
direct runtime importers, listed in `focused-files.txt`. No whole-folder test
run was added. Main was merged, including census fix 35bd550c860.

The overlay negative control restores the global no-edges override in an
isolated browser response and fails with "Rendered changed overlay visibility
or materials". No production mutation remains. The Toolpath capture also
caught the separate opacity regression (hidden stock fills changed from
0.0288 to 0.12); the final check retains their original state and reaches
32 samples. The old playback reset produced a 30-second convergence timeout;
the corrected production capture completes.

## R6 remains OFF

`r6-gates.json` contains the round 2 probe on the actual application's exported
66,785-triangle tray, with input hash and source identity. Dependencies remain
three 0.184.0, three-mesh-bvh 0.9.10 and isolated three-gpu-pathtracer 0.0.24.
No tracer dependency or ANGLE backend change ships in the application.

- G1: explicit background compilation 24,170 ms; maximum frame gap 18.6 ms.
- G2: GenerateMeshBVHWorker alone 272 ms / 18.1 ms maximum gap. Moving static
  geometry preparation into a worker and yielding between texture uploads
  gives 467 ms total preparation / 31.9 ms maximum gap, below 50 ms. Merely
  calling setSceneAsync still left a 77 ms synchronous merge on the main thread.
- G3: not accepted. The pinned tracer does not execute the procedural finish
  shader, and no matched-light cross-fade is accepted.
- G4: failed. First tile 34,693 ms; steady tiles 2.3-33.8 ms (mean 9.25 ms).
  The probe's raster return took 901 ms, so input cannot be guaranteed to win.
- G5: the hardware exceeds the 16 ms tile budget, so R6 stays off. Software
  remains excluded by the product policy; round 1's software measurements are
  retained in `software-results.json`, not presented as a new round 2 run.

The probe is separate from the product entry point. Its preparation worker
copies input arrays so the live raster mesh is never transferred away.

## Reproduce

Start this worktree's Vite server and use its own port:

```powershell
node src/components/viewport/renderedDisplay.capture.mjs --url http://127.0.0.1:5351 --out "$env:TEMP\render-mode-round2"
node src/components/viewport/renderedDisplay.capture.mjs --url http://127.0.0.1:5351 --negative-overlay-mode --no-shots --out "$env:TEMP\render-negative-overlay"
node --max-old-space-size=8192 node_modules/typescript/bin/tsc -b --force --pretty false
$renderModeTests = Get-Content src/components/viewport/rendered-evidence/focused-files.txt
node node_modules/vitest/vitest.mjs run @renderModeTests
```

The R6 probe requires the existing isolated round-1 lab install and exported
tray data (its hash is checked into the evidence):

```powershell
node src/components/viewport/renderedRaytrace.probe.mjs --lab "$env:TEMP\render-mode-evidence\lab" --out "$env:TEMP\render-round2-r6.json"
```


## Round 3 - New UI Look

Owner 2026-11-14: Rendered belongs in the Look row under display settings.
`WorkspaceShowCard` now offers Rendered alongside the four existing looks in
Setup, Design/Model, Toolpath and Simulate. The shared session preference
selects the Rendered segment; other choices leave the effect and apply their
underlying look. Returning to the retained look avoids an unnecessary shade
rebuild. The old document click listener is removed.

English labels Wire and X-ray, shorter German/Spanish labels, and compact
padding in this Look row keep all five segments on one line without widening
the card. English, German, Spanish and French provide lookRendered.

- `full-suite-look-rendered.png`: Show open, Look = Rendered, Toolpath,
  Adaptive Clearing 1 selected, 1680x979.
- `full-suite-look-edges.png`: the same view, Show open, Look = + Edges.
- `round3-results.json`: actual viewport activation, selected segments, no
  overflow, 302 px card, and no browser errors. The retained main Setup
  framebuffer and the Setup Look round trip both have 0 changed pixels and
  0 changed bytes. Toolpath has idle subpixel variation even before a toggle,
  so exact framebuffer equality uses the established Setup baseline.

The existing Show card test now covers selection, effect on/off, changing an
underlying look, and preserving the default. Removing the Rendered choice
alone fails this test at the five-choice assertion (1 failed, 14 skipped);
the mutation was restored before final verification. Negative-control log:
`%TEMP%/render-mode-round3-negative.log`.

Main was merged into the branch before implementation. No PR merge and no Mission Control cards were performed.
Final focused and forced TypeScript results are in `round3-verification.json`.

```powershell
node src/components/viewport/renderedDisplay.capture.mjs --url http://localhost:5351 --look-menu --baseline "$env:TEMP\render-mode-evidence\full-suite-before.rgba" --out "$env:TEMP\render-mode-round3"
$renderModeTests = Get-Content src/components/viewport/rendered-evidence/round3-focused-files.txt
node node_modules/vitest/vitest.mjs run @renderModeTests
node --max-old-space-size=8192 node_modules/typescript/bin/tsc -b --force --pretty false
```

Round 3 focused result: 305/318 files pass; 31 tests fail in 13 files,
with 2,950 passed and 85 pending. Both direct UI files pass all 24 tests.
See `round3-reds.md` for every red and its stale-test assessment. The expanded
focused gate is not green; forced TypeScript and visual checks pass.
