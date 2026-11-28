# Sketch layers and one Toolpath picker - architect plan (Design redo steps 4 and 7)

Architect, 2026-11-01. Answers the Design workspace redo plan (claude.ai artifact A2y3JnLbUe21JwoNMAfHZT, owner
ticked steps 2-7 the same day). Read from ui/m2. Line numbers are approximate pointers, not contracts.

## Rule both steps keep

Toolpath and Setup keep reading what they read today: `params.geometryId`, `params.loopIds`, `faceScope`,
`modelReferences`. New data lives in the sketch and in a per-operation pick list; one pure resolver turns picks into
those fields before dispatch.

## Step 4 - one sketch, many layers

Today:
- `Sketch.layerId` (src/lib/sketch/types.ts ~902) ties one sketch to one 2D layer; entities carry only a DXF-name
  `layer?: string` (~40). Blocks exist (~362 entity, ~402 shared def, `blockDefs`).
- Old DXF path makes one 2D layer per DXF layer, id = layer name (src/lib/import/dxfImporter.ts ~144, ~659); opening a
  layer lifts it into its own sketch and Finish bakes only that layer (src/store/index.ts ~23311-23355). That is why
  3 layers show as 3 sketches. The new Import card already puts all layers in one sketch (ImportCard.tsx ~65).
- Extrude stores `sketchId` + `profileSelector` (whole / region(s) / chain; workbench/regionSelector.ts ~39);
  regions are recomputed every rebuild.

Shape:
- `Sketch.layers: {id, name, color, lineLook, visible, locked}[]`, `Sketch.currentLayerId`,
  `Sketch.groups?: {id, name, memberIds[]}[]`. Each entity gets `layerId: string` (replaces `layer?: string`).
  Membership on the entity, because copy/offset/pattern already carry per-entity fields; groups are id lists.
- Drop `Sketch.layerId`: one sketch holds many layers, and a part may hold many sketches (the imported base sketch,
  face sketches, boundary sketches for adaptive clearing or facing past a face's edges). Lane A must NOT enforce one
  sketch per part; it only stops one sketch being one layer. The imported multi-layer sketch is the first step of the
  part's history and 3D steps build on it - it is never converted into another entity (owner, 11-01 14:20Z).
- Finish bakes once per sketch layer (filter top-level entities by layer BEFORE block expansion, blocks.ts ~292),
  each writing a normal 2D layer with the SAME id as the sketch layer, all in ONE `setGeometryLoops` call (one undo,
  stable loop ids). Toolpath/Setup see no difference.
- Layer ids are minted once and never change (not the DXF name). Model-linked ids become
  `sketch-input:<item>:<node>:<layer>`; fix the first-colon parser in src/lib/cam/sketchInput/index.ts ~62.
- 3D steps: add `{kind:'layer'|'group'|'block', id}` to the profile selector; resolves at rebuild to the regions
  whose boundary entities are all in that set; nothing matches -> the step refuses and says why.
- ADR-0040: no migration. Bump the file version, refuse old files; delete `Sketch.layerId`, the first-match
  fallbacks (types.ts ~903-915), the per-layer lift path and name-as-id layers.

Risks to test for:
- Moving an entity to another layer changes its loop id (layer is in the id, src/lib/geometry/loopId.ts ~98); ops
  that picked it lose it (they report it, never cut something else).
- Shape-follow memory is in-memory only (ui2/sketch-input/actions.ts ~113) - lost on reload, must go per-layer.
- `sketchLoopEntityIds` re-bakes once per entity (sketchInput/index.ts ~378) - slow on big DXFs.
- Finish writes loops then sketch in two steps, and model undo is a separate stack from project undo.
- Lock is only checked on open (~23428); with one sketch it must be checked per edit.
- Shared vs plain blocks prefix member ids differently (blocks.ts ~299); converting changes region ids.
- "All loops" ops (empty `loopIds`) on a multi-layer part would take every layer - decide hidden layers.

## Step 7 - one picker for 2D and 3D

Today: 2D ops = `geometryId` + `loopIds`; a new-UI face pick becomes a frozen derived outline layer
(ui2/operation-card/facePick.ts). 3D ops = part in `geometrySelections[0]`, faces in `params.faceScope.faceIds`
(numbers). Model parts in `modelReferences`. One mix exists: a 2D op's model-face boundary, re-derived per compute
(store ~19455, ~7613). 3D boundary only comes from stock (~3800, ~8808); the engines already accept clip rings
(cam3d/integration/adaptive3dOperation.ts ~557, parallel3dOperation.ts ~101). Stale marking:
`outdateOpsReferencingGeo` (~559) from `setGeometryLoops` (~19129), no reason recorded.

Shape:

```ts
Operation.picks?: Array<{ partId: string; role: 'cut'|'boundary'|'avoid'|'floor' } & (
  | { kind: 'face'|'edge'|'body'; modelItemId?: string; bodyId: string; stableIds: string[] }
  | { kind: 'sketch-layer'; sketchId: string; layerId: string }
  | { kind: 'sketch-group'; sketchId: string; groupId: string }
  | { kind: 'sketch-block'; sketchId: string; blockId: string }
  | { kind: 'profile'; loopId: string })>
```

A pure resolver outside src/lib/cam turns picks into the old fields at compute time, so layer/group/block picks
follow sketch edits.

## Work orders (ENGINE = architect lane, opus-high, before/after for the owner)

| Order | What | Paths (rough) | After | Who |
|---|---|---|---|---|
| A | sketch layers: data shape, per-layer Finish bake, DXF into one sketch | lib/sketch/types.ts, lib/sketch/import, store Finish | Design step 2 | architect lane (store + shared) |
| B | layer UI: panel, current layer, lock, line look, groups | src/ui2/sketch, lib/sketch/sketcher | A | Project |
| C | multi-layer model-sketch link | lib/cam/sketchInput | A | ENGINE |
| D | layer/group/block selectors in Extrude and 3D steps | regionSelector.ts, lib/cam/modelWorkbenchHelpers.ts | A | ENGINE |
| E | picks type, resolver, stale marking with a reason | src/types, src/store | A | architect lane |
| F | one picker in the Operation card | ui2/operation-card (facePick.ts, createTarget.ts) | E | Project |
| G | boundary sketch as the 3D adaptive area | store ~8808, cam3d | E | ENGINE, high risk |
| H | clearing past a 3D face's edges | lib/cam face/clear, cam3d reach | E | ENGINE, high risk |

C, D, E can run in parallel after A. None start before the owner's usage plan allows (11-01 weekly 78%).

## Owner rulings (MC card, 2026-11-01 14:34Z: "Use all 7 defaults")

1. Block members take the block's layer (resolved at the top-level instance).
2. A hidden layer stays out of Toolpath.
3. A group may span several layers.
4. Line look is display only (not written to DXF export).
5. A picked single profile follows its shape.
6. A picked face becomes a live face reference (not a frozen outline copy).
7. Reach past a face's edges defaults to one tool radius, editable.

Owner note with it: moving entities between layers, block editing, how reused blocks update and blocks inside
blocks must be designed intentionally (nesting is wanted: one edit updates every tied copy). Architect proposal sent
to the Design thread: drag onto a layer row or right-click "Move to layer >"; a block instance moves as one item;
double-click = edit block in place (rest dimmed, nesting breadcrumb, Done/Cancel, live "updates N copies",
"Make unique" breaks one copy off); nested blocks edited one level at a time; a block may never contain itself
(refused with a plain reason). Block definitions stay per sketch (`blockDefs`); a nested reference is an instance
entity inside a definition. Pictures to the owner before lane B.

## Shared parts and variants (owner, MC 2026-11-01 14:50Z)

Ruling: a part used in several setups/beds is ONE shared definition; a Design edit updates every place. He asked
for a way to branch or make a variation. Architect design:

- Data: `PartDefinition {id, name, history, revision}`; each placement is `PartInstance {id, definitionId, setupId,
  transform}`. Ops and setups reference the instance; geometry comes from the definition.
- Design shows "Used in 3 places" on the part bar before the first edit, so a shared edit is never a surprise.
- Make variant (right-click a placement, or the part bar): copies the definition's history into a new definition
  `{derivedFrom: parentId, derivedAtRevision}` named "<name> - variant 1"; the chosen placement(s) move to it.
  Make unique = Make variant for one placement.
- Design home lists variants under their parent. A variant shows "Parent changed" when the parent's revision moves
  on; "Bring in parent changes" re-applies the parent's new steps after the variant's own edits, and stops with a
  plain reason where a step it edited conflicts (no silent merge).
- ADR-0040: no migration of old files; a fresh project makes one definition per imported part.
- Order: after Design step 2 (one part on screen), before lane A, because lane A's sketch ids live inside the
  definition.

## Part configurations (owner 15:09Z; REPLACES the variants design above)

Owner: variants are part configurations - configurations control geometry, instances control placement, each
instance switches configuration easily; plan now, build as one system. Shape agreed with the Design thread:

- `PartDefinition {history, params, configurations[{id, name, valueOverrides{paramId: expr}, suppressedStepIds[]},
  defaultConfigurationId}`; `PartInstance {partId, configurationId, pose/turn/flip, zAnchor}`.
- Structural edits hit every configuration; value edits hit the active one. Overrides feed the existing parameter
  DAG and RegenScheduler (no second engine). Geometry cache key = (part, configuration, history+params version).
- "Make variant" = New configuration; "Make unique" = a one-place configuration; the linked fork is replaced by a
  plain "Save as new part" copy (no merge engine).

Architect additions (binding for the lanes):
1. A step that depends on a suppressed step is suppressed with it in that configuration, and the tree says why.
2. Toolpath picks resolve per instance: a pick on a face/layer the instance's configuration suppresses makes the op
   refuse with a plain reason ("Pocket 2: face F12 is suppressed in configuration Short") - never cut something
   else, never silently drop the pick.
3. Ops reference the instance, so two instances of one part in different configurations get their own toolpaths.
4. Deleting a configuration that instances use is refused with the list of instances (or "Move them to <default>").
5. Switching an instance's configuration is one project undo step and marks that setup's ops (and any posted
   program) outdated with the reason "configuration changed".
6. Sketch dimensions and layer visibility: only values in the parameter table are overridable; to vary a sketch
   value, promote it to a parameter (one click from the dimension). Layer show/hide is NOT per configuration.
7. Agent/MCP commands get `configurationId` on part reads and edits in the same lane.
8. Order: this is the shared-parts lane, after Design step 2 and before lane A.
