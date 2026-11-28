# Shared non-cutting link contract

Raster finishing delegates through `src/cam3d/pathbuild`: Scallop and Surface Spiral to
`finishLinker3d.ts`, Parallel and Pencil (and Steep and Shallow's shallow half) to
`finishPasses.ts` on the shared `linkProgram.ts`, all with `planNonCuttingLink`.
Cutting pass generation is unchanged. Family adapters retain their candidate
geometry and use shared non-cutting proof/choice. The older family table is
diagnostic provenance, not a set of runtime feature switches.

Spec H3 removes the inert `retractType` and `transitionType` fields from the
operation contract and defaults. L1/L2 already define automatic choice by proof
and machine time; an arbitrary user ceiling must not veto a necessary safety lift.
`LINKING_POLICY_DECISIONS` records each historical MD-60..66 disposition.

Spec L7 makes `standoffs.ts` the actual source of clearances in all consumers,
including legacy adapters: proven material top 0.5 mm, standing-stock gap 1 mm,
cleared-floor default 0.3 mm, finished-surface microhop 0.127 mm, peck re-approach 0.5 mm,
link hop 1 mm, sliver hover 2 mm (seven rows).
These are physical purposes, not family overrides. Only finishing's proven-top
gap changes (1 -> 0.5 mm); other values are retained. The operation's floor-hop
setting remains an override; Feed Height does not raise it (L4/L5).

`nonCuttingLink.ts` takes the actual cutter, live production ZDexelField,
pass endpoints, the actual retract entry alternative and target machine facts.
It queries stock BEFORE each candidate, searches low straight/dogleg/grid routes,
then prices the actual emission through estimateRuntimeMs with axis velocities
and available accelerations. A clear low route wins within 10 percent of the
retract plus its real cutting re-entry. Returned travel is rapid/link only;
cutting re-entry belongs to the family and is separately included in pricing.

The lateral envelope is a flat full-width cylinder enlarged by at least 1 mm
plus the dexel half-cell diagonal. Departures lift vertically from the just-cut
pose; arrivals descend only into proved cleared poses. The whole lateral flight
has the side gap, with no cutting frontier connector disguised as a link.
The floor-hop setting controls the floor raise. Only accepted cutting motion is
removed with production removeSweep. A trial never credits its future cut.

Unknown stock never permits a low link or a rapid descent to an unproved Feed
Height. The authored safe plane remains the existing explicit safety assumption;
no claim is made that unknown material above that plane is modeled. Unsupported
sweep profiles likewise receive no low-link permission.

The production adapter carries preceding enabled-operation stock and real machine
facts through the existing worker. The old untimed raster lowering pass cannot
change a chosen route afterwards. Existing dependency fingerprints invalidate
paths whose preceding stock changes.
Generator revisions also invalidate pre-contract raster output on project open.
Fixed travel and Feed-entry heights enter the proof; generation and Post retain
the proved entries instead of inserting a later blind rapid to Feed Height.

The search is bounded (4096 grid expansions). Resolution can cost an opportunity,
never admit an unproved edge. This is not a continuous global optimum claim.
See `src/tests/evidence/link-contract-raster/` for production replays and motion
review evidence.

The folder holds 53 TypeScript modules (the `adaptive/` subfolder included). The table
lists the main entry points only.

| File | What it holds | Today's original (read-only) |
|---|---|---|
| `primitives.ts` | approach / retract primitives: Clearance -> Retract -> Feed approach, feed plunge, retract, WO-2835 floor hop | `src/lib/cam/moves/index.ts` |
| `finishLinker3d.ts` | 3D raster finishing linker (Scallop, Surface Spiral) | `src/cam3d/pathbuild/index.ts` |
| `finishPasses.ts` | sampled finish passes (Parallel, Pencil, shallow half) as one candidate program on `linkProgram.ts` | `src/cam3d/pathbuild/index.ts` |
| `waterlineLinker.ts` | waterline's own linker (steep half too) | `src/cam3d/strategies/waterline/link.ts` |
| `roles.ts` | the closed role vocabulary, one feed row per role, and the retained IR mapping | `src/types` MoveRole, `feedrates.ts`, `cam3d/ir/toToolpathMoves.ts` |
| `standoffs.ts` | one immutable clearance table by physical purpose, read by every consumer | legacy constants are aliases of its rows |
| `cases.ts` | link spans, link case (short gap, long gap, level change, between regions), link outcome | - |
| `mapping.ts` | diagnostic family/case outcomes; no ignored selector arguments | each family's link code (cited per row) |
| `policy.ts` | fixed policy description and seven explicit decisions; no configurable inert switches | - |
| `service.ts` | `createLinkingService()` | - |

Parity proof: `src/tests/kernel/linkingParity.wo3026.test.ts` (production runs, recorded
calls replayed through the kernel copies) and `linkingUnits.wo3026.test.ts`.

Family-specific cutting entries, candidate geometry and additional analytic
proof remain in their adapters. They are not alternatives selected by
`LinkingPolicy`. The shared planner proves and prices non-cutting candidates.
Rest-aware postprocessors are retained; extending them to every cutting move
requires the P1-E stock acceptance proof (L3/S1).


PR #612 round 2 keeps the engine boundary intact. Engines enter through
`lib/cam/operationManifest -> kernel/registry`; the manifest composition root
installs the existing stock, swept-tool, feed-conversion and timing services in
`LinkRuntime`. Kernel linking imports its own value types and ports only. Direct
headless users install those production ports through the manifest before use.
No second stock model or runtime estimate was introduced.
Board #32: the finish ride's part proof (`partSweep.ts`) reads candidate triangles through the
`partTriangles` port; the one triangle index of the finished part lives in the Surface seam
(`src/cam3d/kernel/partTriangleIndex.ts`), and Linking keeps no bins of its own. Next step: that shared
index also serves the exact gouge judges, so `measureExactBallGouge` / the exact flat judge stop building
their own bins (`TriangleBins` in `lib/analysis/toolpathExactGouge.ts`).
Constant aliases read the dependency-free clearance table directly; stock/time
services still enter through the manifest. The import guard names these consumers.

Candidate routes cannot exceed the resolved traverse ceiling. A standalone Smart
finish retains its resolved Retract floor; preceding-operation stock evidence
allows the low-link search. Saved raster entries may span the air between authored
Clearance and a stock-lifted traverse plane, while ordinary CUT geometry remains
bounded by authored Clearance. The operation floor remains unchanged.
