# New UI fit findings - 2026-11-06

Stacks on PR #593, source b0f8c546fbb, on codex/newui-fit-words.
Owner's order: clear the remaining horizontal, ellipsis and parent-escape findings; explanations to hover and Help, then fewer words, then measured layout. Preserve unrelated vertical debt.

## Verified counts

The regenerated production-entry sweep measured all 18 surface/window combinations, with an operation selected on the five project surfaces. Before: 255 signatures. After: 26 signatures. Removed: 229. Introduced: 0. The original historical count was 256; the pre-fix opening-stripe animation changes which overflow/escape signatures are visible in a frame. The accepted 26-signature baseline is unchanged.

| Signature | Before | After | Removed |
| --- | ---: | ---: | ---: |
| Horizontal overflow | 82 | 0 | 82 |
| Parent escape | 41 | 0 | 41 |
| Ellipsis-clipped text | 4 | 0 | 4 |
| Vertical overflow | 128 | 26 | 102 |
| Total | 255 | 26 | 229 |

The baseline contains only removals of defect rows. Retained selectors and measurements are unchanged; status counts are recounted. The detector, its >1px comparisons, visibility rules and Classic artifact are unchanged. No font sizes were reduced and no detector tolerances were widened.

## PR 594 correction: measured content widths

The default stored widths are 264px (Project) and 316px (Properties). Each visible card's content box is measured as `clientWidth - paddingLeft - paddingRight`, excluding borders. Measurements come through the production application with the same project loaded and Setup selected. The open slot now adds the 20px hit token to the stored card width; the hit strip stays entirely inside the slot.

| Window | Panel | Before content px | After content px | Delta px |
| --- | --- | ---: | ---: | ---: |
| 1440x900 | Project | 262 | 262 | 0 |
| 1440x900 | Properties | 314 | 314 | 0 |
| 1680x900 | Project | 262 | 262 | 0 |
| 1680x900 | Properties | 314 | 314 | 0 |

Card border boxes likewise stay 264px and 316px. These fresh pairs use the sweep's default scale and compare identical stored widths. Raw measurements and assertions: [before](../evidence/newui-fit-words/panel-widths-before.json), [after](../evidence/newui-fit-words/panel-widths-after.json), [script](../evidence/newui-fit-words/measure-layout.mjs).

Both occurrences of "two-setup-part" and their A/B chips fit on one line at both widths. The linked leaf needs 125px; reclaiming its unused 24px disclosure spacer gives it 132px. Longer names retain single-line ellipsis and the existing full-name hover. At Control's unchanged 14px font, the full "Bottom" label measures 55px against the original 50px face interior, a 5px shortfall. The measured cube edge grows from 52px to 57px, yielding a 55px interior; the projected scene uses that actual edge size. Setup's 10px cube font still fits the original 52px edge.

## Per-finding decisions

Counts are signatures, including each surface/window/axis occurrence, not unique controls. Full selector and text inventories are in [before/findings.json](../evidence/newui-fit-words/before/findings.json), the per-surface `*-details.json` files, and [after/findings.json](../evidence/newui-fit-words/after/findings.json).

| Finding | Test or software? | Removed | Owner rule and before -> after |
| --- | --- | ---: | --- |
| Collapsed console, Control and Tool Library | SOFTWARE-WRONG | 4 | Steps 1 and 2. `ControlPage.text003`: "Not homed - position unknown. Press Home All or set machine coordinate." -> "Not homed - position unknown". The existing full `ControlPage.text002` sentence is now the hover tooltip and is reused in Help > Jogging and setting zero. Expanded history retains its full event. The status belongs on screen; the instructions do not. |
| Setup browser name and chips | SOFTWARE-WRONG | 4 | Keep single-line ellipsis and the existing full-name hover for long operator names. Restore the original panel content width. A linked leaf gives its unused disclosure spacer to the name and chips: "two-setup-part" plus A/B fit on one line, with no font reduction. |
| View cube: scene, turning plane, faces, axis letters, preview host and containing overlays | SOFTWARE-WRONG | 154 | Keep "Bottom" in full. Measure all labels at their existing font size; the cube edge is at least 52px and grows when a full label plus face borders needs more room. Scene footprint follows the projected vertices at that measured edge size and measured axis-letter extents. No scale/font reduction or detector exemption. |
| Browser/properties edges and fold buttons, including browser slot overflow | SOFTWARE-WRONG | 52 | "Browser width", "Properties width" and fold tooltip text are unchanged. Add the existing hit token to each open slot's width, then reserve it inside the slot. Stored/default widths still describe the original card content box. Folded rails retain their existing width. Pointer resize uses the slot's actual logical/screen scale. |
| History strip and rollback marker | SOFTWARE-WRONG | 8 | Step 3; the accessible marker label and history text are unchanged. Reserve the marker's existing hit width instead of putting its pseudo-elements outside a 4px box. Keep the chip strip reachable by scrolling. Four vertical rows disappear with the same marker geometry fix. |
| Part-opening host, pill, track and runner | SOFTWARE-WRONG | 7 | Step 3; progress text such as "Opening two-setup-part..." / "Starting geometry" stays unchanged. The fixed host uses the viewport it overlays; the runner travels inside its track. Two vertical rows disappear with the same parent-escape fix, rather than receiving a separate vertical refit. The historical capture saw 8 signatures in this animated group. |
| Simulation summary after reserving the panel handle | SOFTWARE-WRONG regression caught and fixed before ratcheting | 0 baseline rows | Step 3; "2 ops \u00b7 20s" -> identical short value, wrapping in the space left by the name. The operations-only CSS override no longer squeezes this value into an ellipsis. No new baseline entry. |
| WO-2666 transport 27.5px report | TEST-WRONG fixture sizing | 0 baseline rows | No wording/layout product change. PR #589's original measurement says the rowFailures array was empty: 27.5px was 292px actual panel minus 264.5px requested fixture, not row overflow. The Classic splitter variables do not resize New UI. Three added New UI cases use its actual track variable, verify the requested 264.5px width, whole labels, no overlap/escape and fonts >=15px. |
| Two i18n extraction timeouts | TEST-WRONG query scope | 0 baseline rows | Repeated checkbox queries searched every setting's accessible name. Scope those same role/name queries to the existing setting row with `within`. Assertions and 30s timeout are unchanged. The full file then passes 18/18. |

The six software groups account for all 229 regenerated removals: 4 + 4 + 154 + 52 + 8 + 7. The intermediate simulation clipping was fixed, not accepted.

## Remaining vertical debt

26 unchanged vertical signatures remain: 18 machine-pill rows, 4 Work offsets header rows, and 4 home breadcrumb separator rows. These are the unrelated vertical findings. The two part-opening rows from the 28-row control/overlay group disappear as a direct consequence of correcting their host containment; they were not separately restyled.

| Surface | Before | After |
| --- | ---: | ---: |
| Part | 8 | 4 |
| Tool Library | 44 | 4 |
| Post Process | 26 | 2 |
| Control | 44 | 4 |
| Setup | 30 | 2 |
| Toolpath | 26 | 2 |
| Simulate | 28 | 2 |
| Sketch | 41 | 2 |
| Model | 8 | 4 |

## Locales and shared callers

English wording changes are by existing catalog key. German, Spanish and French strings are unchanged. They have no `ControlPage.text003` override and already use English fallback there. Their existing `viewBottom` labels remain `Unten`, `Inferior`, and `Dessous`; this sweep does not claim those labels fit in every translated pose. Existing translated Help entries remain unchanged. The freshness tool required no runtime fallback-list change; freshness is green. No i18n golden was repinned.

Shared kit changes: ViewCube TSX/CSS and BrowserRow name CSS. Production callers exercised by the sweep: Part, Model, Setup, Toolpath, Simulate, Sketch, Control, Tool Library and Post Process at both widths. This includes the Control preview cube, CAM/Design cubes and mounted browser rows, plus the four app-wide overlay checks. The Part/Model captures follow the existing sweep route and show Design home; they are not evidence of a completed model load. Sketch shows the existing part-opening state.

## Captures and verification

All pairs are default zoom, 1440x900, under `src/tests/evidence/newui-fit-words/`. The sweep also retains 1680x900 pairs. [capture-manifest.json](../evidence/newui-fit-words/capture-manifest.json) verifies all 38 PNG dimensions, nonzero sizes, newer after timestamps and SHA-256 hashes. Both phases were deleted before regeneration. `regenerate-before.mjs` reconstructs the pre-PR product source from b0f8c546fbb and restores every byte in `finally`. Help's before topic is reconstructed from the same revision; its surrounding chrome uses the corrected source.

| Surface | Before | After |
| --- | --- | --- |
| Control | [PNG](../evidence/newui-fit-words/before/control-1440x900.png) | [PNG](../evidence/newui-fit-words/after/control-1440x900.png) |
| Setup | [PNG](../evidence/newui-fit-words/before/setup-1440x900.png) | [PNG](../evidence/newui-fit-words/after/setup-1440x900.png) |
| Toolpath | [PNG](../evidence/newui-fit-words/before/toolpath-1440x900.png) | [PNG](../evidence/newui-fit-words/after/toolpath-1440x900.png) |
| Simulate | [PNG](../evidence/newui-fit-words/before/simulate-1440x900.png) | [PNG](../evidence/newui-fit-words/after/simulate-1440x900.png) |
| Sketch | [PNG](../evidence/newui-fit-words/before/sketch-1440x900.png) | [PNG](../evidence/newui-fit-words/after/sketch-1440x900.png) |
| Part | [PNG](../evidence/newui-fit-words/before/part-1440x900.png) | [PNG](../evidence/newui-fit-words/after/part-1440x900.png) |
| Model | [PNG](../evidence/newui-fit-words/before/model-1440x900.png) | [PNG](../evidence/newui-fit-words/after/model-1440x900.png) |
| Tool Library | [PNG](../evidence/newui-fit-words/before/tool-library-1440x900.png) | [PNG](../evidence/newui-fit-words/after/tool-library-1440x900.png) |
| Post Process | [PNG](../evidence/newui-fit-words/before/post-process-1440x900.png) | [PNG](../evidence/newui-fit-words/after/post-process-1440x900.png) |
| Help | [PNG](../evidence/newui-fit-words/before/help-1440x900.png) | [PNG](../evidence/newui-fit-words/after/help-1440x900.png) |

Requested verification for this correction:

- `npx vitest run src/tests/fit/fitSweep.test.ts`: 9/9, [log](../evidence/newui-fit-words/fit-final.log).
- Four overlay files: 174/174; `src/tests/machine/transportButtonsFit.wo2666.test.tsx`: 7/7, including 3 New UI cases. Combined [revision-checks.log](../evidence/newui-fit-words/revision-checks.log): 181/181 across 5 files.
- Direct production layout assertions: 4 unchanged content widths, 4 single-line names with A/B chips, 12 full Control cube labels fit; [log](../evidence/newui-fit-words/layout-check.log). The first concurrent browser startup timed out before measuring; [record](../evidence/newui-fit-words/layout-startup-timeout.log). The final serial run passed.
- Original PR verification retained: `src/tests/i18n/extract.wo2324.test.ts`: 18/18, [log](../evidence/newui-fit-words/i18n-final.log).
- Original PR verification retained: `src/tests/i18n/runtimeFreshness.wo2943.test.ts`: 9/9, [log](../evidence/newui-fit-words/overlays-freshness-final.log).
- `node --max-old-space-size=8192 node_modules/typescript/bin/tsc -b`: exit 0, [log](../evidence/newui-fit-words/typescript.log).

Earlier logs preserve the startup timeout, the two unscoped i18n timeouts, and the simulation regression caught during implementation. The final logs above are authoritative. No negative-control source mutation remains.
