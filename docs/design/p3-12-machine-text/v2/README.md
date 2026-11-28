# P3-12: whole Machine choices and concise Jog header

Before: Machine choices clip; the Jog sentence and mode/feed compete for one header.
After: whole choices and a single-line Jog header with Connected or Disconnected,
the existing gamepad icon and gear, mode/feed and fold button. No body-gap compression.

## Owner's answer

Card **Q-SHOW-FULL-GAMEPAD-MESSAGE-IN-JOG-1795483756549**, **yes: false**,
answered November 23, 2026 at 7:42 PM Central:

> "Just have the Icon as it is now for the gamepad, and say Connected or Disconnected. Brevity is something you need to learn. You write sentences, where simplicity is better."

[Card request and answer](card.json) retain the rejected full-sentence proposal as history.
Its old highlights and status-height-before-gap.json are historical rejected-layout evidence.
No second card was filed. Full session and pause sentences remain in data-tooltip.
Clean en/de/es/fr keys supply the two visible connection words.

## Sources and captures

- Clean same-state main: `27705901ffc02af661dbb81b7d9188a620135ea0`, including landed #1985.
- Clean implementation: `06cd5d53cfd4d08d32bdb4bea568b3256daf4e28`. The final evidence-only commit changes no product bytes.
- Main product source hash: `b749eb6fc7293eafaa072768922c152819ae5885bad7bb980965bef857e68137`.
- Final product source hash: `608add87245c4c1f5abf7bf90c3e5b8fe72f3364b4ee78ccd5db108130961e3e`.
- win32/x64; Chromium 149.0.7827.55; DPR 1; dark New UI.
- LienCNC V2 from createLienCncMachine, vacuum M7, loaded 02-toe-clamps-uccnc.nc,
  six additional macros, all work offsets visible. Normal simulator connect, home, MDI,
  zero and Cycle Start controls; actual streaming/run states and sent/acked counts recorded.
  Gamepad inputs are neutral simulated browser readings. No hardware connection or motion.

[Source and image checks](source-check.json), [before provenance](before/provenance.json),
and [after provenance](after/provenance.json) bind all eight committed PNG byte counts and hashes.
No approved Control reference exists. #1985's 260 px maximum and centered hold card remain unchanged.

## Measured result

The same final regression and unchanged strict no-scroll oracle run on both sources.
Main clips 60/84 Jog readings and 33/36 selected Machine choices.
The final implementation clips **0/84 Jog readings and 0/36 Machine choices**, with
the fold inside every header and zero physical fit, tightening, stacking or window-scroll findings.

[Final facts](after/facts.json) cover 1680x979, 1680x1050 and 3840x2160, idle and
actual running, both Connected/Disconnected, Main and Tools default/narrow/wide,
and Probing's native fixed rail (it has no resize handle). [Main facts](main-facts.json)
are the matching negative control. Text bounds, each header item, full readout, fold
and panel/rail fit are checked. No oracle tolerance, size or visibility assertion was relaxed.

- CODE-WRONG, fixed: long status and constrained choices clip; the wrapping status row
  and compressed Jog gaps contradict the answered card. Concise labels restore one line.
- CODE-WRONG, fixed: Tools lacked a local query container; its narrow body overflowed.
  The accepted container rule is retained. Compact header spacing and caption tokens
  keep the longest label, mode/feed and fold whole, with a visible gap between the text groups.
- Integration: pre-change 089a1af reproduced four enhanced Main tightening findings
  and one unchanged-owner-screen widest finding. Merged #1985 removes that retained history.
- TEST-WRONG, fixed: the prior virtual pad had no saved fingerprint and always measured
  no-pad. Both sides now bind the neutral pad's actual fingerprint and exercise presence/absence.
  The first single-line diagnostic also rounded centers into integers; it now compares
  their actual positions using the oracle's unchanged one-pixel subpixel tolerance.
- MEASURE-STALE, fixed: a Windows short temporary path was rejected by Vite's allowlist.
  realpathSync.native canonicalizes the helper baseline root; its completed replay is used.
- Accepted TEST-WRONG repair retained: uiReferences uses fileURLToPath on Windows.
- P0-59: all eight reproduced private path/address hits removed. facts.json no longer writes root.

## Gates

| Check | Result |
| --- | --- |
| Final browser regression, unchanged no-scroll and seven CSS/reference files | 9 files, 50 tests PASS |
| Direct importers, affected gamepad files, lifecycle, CSS and initial fallback | 49 files, 574 tests PASS |
| Remaining related fallback | 321 files, 3025 tests PASS; existing skips retained: 3 files, 32 tests; 0 existing TODO tests; all 335 selected fallback files processed |
| Forced TypeScript build | exit 0; no diagnostics |
| Evidence personal scan and added exported lines | 0 hits |

The changed translation catalogs expand related discovery to 2697 files; only the
prescribed >150 fallback and direct importers ran. [Selected paths](focused-files.json).
[Commands and receipts](verification.txt). Existing full-status tooltip assertions remain;
visible-text assertions were re-pinned in the behavior commit with the card and Owner's words.

## SCREENS

V2, loaded simulator, idle, dark New UI, DPR 1. Before main `27705901ffc0`
-> after `06cd5d53cfd4`; source hashes above.

| View | Size | Before | After |
| --- | --- | --- | --- |
| control-main | 1680x979 | [Main](before/main-control-main-1680x979.png) | [Branch](after/branch-control-main-1680x979.png) |
| control-machine | 1680x979 | [Main](before/main-control-machine-1680x979.png) | [Branch](after/branch-control-machine-1680x979.png) |
| control-main | 3840x2160 | [Main](before/main-control-main-3840x2160.png) | [Branch](after/branch-control-main-3840x2160.png) |
| control-machine | 3840x2160 | [Main](before/main-control-machine-3840x2160.png) | [Branch](after/branch-control-machine-3840x2160.png) |

RESULT: Addressed all #2108 fix-round points; focused gates pass and final V2 evidence is complete. Independent review requested separately.
