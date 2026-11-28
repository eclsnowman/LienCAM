# Adaptive-clearing engine licence boundary

The FreeCAD Adaptive2d port is LGPL-2.1-or-later, Copyright (c) 2018
Kresimir Tusek. See [LICENSE](LICENSE), root NOTICE and THIRD_PARTY_LICENSES.md.
The project is Apache-2.0 (ADR-0056); modifications to the port retain LGPL.
Relocated linking files are classified in ../../../../kernel/linking/adaptive/README.md.
Both folders ship in the replaceable assets/adaptive2d-engine.js module.

## LGPL-2.1-or-later files

- `boundaryReturn.ts`
- `clipperEngine.ts`
- `emit.ts`
- `engagePoint.ts`
- `engagementPoint.ts`
- `geom.ts`
- `index.ts`
- `interpolation.ts`
- `loopbackFillet.ts`
- `offsetMemo.ts`
- `processFeature.ts`
- `rapidCorridor.ts`
- `steering.ts`
- `toolGeometry.ts`
- `wallCleanLoop.ts`

## LienCAM-original files (Apache-2.0)

- `allowancePath.ts`
- `boundedCleanPath.ts`
- `clearedBitmaps.ts`
- `cutterRouteCutsWall.ts`
- `departureLoad.ts`
- `entryPolicy.ts`
- `filletArcs.ts`
- `lazyTopTiles.ts`
- `operatorNotices.ts`
- `repositionTime.ts`
- `stockBitmap.ts`
- `workholdingIsland.ts`

## Source-history classification (P4-67)

The six previously unmarked helpers were introduced as project implementations,
not upstream ports: clearedBitmaps.ts (39e9afc5db), stockBitmap.ts (032bd0176e),
cutterRouteCutsWall.ts (e835d2dd93), departureLoad.ts (7669c70f0a),
entryPolicy.ts (dd7ca173b6), repositionTime.ts (b850cece6b). Their additions
implement bitmap measurements, analytic wall tests, feed metadata, a policy
adapter and application move timing, respectively. Imports of ported code do
not replace their original authorship. Existing original classifications are
retained: boundedCleanPath.ts (36c706e37), operatorNotices.ts (WO-1540),
workholdingIsland.ts (WO-1579/1618), filletArcs.ts (ff2cf20d2b).
BoundaryReturn, offsetMemo and rapidCorridor retain their existing LGPL marking.
allowancePath.ts was introduced in 759a77cacf as an original allowance-offset
and cleanup helper; it retains its Apache-2.0 SPDX header.
lazyTopTiles.ts was introduced by P1-130 as an original per-tile cache over
LienCAM's own stock tiles (cam3d/stock); it carries an Apache-2.0 SPDX header.

## Adding a file here

Record each new file in the appropriate list and add its SPDX header.
Ports retain their upstream copyright; original helpers use Apache-2.0.
