# BootL 2D Adaptive Speed Pack - v3 (2026-11-15)

Version: v3 (v2 + load-vs-compute note). If you get a later vN, use that one.

## Summary - read this first
Goal: take what the competitor does better WITHOUT giving up what we already
do better. Do not replace our method wholesale.

### What the competitor does better
1. Speed: generates this op in 1.16 s.
2. Shorter path for the same area: 15.9 m vs our 23.6 m (saved 10-18 copy).
   Cutting 10.1 m vs ours 11.1 m + 4.0 m wall-following; links 5.4 m vs our 7.8 m.
   Estimated cycle 11.1 vs 18.1 min.
3. Fewer moves for the same job: 21,884 vs 33,146.
4. Links stay down, go straight, and end exactly where the next pass starts,
   in already-cleared space (11-14 lead study on a simple pocket). Ours stopped
   short and then made a separate sideways move into the wall.

### What WE do better (keep these)
1. Steadier tool load. 11-14 study on a simple pocket with the same kind of op
   (own load replay): ours p50 1.26 / p99 2.5 mm (nominal 1.5); competitor
   p50 1.65 / p99 3.3 mm, and its pass starts hit p50 4.3 mm, with 30 of 41
   starts over 2x the nominal load. Steady load is our lead; do not copy its
   entry load.
2. Fewer lifts on BootL: 4 vs its 14.
3. Entry chosen per region (helix here, with the reasons recorded) rather
   than one fixed ramp style.
(Not better on BootL: sharp turns while cutting, ours 731 vs its 485 in the
saved copy, so smoothness here is not a lead.)

### Load vs compute (added v3)
Ours steers every step to hold a target load; the competitor mostly steps in
with offset rings, which is cheaper to compute but spikes at pass starts and
corners (see the freeform pack's load replay). Our own 11-13 test showed most
of our time is how we track material, not the steering: the same steering
engine with pixel stamps instead of polygon booleans ran a tray level in
22.9 s vs 120.2 s, same load and rest. Keep the load-steered method; make its
material tracking cheap.

### Suggested direction
Keep our steady-load engine. Go after generate speed first, then shorter
path (less wall-follow overlap and shorter links), and links that end
exactly at the next pass start.

## The number
A competing product generates the BootL 2D adaptive clearing below in
**1.16 s** (median of 5; runs 1110, 1162, 1061, 1155, 1187 ms; first warm-up
run included in data/competitor-generate-timing.json). We need to be in that range.

## The job (same as LienCAM "Example Projects/Full Suite", Setup 1, "Adaptive Clearing 1")
- Shape: BootL.dxf (Sample Parts), one closed loop, about 61 x 63 mm, area 2764 mm2.
  Copy in data/BootL.dxf and data/bootl-outline.json.
- Pocket 5 mm deep from stock top, flat floor.
- Tool: 3.1 mm flat end mill, 1 flute.
- Stepover 0.78 mm (25% of D), stepdown 2 mm (levels at -2, -4, -5).
- Wall stock 0.3 mm, floor stock 0, one finish pass, conventional.
- Feeds 1200 mm/min, plunge 200, ramp 610 (feeds do not affect generate time).

Both toolpaths cover the same area: x +-28.778, y +-29.54, down to z -5
(tool radius 1.55 + 0.3 wall stock inside the outline).

## How it was timed
- Competitor: generate started through its public automation API, status
  polled every 20 ms until done (poll round trip 3.6 ms). CPU under 60% and
  nothing else running. Windows 11 desktop, same machine LienCAM is benched on.
- Generate only: no simulation, no post.

## What came out
| | Competitor (11-15) | LienCAM (copy saved in Full Suite, project dated 10-18) |
|---|---|---|
| Generate time | 1.16 s | not re-timed for this pack |
| Moves | 21,884 | 33,146 |
| Path length | 15.9 m | 23.6 m |
| Lifts (> 1 mm up) | 14 | 4 |
| Estimated cycle | 11.1 min * | 18.1 min |

\* The competitor's machine profile caps the spindle at 7500 rpm; this only
changes its cycle estimate.

Picture: bootl-toolpaths-top.png (top view, all levels, both programs).
The competitor's full move list is data/competitor-bootl-moves.json
(fields: k = move kind feed|ramp|link|rapid|plunge, x, y, z in mm; z 0 = stock top).

## Notes for the architect
- Time LienCAM on this same op with the repo's own bench tools to get the
  ratio on current code; the LienCAM row above is from a saved project, not a fresh run.
- Our steady load is the lead (keep it); this pack is about generate speed only.
