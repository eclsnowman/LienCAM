# Round 4 focused verification - remaining reds

The one expanded run selected 737 named files from 3,094 related files under
the standing >150-file rule. It returned 719 passed files, 18 failed files,
7,072 passed tests, 38 failed tests and 116 pending tests, plus 10 unhandled
worker RPC timeout errors (`Timeout calling "onTaskUpdate"`). It is not a
green gate, and the RPC failures limit the run's authority.

One new presentation defect was found and fixed: a render fixture intentionally
omits `setup.stock`. Reading its machining material must fall back instead of
throwing. The existing two `ViewportCarvedStockCensus.sim7.test.tsx` cases failed
at that read before the fix. The same file and the four direct behavior files
then passed all 32 tests in one focused recheck. No new test or fixture was
added for this defect. That leaves 17 unresolved files / 36 failed tests.

The 13 earlier files below match the round 3 branch evidence in
`round3-reds.md`; this is not a claim about origin/main. Four additional files
were measured by this wider selection. Each was first assessed for stale
expectations or pins. No motion, nesting, sensing, postprocessor, scorecard,
timing limit or old output pin was changed to make this UI job green. No main
comparison or repeated expanded batch was run.

| Failed file under src/tests | Evidence and stale-test assessment |
| --- | --- |
| benchmark/adaptiveQualityOracle.wo3226.test.ts | Earlier round 3 red. Hook exceeds 240,000 ms. Timing limit, not a material assertion; unresolved. |
| benchmark/chainRunner.refusalRow.alpha3.test.ts | Earlier round 3 red. Form-cylinder hits its timing limit; torus scoring returns FAIL rather than PASS. Scoring freshness needs independent toolpath-quality evidence before a pin change. |
| benchmark/full.test.ts | Earlier round 3 red. 81 cells differ from the committed scorecard. A stale baseline is a candidate, not an established explanation; no re-pin without C10a quality evidence. |
| benchmark/settingsMetrics.alpha3.test.ts | Earlier round 3 red. Timing failure during settings measurements; no contrary material/display assertion. |
| benchmark/smoke.test.ts | Earlier round 3 red. 21 scorecard cells differ. Same stale-baseline question as full.test.ts; unresolved. |
| benchmark/toolpathQuality.test.ts | Earlier round 3 red. F18 scallop timing failure; no contrary scallop-result assertion recorded. |
| cam/faceSmartBottomIsModelTop.wo2694.test.ts | Earlier round 3 red. Adaptive feed-change count 21 exceeds an approved-output pin of 11. Pin freshness needs independent quality evidence; unchanged here. |
| cam/gentleCornerRelief.wo2317.test.ts | Earlier round 3 red. Full-depth t_bone engagement case times out; no contrary engagement result recorded. |
| cam/linkContractEngrave.production.test.ts | Earlier round 3 red. Three browser/Node pose comparisons differ, including 903 versus 150 and 1,948 versus 288 records. Exact pose pins require independent C10a assessment; not automatically stale. |
| cam/linkContractHoles.production.test.ts | Earlier round 3 red. Two browser/Node boss setup parity comparisons differ. Comparison freshness or a product difference remains unresolved. |
| cam/pocket2d-travel-safety.test.ts | Additional coverage red at line 197: the split-waist test requires a rapid retract and plunge, and sees no rapid retract. This is a motion-shape pin; it may be stale under equal-quality routing, but safety cannot be decided without independent stock replay. Nesting/linker behavior is outside this part-appearance change, so the expectation and source are unchanged. |
| cam/pocketEntryAroundIsland.wo2876.test.ts | Earlier round 3 red. Two cases expect one fallback notice and receive none. Notice expectation or behavior remains unresolved. |
| cam/stlAsDrillAdaptiveSource.wo2859.test.ts | Earlier round 3 red. Initial Create/edit/reopen case times out; 14 following cases see empty DOM and cannot find operation labels. Stale UI expectations are a candidate, but the initial failure prevents treating the cascade as label-only. |
| cam3d/adaptive3dGateC1.test.ts | Earlier round 3 red. CPU measurement 33,610 ms exceeds 30,000 ms. Timing budget; no output mismatch assertion. |
| cam3d/fullSuiteSpeed.wo2096.test.ts | Additional coverage red. First reference-build test reports a 600,000 ms timeout (799,051 ms elapsed). The next assertion sees 0 baselines instead of 3, following that incomplete reference build. No contrary in-line/pooled geometry comparison is recorded; timing remains unresolved. |
| machine/probingStopSaysWhy.wo2664.test.tsx | Additional coverage red at line 271. Fine-pass miss test times out at 60,000 ms (60,194 ms elapsed). No contrary stop-message assertion recorded. The sensing routine and its limit are unchanged. |
| cam/nesting/compact.test.ts | Additional coverage red at line 30. The first six-copy solver case times out at 30,000 ms (33,538 ms elapsed). No contrary placement assertion recorded. The compact-layout expectation is retained; no solver or budget change in this job. |

Exact failed test names, durations and first failure messages are retained in
`round4-verification.json`, alongside the original batch counts and the green
five-file recheck. The complete raw report and log remain at
`%TEMP%/render-mode-round4-focused.json` and
`%TEMP%/render-mode-round4-focused.log`. The recheck report is
`%TEMP%/render-mode-round4-recheck.json`.
