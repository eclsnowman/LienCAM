# Help reference-image routes

P4-69 repairs the five commands measured by P4-66 N060. The executable route
uses the shared capture harness and current New UI. Run from the repository root:

```powershell
node tools/capture/help/reference-images.mjs heights-tab
node tools/capture/help/reference-images.mjs resolved-heights
node tools/capture/help/reference-images.mjs planes-viewport
node tools/capture/help/reference-images.mjs probing-outside-corner
node tools/capture/help/reference-images.mjs workspace
```

Each invocation writes its candidate PNG, lossless WebP (except workspace),
and capture-result.json under
`.test-scratch/help-reference-images/<slot>/`. CAPTURE_PORT overrides port 5269.
The shared harness starts and stops its own Vite server and Chromium, rejects
browser errors, deletes the candidate before its live-state predicate, and
records source commit, source hash, image hash and byte count. These are capture
candidates for review, not automatic publication or a claim of fresh public pixels.

The manifest's original subject, surroundings and captureRecord describe the
published image. They are intentionally retained. generatorCmd describes how to
capture its current equivalent; generatorNote retains the historical command.
The original scripts and receipts are available in Git immediately before archive
commit 1c4cad7d39 (use `git show <commit>:<path>`), not required runtime inputs.

| Slot | Historical generator and source | Current scene and surface owners |
| --- | --- | --- |
| heights-tab | src/tests/evidence/WO-3103/capture.mjs, introduced by 29c28803d9 | Fixture plate / Drill 2 generated through its New UI row menu; Operation card > Heights with calculation details collapsed. Current successor to the old Edit Operation Heights tab. src/ui2/operation-card/OperationCard.tsx, src/ui2/operation-card/heights.ts |
| resolved-heights | Same WO-3103 script, props argument | Same Drill 2 generated through its row menu; Operation card > Heights > How was this calculated. Current successor to Classic Properties. src/ui2/operation-card/OperationCard.tsx, src/ui2/operation-card/heights.ts |
| planes-viewport | Same WO-3103 script | Generated Drill 2; Show card with all five height planes enabled, the current successor to the Display mode flyout. src/ui2/shell/ShowCardHost.tsx, src/ui2/view/showFolds.tsx, src/components/viewport/Viewport.tsx, src/lib/viewport/CNCViewport.ts |
| probing-outside-corner | src/tests/evidence/WO-2755/capture-outside-corner.mjs, introduced by 1dfa75f9cc | Built-in simulator only, front-right Outside corner, BEFORE START, shared Console expanded. Restores the original demo definition and reads the actual simulator part before positioning; never starts probing. src/ui2/control/, src/components/machine/ControlPage.tsx, src/components/machine/ProbingPanel.tsx, src/components/machine/probing/ |
| workspace | src/tests/evidence/WO-3463/capture.mjs, introduced by 554b76348a | New UI shell with Home closed. src/App.tsx, src/ui2/ |

The height routes open the retained `examples/01-fixture-plate/fixture-plate.camproject`
through File > Open. They do not need archived evidence, Python, an existing dist
build, or an external server. The old workspace route's other diagnostic pictures
(Help and Settings) are outside this repair and are not captured.
