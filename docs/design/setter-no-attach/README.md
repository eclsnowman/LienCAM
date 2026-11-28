# Select the tool before measuring

Plan step: P4-machine-session-1120
Op row: Machine control - tool length register / tool setter (#1306)
Owner decision: 2026-11-21, card Q-SETTER-ATTACH-TO-T1-TEXT-AND-THE.
"Just remove that as an option. You select a tool and then test it. You don't test a tool and then select it."
"The only time it would make sense to have something up on the screen like that would be for the user to act on it."

Scope: remove attach-after measurement, require a tool before setter measurement, send informational results to the console, and preserve the #1306 length register / one-time work Z zero behavior.

## Measurement before editing

Baseline: main 597c97f58b, on branch codex/setter-no-attach.
Production New UI entry, built-in simulator with the imported machine profile, 1680 x 979, DPR 1.
The simulator reports T0 at connect; the capture clears the app's tool identity before measuring to reproduce the bridge's unknown-tool state. Contact and movement use the real session runner and simulator, with no injected probe results.

- Control > Tools: `ToolsProbePanel.tsx` enabled Measure with `probeTool === null` when a setter existed. It retained the fine contact; selecting/adding T1 afterwards exposed `control-tool-attach-measurement`, labelled **Attach to T1**. Before: 1 attach option, 2 result boxes.
- `ToolsProbePanel.tsx` also stored every success/refusal in `control-probe-status`, including Apply length and Clear. That informational box persisted after completion.
- `ProgramPanel.tsx` rendered `control-toolchange-card` in ready state after measuring/rearming, including when its only instruction was to press CYCLE START elsewhere. This is the informational tool-change card covered by item 2. Retry-ready still has its own Continue action and must retain its card.

## All setter entry routes inspected

| Entry | Tool identity before measurement | Result |
| --- | --- | --- |
| Tools > Measure, `ToolsProbePanel.runProbe` | Explicit row, else controller active tool; previously nullable | Now disabled with a hover reason when absent; click handler also refuses to start; no retained/attach path. Receipt stays bound to the tool and session that started it. |
| Probing > Tool Z, `ProbingPanel.runGuidedCycle` | Controller active tool; previously nullable | Start disabled with the same hover reason when absent; click handler also checks it. |
| Pendant `zSurface`, `pendantMachine.runProbe` | Can be absent; calls the shared `measureTool` runner | Existing work-surface probing route, with separate Apply zero; no attach-to-tool option. Left unchanged to keep work probing outside this setter UI correction. |
| Guided change/retry, `machineSession.measureGuidedTool` | Requested M6 tool, established by the card before measurement | No attach-after option; Continue/Retry cards retained. |
| Guided measure-first, `machineSession.measureWorkZeroToolFirst` | Explicit outgoing reference tool `first.tool` | Already identifies the tool before measuring; unchanged. |
| Routines > Tool setter, `ProbeRoutineEditor` | Preview/parameters only | No Run control for setter drafts; directs execution through Tools/Tool Z. Generic custom routines remain outside this setter flow. |

The shared `runZProbeCycle` is not globally gated: it also serves work-surface probing and guided changes. No session, controller, G-code, offset, or register implementation changed. The unused internal available-measurement store API remains for compatibility; the app no longer creates or offers those receipts through Tools.

## Rendered evidence

| State | Before | After |
| --- | --- | --- |
| No selected/active tool | [before-no-tool.png](before-no-tool.png): enabled | [after-no-tool.png](after-no-tool.png): disabled; hover reason visible |
| Measurement completed | [before-measured.png](before-measured.png): Attach to T1 and two result boxes | [after-measured.png](after-measured.png): selected T1 recorded, no attach option, no informational result box |

[before.json](before.json) and [after.json](after.json) contain live DOM counts and the real console lines.
Reproduce with `node docs/design/setter-no-attach/capture.mjs` on the baseline, and `node docs/design/setter-no-attach/capture.mjs --after` on this branch. The script owns its local Vite server and browser; it never connects to hardware.

## Verification

Forced TypeScript passed. The narrowed test budget has 212 passing files and 3 red files; one slow-tier file is excluded by the existing configuration. Three additional surrounding-test failures were found by the expanded related run. Exact failures, commands and the budget file list are recorded in [verification.txt](verification.txt). No green overall gate is claimed.
Negative control: the revised selected-tool and console/card assertions ran before the source fix. They failed at the enabled no-tool Measure/Tool Z controls, persistent information card, and missing console result. The selected-tool integration test failed at its first disabled-button assertion. No negative-control source mutation was used.
The stale retain/attach tests were replaced with one selected-before-measure integration regression. Other tests were repinned from result boxes to console lines and action completion, per Owner 2026-11-21.

Residual risk: simulator/fake-native bridge evidence only; physical hardware was not operated. The pendant work-surface route and generic custom routines remain as noted above. No push or PR creation was attempted under the Linux job override.
