# BootL 2D Adaptive Speed Pack - v1 (2026-11-15)

Version: v1. If you get a later vN, use that one.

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
