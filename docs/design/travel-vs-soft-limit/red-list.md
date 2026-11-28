# Incoming red list: 18 files

No tests were rerun on main. "Red on main too" below distinguishes archived measurements, the dispatcher-provided current-main check, and source attribution. Historical measurements establish the same failing assertion/category, not equal numeric severity on current main. Source attribution is an inference, not a measured current-main pass/fail. No unrelated test, baseline, tolerance, or generator was changed.

Paths below are relative to `src/tests/`.

| File | Classification | Evidence / disposition |
| --- | --- | --- |
| benchmark/full.test.ts | red on main too | Archived main 10cb5e97ad baseline-cell assertion: [merge verification](../../evidence/2d-linker-port/merge-verification.md). Current incoming count differs; no equal-severity claim. |
| benchmark/pencilRefusal.wo1218.test.ts | red on main too | Same archived main report; unsupported bull stock sweep. Generator and cutter-profile code unchanged here. |
| benchmark/smoke.test.ts | red on main too | [Main report 2026-11-08](../../research/main-reds-2026-11-08.md) records scorecard baseline assertion. Counts differ; no baseline repin. |
| cam/faceSmartBottomIsModelTop.wo2694.test.ts | red on main too | Archived main 10cb5e97ad feed-change-budget assertion in merge verification. Incoming numeric severity differs; Adaptive generation unchanged here. |
| cam/pocketBossOpenSide.test.ts | red on main too | Archived main 10cb5e97ad has the same two protected-boss-cell failures in merge verification. |
| cam/spiralPlan.wo3178.test.ts | red on main too | [Archived main round-two comparison](../../evidence/2d-linker-port/round2-verification.md): same six geometry-reference failures. |
| cam3d/waterlineShippedBuildParity.test.ts | red on main too | Archived main report plus incoming dependency measurement: shared installation differs from pinned OpenCAMLib archive. Not installed or modified by this lane. |
| kernel/linkingUnits.wo3026.test.ts | red on main too (source attribution) | Both incoming failures are static import/consumer allowlists. Linking sources and the test are byte-identical to base 9cf137bda4; this branch adds no linking import. Existing WO-3311 evidence also records a historical failure, but does not prove both current assertions. |
| post/postReadback.wo3429.test.ts | red on main too | Archived main 10cb5e97ad has the same removed-cut negative diagnostic assertion in merge verification. |
| post/spindleStopsRaised.wo2693.test.ts | red on main too | Archived main 10cb5e97ad has the same two stale saved-path/stamp assertions in merge verification. Generation fingerprint/revision sources are unchanged here. |
| machine/angleConfirmRotates.wo2188.test.tsx | red on main too | Dispatcher architect review explicitly reports a main check on 2026-11-21, approximately 12:40 AM US Central. That report is evidence supplied with this job; this lane did not rerun main. |
| machine/applyKeepsUnchangedProvenance.wo1558.test.ts | caused here; fixed | Old fixture changed Z soft min -0.1 to 0 while its preserved travel min stayed -0.1. Save correctly refused it under the new rule. Fixture now puts Z travel at 0..129.1 first; all four provenance cases pass without weakening their assertions. |
| machine/gcodeTextCapability.wo1046.test.tsx | red on main too | Same dispatcher-supplied main check as angleConfirmRotates. |
| machine/loadMultiToolSetup.wo2013.test.ts | red on main too | Same dispatcher-supplied main check as angleConfirmRotates. |
| machine/recoveryControlLabels.wo333.test.tsx | red on main too (source attribution) | Existing `.planning/DRO-FOCUSED-REDS.md` records the same absent reason/short label. The unchanged ControlStepRow deliberately uses a short label and hover reason. Incoming fixture has no separate travel fields, so new boundary guards do not run. Current-main runtime attribution remains unmeasured. |
| machine/transportStripOffMain.wo1086.test.tsx | red on main too (source attribution) | Same prior DRO report records the identical missing `CYCLE START runs it all` text. Transport control copy and test unchanged from base; new travel paths are inactive for this fixture. Current-main runtime attribution remains unmeasured. |
| evidence/WO-2100/tier2.wo2100.test.ts | red on main too (source attribution) | `src/tests/evidence/SPARK-PLATFORM-RED.md` records a simulator state/timing red in this file and a passing isolated replay. Incoming failure is waiting at T1, so that record does not establish the same exact timeout. No tool-change/gateway M6 code or fixture changed here; no separate-travel definition. The exact environment cause remains unconfirmed. |
| store/threadMillNativeArcsRoute.wo3168.test.ts | red on main too (source attribution) | Incoming isolation: 15 pass, three fail (36 vs 396 moves; two feed values 300 vs 460.7). Test, thread-mill generator/feed code, example, generation fingerprints/revisions unchanged from base. Fixture has no separate travel fields; reader boundary metadata stays absent. No new current-main runtime proof; those three numerical failures remain open. |

The source-attributed rows remain provisional attribution. They must not be promoted into a measured green gate or a claim that all current-main failures were reproduced. The only demonstrated branch-caused red was repaired above; remaining verification debt is explicitly retained.
