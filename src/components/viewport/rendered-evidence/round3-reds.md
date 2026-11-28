# Round 3 - focused failures

The two directly relevant UI files pass all 24 tests. The forced TypeScript
build and both requested captures pass; default Setup versus the retained
main framebuffer and its Look round trip each change 0 pixels.

The standing related-file rule selected 318 files from 2,661 related files.
The one run returned 305 passed files, 13 failed files, 2,950 passed tests,
31 failed tests and 85 pending tests. This is not an all-green gate.

Each red was first checked for a stale test or pin. The assessments below
identify that question; they do not declare an unproved product failure,
pre-existing failure, or a flaky test. No origin/main comparison or repeat
sweep was run. These tests and their motion/scoring behavior are outside the
Look control change, so their thresholds, fixtures and pins are unchanged.

| Failed file under src/tests | Evidence and stale-test assessment |
| --- | --- |
| benchmark/adaptiveQualityOracle.wo3226.test.ts | Hook exceeds 240,000 ms. Timing limit, not a Look assertion; unresolved. |
| benchmark/chainRunner.refusalRow.alpha3.test.ts | Form-cylinder test exceeds its 300,000 ms limit (306,830 ms); torus scoring returns FAIL instead of PASS. The scoring expectation needs independent quality evidence before any pin change. |
| benchmark/full.test.ts | 81 cells fail the committed scorecard baseline. Baseline freshness is a candidate; no re-pin without toolpath-quality evidence under C10a. |
| benchmark/settingsMetrics.alpha3.test.ts | Test runs 185,631 ms against its 180,000 ms limit. Timing limit; unresolved. |
| benchmark/smoke.test.ts | 21 cells fail the committed scorecard baseline. Baseline freshness needs the same independent evidence as full.test.ts. |
| benchmark/toolpathQuality.test.ts | F18 scallop test reports STACK_TRACE_ERROR after 75,163 ms. Timing failure, no contrary scallop assertion recorded; unresolved. |
| cam/faceSmartBottomIsModelTop.wo2694.test.ts | Adaptive modal feed-change count is 21 against an approved-output ceiling of 11. Old-output pin is a candidate; no motion re-pin in this UI change. |
| cam/gentleCornerRelief.wo2317.test.ts | t_bone full-depth engagement test reports STACK_TRACE_ERROR after 42,792 ms. No contrary engagement assertion recorded; unresolved timing. |
| cam/linkContractEngrave.production.test.ts | Three browser/Node cut-pose parity failures; two include different record counts (903 vs 150, 1,948 vs 288). Exact pose pins require C10a review; not automatically a stale pin. |
| cam/linkContractHoles.production.test.ts | Two browser/Node boss setup parity comparisons differ. Comparison freshness or a product difference remains unresolved. |
| cam/pocketEntryAroundIsland.wo2876.test.ts | Two cases expect one fallback notice and receive none. Notice expectation or notice behavior remains unresolved; unrelated to Look labels. |
| cam/stlAsDrillAdaptiveSource.wo2859.test.ts | Initial Create/edit/reopen case reports STACK_TRACE_ERROR after 32,681 ms; 14 following cases see an empty DOM and cannot find operation labels. The cascade follows the initial failure; no Look assertion fails. |
| cam3d/adaptive3dGateC1.test.ts | CPU measurement is 33,001 ms against a 30,000 ms ceiling. A timing budget, not an output pin; unresolved. |

Exact failed test names, durations and first failure messages are retained in
`round3-verification.json`. The complete raw Vitest report and log remain at
`%TEMP%/render-mode-round3-focused.json` and
`%TEMP%/render-mode-round3-focused.log` on this workstation.
