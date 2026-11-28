# Hole and thread callouts on drawings (LATER-26)

Plan row LATER-26. Print-aid scope from LATER-25 (owner card 11-25, "Print aid first"); see
[FULL-DRAFTING-SPEC.md](FULL-DRAFTING-SPEC.md) FD-40 and FD-41 for the later full-drafting forms.

## Measured: what the model keeps per hole

A Hole is one Model feature (`opType: 'hole'`, `src/components/model3d/dialogs/HoleDialog.tsx`, `HoleFeaturePayload`):

| Kept | Where | Used for |
| --- | --- | --- |
| Stable feature id (`F3`) | DAG node id | names the hole across edits |
| Wall and floor face ids `F3:HOL:i<n>:wall` / `:floor` (`geom/worker/sweep-lineage.ts holeFaceId`) | ElementMap | a drawing reference already points at these (diameter dimension on a hole wall) |
| Style: simple / counterbore (cbDiameter, cbDepth) / countersink (csDiameter, csAngleDeg) | `payload.style` | callout lines |
| Depth: blind distance or throughAll | `payload.depth` | `THRU` or `X n DEEP` |
| Thread (tapped hole): designation, tapDepth, drillPointDeg; style is the pilot hole | `payload.thread` | thread callout |
| Points (one per hole of a row or circle) | `payload.points` | the `4X` count |

Not kept: anything on the face itself. The wall's geometry snapshot has the radius and axis only, so depth, thread and
counterbore come from the feature payload, found through the feature id inside the wall's stable id.

## How drawing dimensions resolve ids today

`DrawingReference` (types.ts) holds a face selector (stable id) plus a witness (role, orientation, geometry signature).
`resolveDimension` (annotations.ts) asks the ElementMap for the face, accepts only an exact or unique-lineage survivor,
and otherwise reports stale, missing or ambiguous with the last-good value kept ([ASSOCIATIVE-TECHNICAL-DRAWINGS.md]
(ASSOCIATIVE-TECHNICAL-DRAWINGS.md) section 4.2).

## Design

A callout is a diameter dimension that carries `hole: { featureId, lastGoodText }`.

- It reuses the diameter reference, so it follows the hole wall after a model edit and reads stale, with its last text,
  when the wall is gone, exactly as a dimension does.
- Its text is generated, never typed: the current hole recipe is read from the feature payload through the feature id in
  the resolved wall id (`holeCallouts.ts`). A hole the model has no recipe for (imported) shows the measured diameter.
- Text: `4X ⌀6.00 THRU`, `⌀6.00 X 12.00 DEEP`, tapped `M6x1.0 X 10.00 DEEP` over `⌀5.00 DRILL X 14.00 DEEP`, The thread depth is always the model's own tap depth, independent of the drill: a through-drilled pilot tapped 10 deep reads `M6x1.0 X 10.00 DEEP` over `⌀5.00 DRILL THRU`, never `M6x1.0 THRU`.
  counterbore `CBORE ⌀11.00 X 6.50 DEEP`, countersink `CSK ⌀12.00 X 90°`.
- The scene (`scene.ts`) draws it from the same lines for PDF and DXF.
