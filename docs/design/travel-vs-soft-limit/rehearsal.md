# Controller rehearsal (P3-2, measured 2026-11-21 on the dev box)

Definition used: X travel 0..730, controller soft limits 0..738 (SimUC100 takes 0..738 from the
LienCNC profile; the LinuxCNC sim container has X MIN/MAX_LIMIT -10/738, because the stock sim stops at
254 mm). Held jog at 600 mm/min through the production session (`startHeldJog`, the route the Jog
panel, pendant and gamepad share). Every number below is read from the status frames that crossed the
real WebSocket (a logging WebSocket wraps the app's), not from the app's own model. Frame times are ms
after the press. Raw per-frame data: `rehearsal-simuc100.json`, `rehearsal-linuxcnc.json`.
Harness: `src/tests/machine/travelEdgeRehearsal.p32.test.ts` (Windows dev box + Spark sim only).

Kits: SimUC100 = the branch's real Bridge.cs compiled against the simulated board, run at real time
(10x only while homing). LinuxCNC sim = real LinuxCNC 2.9.4 in a private container
`liencam-linuxcnc-sim-p32` on the Spark, gateway.py from this branch, through the real gateway socket.
Never a real board.

| Case | Required | SimUC100 measured | LinuxCNC sim measured |
| --- | --- | --- | --- |
| a. Hold +X from 700 | Stops 730.0 +/- 0.05, no soft-limit alarm | jogStart carries travelLimitMm 730. Frames: jog at 700.160 (+17 ms), idle at 730.000 (+3046 ms); still held to +4571 ms, then released; settled 730.000. 125 status frames, none with an alarm flag or state alarm | jogStart carries travelLimitMm 730. Frames: jog at 700.117 (+126 ms), idle at 730.000 (+3145 ms); released +4672 ms; settled 730.000. 160 status frames, none with an alarm flag or state alarm |
| b. Hold from 700, release near 715 | Stops in the stop band; frames keep coming 5 s | Release at +1557 ms with X 715.076; idle frame +1559 ms X 715.382; settled 715.382. Stop band 0.306 mm. 5 s after: 16 frames, longest gap 505 ms, all idle at 715.382 | Release at +1641 ms with X 715.167; idle frame +1771 ms X 715.530; settled 715.530. Stop band 0.363 mm. 5 s after: 10 frames, longest gap 515 ms, all idle at 715.530 |
| c. Hold +X at 730 | Refused, no motion, one console line, no deadman | started=false. 25 frames, all idle at 730.000. Console: exactly one line, `Jog X not sent: X is at its travel edge (730).` One keepalive was sent before the refusal released the hold; the bridge answers a hold only for a started jog and logged no "continuous jog ON"/deadman line | started=false. 15 frames, all idle at 730.000. Console: exactly one line, `Jog X not sent: X is at its travel edge (730).` Two keepalives were sent before the refusal released the hold |
| d. Default (soft = travel) | Main's continuous path, no travelLimitMm | jogStart args `{axis:X,direction:1,feedMmMin:600}` (three properties, no travelLimitMm); bridge logged `continuous jog ON X+ ... runs until stopped or the deadman fires`. Release +1070 ms at 710.227, settled 710.701 (band 0.474 mm) | jogStart args `{axis:X,direction:1,feedMmMin:600}`. Release +1134 ms at 710.007, settled 710.500 (band 0.493 mm) |

Measured median speed in every moving case: 10.0 mm/s (600 mm/min), i.e. both kits ran in real time.

## What these kits can and cannot show

- SimUC100 does not model the controller's soft-limit alarm (`SetSoftLimit` is a no-op there), so
  "no soft-limit alarm" in case a is true by construction on that kit. The LinuxCNC sim does enforce
  its INI limit (738), and the move ended 8 mm short of it with no alarm.
- Stop bands are the kits' deceleration (SimUC100 board, LinuxCNC trajectory planner), not the real
  AXBB-E's. Status frames arrive about every 500 ms on both, so "release at" is the last frame seen
  before the release; the band is measured from that frame and includes up to 0.5 s of travel (5 mm).
- The LinuxCNC gateway turns a bounded start into one finite incremental move to the edge (it is
  stopped by the release like a continuous jog). The bridge does the same with its relative jog.
- A clean rebuilt SimUC100 kit once hung in homing (180 s timeout) twice in 8 runs; reruns passed.
  Homing, not the jog under test, hung; not investigated further here.

## Windows bridge build

`desk-build.ps1` exits 0; output pasted on PR #1500. The ignored native files it needs
(UC100_wrapper.cs, UC100.dll, FTD2XX.dll) were copied from `H:\dev\uc100-sdk\bridge-bin` into this
worktree's ignored locations; nothing of them is committed.

## Reproduce

```powershell
$env:LIENCAM_LCNC_CONTAINER = "liencam-linuxcnc-sim-p32"   # a sim container whose X limits reach 738
node node_modules/vitest/vitest.mjs run src/tests/machine/travelEdgeRehearsal.p32.test.ts
```
