// WO-3300 (UI M2 W2-7a): the regen replay executor.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { filletShapeOf } from '../../../geom/filletShape'
import { chamferShapeOf } from '../../../geom/chamferShape'
import type { FeatureOp, DagNodeSnapshot } from '../../../doc'
import { resolveReferencesThroughMirrors } from '../../../doc/features/bodyTransform'
import { isFormFeaturePayload, buildFormBody } from '../../../form/formBody'
import type { OpResult, StableId, BodyHandle, ProfileRegion, Diag, RevolveRequest, BooleanRequest, FilletRequest, ChamferRequest, ShellRequest, Vec3, DraftRequest, SweepRequest, LoftRequest, HoleRequest } from '../../../geom/geom-service'
import { type SketchChainPathSelector, resolveSweepPathChain } from '../../../geom/sweep-path'
import { bodyCopiesRefusalText, mirrorCarryReplayText } from '../../../lib/operatorLabels'
import { replayBodyCopiesGroup } from '../../../doc/features/bodyCopies'
import { hasBodyAtPositionOf } from '../../../doc/features/bodyDependencies'
import { replayFeaturePatternNode, replayMirrorNode } from './replayBodyCopies'
import { loadCachedStep } from '../../../lib/stepCache'
import { loadCachedSTL } from '../../../lib/stlCache'
import { convertPrismaticMesh } from '../../../mesh/prismatic'
import { importStl } from '../../../mesh/stl'
import { isReliefFeaturePayload, type ReliefKernelFields, reliefKernelFields, pictureOf } from '../../../relief/reliefFeature'
import { makeDatumAxisExecutor, makeDatumPointExecutor, makeDatumPlaneExecutor, makeSketch3dExecutor, revolveAxisLine } from '../../../sketch3d'
import { isWorkbenchBodyOpType, liveBodyFeatureIds, resolveBodyTargetLineage, bodyFeatureIds } from '../bodyLineage'
import type { BooleanFeaturePayload } from '../dialogs/BooleanDialog'
import type { ChamferFeaturePayload } from '../dialogs/ChamferDialog'
import type { DefeatureFeaturePayload } from '../dialogs/DefeatureDialog'
import type { DraftFeaturePayload } from '../dialogs/DraftDialog'
import { draftFaceNormalPlane, draftPullDir, draftNeutralPlane, buildAxisPathChain } from '../dialogs/dressUpGeometry'
import { draftUnderChamfer } from '../../../lib/cam/draftUnderChamfer'
import type { ExtrudeFeaturePayload } from '../dialogs/ExtrudeDialog'
import type { FilletFeaturePayload } from '../dialogs/FilletDialog'
import type { HoleFeaturePayload } from '../dialogs/HoleDialog'
import type { LoftFeaturePayload } from '../dialogs/LoftDialog'
import type { PushPullFeaturePayload } from '../dialogs/PushPullEditDialog'
import type { ResizeHoleFeaturePayload } from '../dialogs/ResizeHoleDialog'
import type { RevolveFeaturePayload } from '../dialogs/RevolveDialog'
import type { ShellFeaturePayload } from '../dialogs/ShellDialog'
import type { SweepFeaturePayload } from '../dialogs/SweepDialog'
import { buildExtrudeRequest } from '../workbench/extrudeParams'
import { resolveDrivenPayload } from '../workbench/featureDimension'
import { resolveExtrudeSelection, resolveProfileSelector } from '../workbench/regionSelector'
import { holeDepthFields, resizeHoleKernelRequest, reliefKernelRequest } from './pickModes'
import { type ReplayWorld, isImportedFilletPayload, importedFilletRequest, isImportedChamferPayload, importedChamferRequest } from './previewTypes'
import type { WorkbenchScope7 } from './scope'
import { extrudePlaneDef, sweepPathText } from './workbenchBasics'
import { analyticAxisFaceGeometry, holeReplayResult, upstreamFeatureIds } from './workbenchDiagnostics'
import { useCallback } from 'react'

export function useReplayExecutor(scope: Pick<WorkbenchScope7, 'clientRef' | 'makeReplayFinalizer' | 'modelItemId' | 'solveServiceRef' | 'workbenchText'>) {
  const {
    clientRef, makeReplayFinalizer, modelItemId, solveServiceRef, workbenchText
  } = scope
  const makeReplayExecutor = useCallback(
    (world: ReplayWorld): FeatureOp => {
      const finalizeBody = makeReplayFinalizer(world)
      const run = async (stored: DagNodeSnapshot): Promise<OpResult> => {
      const client = clientRef.current
      if (client === null) {
        return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: workbenchText('SolidsWorkbenchPage.clientNotReady') } }] }
      }
      // WO-3244: a feature authored on a body a Mirror later replaced keeps
      // its own references; they are resolved through the Mirror's CURRENT
      // plane here, the same resolver the background replay runs, and never
      // written back - so moving the plane carries them along.
      const throughMirrors = resolveReferencesThroughMirrors(world.dag, stored, world.lookupExtrudePlaneTarget ?? ((id) => extrudePlaneDef(world.dag, id, world.scheduler.statusOf(id))))
      if (!throughMirrors.ok) {
        const name = typeof stored.payload.name === 'string' ? stored.payload.name : undefined
        return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { id: stored.id, reason: mirrorCarryReplayText(throughMirrors.error, name) } }] }
      }
      const node = throughMirrors.node
      // WO SKC-5: 'datum' (face-plane frame resolution) and 'sketch' (which
      // now covers BOTH the pre-existing rectangle-profile sketches -- whose
      // payload carries no `document`, so makeSketch3dExecutor would choke
      // on it -- and the new sketch3d-backed face sketches) each own their
      // own FeatureOp; datumPlane.ts/regen.ts are the SAME datum/regen
      // modules the backend integration tests already exercise directly.
      // WO-2222: an axis datum re-reads its faces; a cylinder's exact axis point comes from the worker.
      // WO-2223: so do a point and a plane made from picks (a tangent plane reads the radius too).
      if (node.kind === 'datum') {
        const owners = node.consumes.flatMap((id) => world.bodyHandles.get(id) ?? [])
        const handles = [...new Set([...owners, ...world.bodyHandles.values()])]
        const lookup = (faceId: StableId) => analyticAxisFaceGeometry(client, handles, world.map, faceId)
        if (node.payload.datumType === 'axis') return makeDatumAxisExecutor(world.dag, world.map, lookup)(node)
        if (node.payload.datumType === 'point') return makeDatumPointExecutor(world.dag, world.map, lookup)(node)
        return makeDatumPlaneExecutor(world.dag, world.map, lookup)(node)
      }
      // WO SKC-15C: a PACKAGE sketch (`payload.sketch`) re-derives its ProfileRegion from the plane's
      // CURRENT frame on every regen pass -- that is what makes "the sketch follows the moved face"
      // (SKC-5 AC #3) true for the new sketch model, and it is the branch SKC-15B did not add. Sits
      // ABOVE the sketch3d branch because the two payload shapes are mutually exclusive and this is
      // the only one the workbench still creates.
      if (node.kind === 'sketch' && typeof node.payload.sketch === 'object' && node.payload.sketch !== null) {
        return { ok: true, diagnostics: await world.recomputeSketchProfile(node.id) }
      }
      if (node.kind === 'sketch' && typeof node.payload.document === 'object' && node.payload.document !== null) {
        const solveService = solveServiceRef.current
        if (solveService === null) {
          return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: workbenchText('SolidsWorkbenchPage.sketchSolverNotReady') } }] }
        }
        return makeSketch3dExecutor(world.dag, solveService, world.scheduler, world.map)(node)
      }
      // WO INT-6A (P4 seam): a STEP import is its OWN DagNodeKind ('import',
      // dag.ts DAG_NODE_KINDS -- distinct from 'feature'), reserved for exactly
      // this since UI-18's editEntryFor/FeatureTree's KIND_ICON already carry a
      // dedicated case/icon for it that nothing ever created. Unlike every
      // 'feature' opType below, this has no parametric recipe to replay --
      // its payload carries no geometry (dag.ts: "Never geometry"), so the
      // original file bytes are the thing regeneration replays, cached in the
      // SAME IndexedDB store the lab page's brep bodies use (stepCache.ts).
      // Missing bytes (e.g. an IndexedDB clear between sessions) refuse BY
      // NAME rather than silently producing an empty/stale body -- the same
      // "Re-import the file" contract restoreScene.ts's brep path already
      // established.
      if (node.kind === 'import') {
        const fileName = typeof node.payload.fileName === 'string' ? node.payload.fileName : node.id
        // WO INT-6A-R1 (audit major, INT-6A.audit.json findings[1]): a node
        // created before this fix has no `cacheKey` payload field -- fall
        // back to node.id, the ONLY key its bytes were ever cached under,
        // so an already-saved project's import still replays. A brand-new
        // import always carries a real cacheKey (handleImportStepFileChange
        // above), so this fallback is read-compat only; it never becomes a
        // NEW source of the cross-document collision this WO fixes, since
        // fresh imports never share a random UUID. If the fallback key also
        // misses (bytes genuinely gone), that is exactly the pre-existing
        // "missing from IndexedDB" fail-loud path just below -- no separate
        // handling needed.
        const cacheKey = typeof node.payload.cacheKey === 'string' ? node.payload.cacheKey : node.id
        // WO INT-6A-R1 (audit blocker, INT-6A.audit.json findings[0]): disposed
        // BEFORE loadCachedStep/importStep run, not just before the eventual
        // success return -- every failure exit below (missing cache bytes,
        // fatal kernel diagnostic, zero-body, multi-body) must leave NO live
        // handle for this node id, matching disposePriorReplayHandle's own
        // "there is no handle for this node id at all while a replay is in
        // flight" contract every other body-producing branch gets by calling
        // this right before its own kernel op. A failed replay must never
        // leave the PRIOR successful import's handle reachable from
        // fullResync's liveBodyFeatureIds (mesh/pick/export all derive from
        // bodyHandlesRef.has(id) through that function) while the node
        // reports failed.
        await world.disposePriorReplayHandle(node.id)
        const bytes = await loadCachedStep(cacheKey)
        if (bytes === null) {
          return {
            ok: false,
            diagnostics: [{
              code: 'KERNEL_OP_FAILED', severity: 'error',
              params: { reason: workbenchText('SolidsWorkbenchPage.cachedSTEPBytesForAreMissingFromIndexedDBRe', { fileName: String(fileName) }) },
            }],
          }
        }
        const imported = await client.importStep(bytes, node.id)
        for (const importedBody of imported.bodies) world.ownHandle(importedBody.handle)
        const fatal = imported.diagnostics.find((d) => d.severity === 'error')
        if (fatal !== undefined) {
          await Promise.all(imported.bodies.map((b) => world.disposeHandle(b.handle)))
          return { ok: false, diagnostics: imported.diagnostics }
        }
        if (imported.bodies.length === 0) {
          return {
            ok: false,
            diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: workbenchText('SolidsWorkbenchPage.containsNoSolidBodies', { fileName: String(fileName) }) } }],
          }
        }
        // INT-IMPORT-EDIT stage 3: a multi-body STEP wrap mints ONE import node
        // per solid, each carrying `bodyIndex`. A node WITH a bodyIndex owns
        // exactly that solid of the file; a node WITHOUT one keeps the original
        // INT-6A single-body-only contract (refuse a multi-body file BY NAME).
        const bodyIndex = typeof node.payload.bodyIndex === 'number' ? node.payload.bodyIndex : undefined
        if (bodyIndex === undefined) {
          if (imported.bodies.length > 1) {
            // WO INT-6A: the workbench's DAG models one body per node -- a
            // multi-body STEP with NO bodyIndex refuses BY NAME rather than
            // silently keeping only bodies[0] and dropping the rest. WO-2796:
            // the Model screen's Import counts solids first and mints one
            // indexed node per solid, so only a node minted without a count
            // reaches here. Every minted handle is disposed here (none is
            // adopted into bodyHandlesRef), so nothing leaks.
            await Promise.all(imported.bodies.map((b) => world.disposeHandle(b.handle)))
            return {
              ok: false,
              diagnostics: [{
                code: 'KERNEL_OP_FAILED', severity: 'error',
                params: { reason: workbenchText('SolidsWorkbenchPage.containsBodiesTheWorkbenchImportsOneBodyPerAction', { fileName: String(fileName), length: String(imported.bodies.length) }) },
              }],
            }
          }
          const body = imported.bodies[0]
          return finalizeBody(node, { ok: true, body: body.handle, elementMap: body.elementMap, diagnostics: imported.diagnostics })
        }
        // Multi-body fanout: this node adopts ONLY its own solid. Refuse BY NAME
        // when the index outruns the file (e.g. the STEP was re-imported with
        // fewer solids after a reload) rather than silently picking a wrong body.
        if (bodyIndex < 0 || bodyIndex >= imported.bodies.length) {
          await Promise.all(imported.bodies.map((b) => world.disposeHandle(b.handle)))
          return {
            ok: false,
            diagnostics: [{
              code: 'KERNEL_OP_FAILED', severity: 'error',
              params: { reason: workbenchText('SolidsWorkbenchPage.solidIsMissingTheFileNowContainsSolidS', { fileName: String(fileName), value2: String(bodyIndex + 1), length: String(imported.bodies.length) }) },
            }],
          }
        }
        const selectedBody = imported.bodies[bodyIndex]
        // Dispose every sibling solid this node does NOT own (each sibling import
        // node re-imports the file and keeps its own index), so nothing leaks.
        await Promise.all(
          imported.bodies.filter((_, i) => i !== bodyIndex).map((b) => world.disposeHandle(b.handle)),
        )
        return finalizeBody(node, { ok: true, body: selectedBody.handle, elementMap: selectedBody.elementMap, diagnostics: imported.diagnostics })
      }
      // MSH-3 wiring (INT-IMPORT-EDIT stage 4 / REV-ENG rung 0): replay a
      // prismatic-mesh import. Mirrors the 'import' branch above exactly --
      // dispose the stale handle FIRST, refuse missing bytes BY NAME -- but the
      // body is produced by the mesh -> B-rep pipeline instead of importStep:
      //   loadCachedSTL(cacheKey) -> importStl().mesh -> convertPrismaticMesh
      //   -> client.makeSolidFromPlanarFaces(faceSet).
      // Curved / non-watertight / degenerate meshes are REFUSED with the
      // converter's OWN typed, region-naming message (ADR-0003: no partial
      // solids, no silent fallback). The store's wrap action validated the
      // converter up front, so this normally succeeds; the fail-loud path is
      // defense in depth and covers a later reload where the bytes changed.
      if (node.kind === 'meshImport') {
        const fileName = typeof node.payload.fileName === 'string' ? node.payload.fileName : node.id
        const cacheKey = typeof node.payload.cacheKey === 'string' ? node.payload.cacheKey : node.id
        await world.disposePriorReplayHandle(node.id)
        const bytes = await loadCachedSTL(cacheKey)
        if (bytes === null) {
          return {
            ok: false,
            diagnostics: [{
              code: 'KERNEL_OP_FAILED', severity: 'error',
              params: { reason: workbenchText('SolidsWorkbenchPage.cachedSTLBytesForAreMissingFromIndexedDBRe', { fileName: String(fileName) }) },
            }],
          }
        }
        const conv = convertPrismaticMesh(importStl(bytes).mesh, { convertId: node.id })
        if (!conv.ok) {
          // The converter's OWN message (curved region names, hole/boundary
          // counts, degenerate-triangle count) surfaced verbatim.
          return {
            ok: false,
            diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: conv.message } }],
          }
        }
        const built = await client.makeSolidFromPlanarFaces(conv.faceSet)
        if (!built.ok || built.body === undefined) {
          return {
            ok: false,
            diagnostics: built.diagnostics.length > 0
              ? built.diagnostics
              : [{ code: 'SEW_FAILED', severity: 'error', params: { reason: workbenchText('SolidsWorkbenchPage.couldNotBeSewnIntoAClosedSolid', { fileName: String(fileName) }) } }],
          }
        }
        // Owned BEFORE the fatal-diagnostic check so no failure path leaks the
        // minted handle (same discipline as the 'import' branch).
        world.ownHandle(built.body)
        const meshFatal = built.diagnostics.find((d) => d.severity === 'error')
        if (meshFatal !== undefined) {
          await world.disposeHandle(built.body)
          return { ok: false, diagnostics: built.diagnostics }
        }
        return finalizeBody(node, built)
      }
      if (node.kind !== 'feature') return { ok: true, diagnostics: [] }
      const payload = node.payload
      // WO-3246: a linear body-copies group is not a body op of its own: it replays its members'
      // shared recipe (read before the body-op census below, which lists body ops only).
      if (payload.opType === 'bodyCopies') {
        return replayBodyCopiesGroup(world.dag, node, { client, lookupLiveBody: (id) => liveBodyFeatureIds(world.dag, hasBodyAtPositionOf(world.dag, node.id, bid => world.bodyHandles.has(bid))).includes(id) ? world.bodyHandles.get(id) : undefined, refusalText: bodyCopiesRefusalText })
      }
      const opType = payload.opType

      if (!isWorkbenchBodyOpType(opType)) {
        return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: workbenchText('SolidsWorkbenchPage.unknownOpType', { value1: String(String(opType)) }) } }] }
      }

      // WO UI-51A-R2 (audit MAJOR, CLASS CLOSURE): every branch below that
      // consumes exactly one upstream body by feature id (boolean's
      // target/tool, and the five dress-up/defeature ops that each supersede
      // a single ownerId) faces the SAME forced/persisted-payload risk the R1
      // audit found in the standalone Boolean picker: a plain
      // bodyHandlesRef.current.get(id) resolves a RETAINED-FOR-UNDO handle
      // even when `id` has since been consumed by a later feature. This is
      // the ONE shared refusal gate every such branch calls instead of a bare
      // .get -- it never resolves a superseded id, always refuses BY NAME.
      // Safe to call from a node's OWN branch: liveBodyFeatureIds only
      // supersedes an ancestor once ITS consumer already HAS a body handle
      // (that function's own header comment), and this node has none yet at
      // this point in its own regen -- so a node can never accidentally
      // supersede its own upstream target mid-lookup.
      //
      // WO UI-51A-R3 (audit MAJOR 1, over-filtering regression): a downstream
      // node that is ITSELF part of this SAME dirty closure (RegenScheduler.
      // markDirty expands an edit to the whole downstream reachability set,
      // regen/scheduler.ts) but has not replayed yet this pass still holds its
      // STALE prior handle in bodyHandlesRef -- disposePriorReplayHandle only
      // deletes it once THAT node's own branch starts, which topo order places
      // AFTER the node currently executing here. Counting that stale handle as
      // "has body" would walk its (also stale) `consumes` edge back through
      // the node being replayed right now and wrongly declare its own
      // legitimate upstream target superseded, before the still-scheduled
      // downstream node ever gets a chance to re-derive that edge.
      //
      // WO UI-51A-R4 (audit MAJOR, dirty-window correctness): R3's fix above
      // excluded EVERY dirty node uniformly, but a dirty node can also be
      // SKIPPED this pass (RegenScheduler.pass()'s suppressed/rolledBack/
      // failed-upstream/missing-upstream branches, regen/scheduler.ts) rather
      // than actually replay -- it never reaches its own kernel op, so it
      // never calls disposePriorReplayHandle and never re-derives its
      // `consumes` edge either. Excluding THAT node the same way a
      // guaranteed-to-replay node is excluded left its established target
      // wrongly unsuperseded for the remainder of the pass: an earlier
      // (in deterministic topo order) sibling could then resolve the SAME
      // target as live and consume it too, leaving both the sibling's new
      // body and the skipped consumer's retained last-good body live and
      // pickable simultaneously.
      //
      // WO UI-51A-R5 (audit MAJORs 1+2, "second bounce" -- governing ruling):
      // R5 replaced a hand-copied replay predicate with the scheduler-owned
      // disposition and eligibility queries used by pass() itself. A scratch
      // preview scheduler is intentionally fresh, though, so its status store
      // reports DEFAULT_STATUS ('dirty') for untouched nodes, including the
      // materialized owner copied into candidateHandles. That default is not
      // evidence that the owner will execute later: the current operation can
      // only execute after its real upstream closure. Preserve those handles
      // while the scheduler query continues to govern unrelated retained ones.
      // Keep the pure closure walk outside this already-heavy component so the
      // React Compiler can preserve the surrounding callback memoization.
      const currentUpstreamIds = upstreamFeatureIds(world.dag, node.id)
      const lookupLiveBody = (id: string): BodyHandle | undefined => {
        const live = liveBodyFeatureIds(world.dag, (bid) => {
          if (!world.bodyHandles.has(bid)) return false
          if (world.scheduler.statusOf(bid) !== 'dirty') return true
          if (currentUpstreamIds.has(bid)) return true
          return world.scheduler.supersedesDuringPass(bid, node.id)
        })
        return live.includes(id) ? world.bodyHandles.get(id) : undefined
      }

      if (opType === 'extrude') {
        const p = payload as unknown as ExtrudeFeaturePayload
        const sketchNode = world.dag.getNode(p.sketchId)
        // WO-3237: a saved open chain resolves to the chain itself and may be
        // built only as a Thin open wall; regions resolve exactly as before.
        const profileSelection = resolveExtrudeSelection(
          p.sketchId,
          sketchNode?.payload.regions as ProfileRegion[] | undefined,
          p.profileSelector,
          (id) => world.dag.getNode(id),
        )
        if (!profileSelection.ok) {
          return {
            ok: false,
            diagnostics: [{
              code: 'KERNEL_OP_FAILED',
              severity: 'error',
              params: {
                op: 'extrude',
                reason: workbenchText('SolidsWorkbenchPage.profileSelectorFor', { code: String(profileSelection.code), sketchId: String(p.sketchId), message: String(profileSelection.message) }),
              },
            }],
          }
        }
        await world.disposePriorReplayHandle(node.id)
        // WO INT-4A-R1 (R1.1): distance is a DRIVING value -- re-evaluated
        // fresh every regen pass through the same bound-expression seam
        // src/sketch3d/dimensionBinding.ts proved for sketch dimensions (see
        // workbench/featureDimension.ts). A literal (unbound) distance
        // returns unchanged, byte-identical to this WO's pre-R1.1 behavior.
        // WO UI-51A: direction (up/down/midplane) + boolean mode (new body/
        // add/remove/intersect + explicit target) are mapped onto the frozen
        // ExtrudeRequest by the ONE shared, fully-enumerated builder in
        // workbench/extrudeParams.ts (kernel untouched -- makeExtrude already
        // implements every cell, real-occt tested in src/tests/geom/
        // extrude.test.ts). Every accept/refuse path lives there; a refusal
        // surfaces as a named KERNEL_OP_FAILED diagnostic (last-good fx diag
        // carried alongside so a bad expression still reports too).
        // WO UI-51A-R1 (audit MAJOR 1, defense in depth): a plain
        // bodyHandlesRef.current.get(id) would succeed for a CONSUMED target
        // too -- its handle is deliberately retained (never disposed) to
        // support fast undo, exactly like every other pick-candidate call
        // site's raw-vs-live split (liveBodyFeatureIds' header comment). The
        // dialog (liveBodyOptions above) already filters consumed bodies out
        // of the picker as UX; this is the EXECUTOR's own refusal so a
        // persisted/forced payload naming a since-consumed target is refused
        // BY NAME here too, never silently resolved to the stale handle.
        // WO UI-51A-R2: lookupTarget is now the shared lookupLiveBody gate
        // (defined once above isWorkbenchBodyOpType's check) -- every other
        // single-body-consuming branch (boolean, fillet, chamfer, shell,
        // draft, hole, defeature) refuses a superseded id the same way.
        const build = buildExtrudeRequest({
          featureId: node.id,
          payload: p,
          profiles: profileSelection.profiles,
          openChain: profileSelection.openChain,
          distance: p.distance,
          lookupTarget: lookupLiveBody,
          // End-condition references may follow material into one live
          // descendant. buildExtrudeRequest keeps this resolver isolated from
          // boolean targets, which must remain live under their persisted ids.
          resolveBodyTarget: (id) => resolveBodyTargetLineage(
            world.dag,
            bodyFeatureIds(world.dag),
            liveBodyFeatureIds(world.dag, (candidateId) => lookupLiveBody(candidateId) !== undefined),
            id,
          ),
          modelItemId,
          candidateTargets: liveBodyFeatureIds(world.dag, (id) => lookupLiveBody(id) !== undefined)
            .filter((id) => id !== node.id)
            .map((id) => ({
              identity: { modelItemId, bodyFeatureId: id },
              body: lookupLiveBody(id)!,
            })),
          lookupPlaneTarget: world.lookupExtrudePlaneTarget ??
            ((id) => extrudePlaneDef(world.dag, id, world.scheduler.statusOf(id))),
        })
        if (!build.ok) {
          const refusal: Diag = { code: 'KERNEL_OP_FAILED', severity: 'error', params: { op: 'extrude', reason: build.reason } }
          return { ok: false, diagnostics: [refusal] }
        }
        const rawExtrude = await client.makeExtrude(build.req)
        // Consumed-body lineage (add/remove/intersect): hide the target on
        // success exactly as the boolean branch hides its target/tool -- the
        // extrude result supersedes it (liveBodyFeatureIds walks the consumes
        // edge the dialog wrote and drops the superseded target). newBody sets
        // no hideTargetId, so this is a no-op there.
        if (build.hideTargetId !== undefined && rawExtrude.ok && rawExtrude.body !== undefined) {
          world.setFeatureVisible(build.hideTargetId, false)
        }
        return finalizeBody(node, rawExtrude)
      }

      if (opType === 'revolve') {
        const p = payload as unknown as RevolveFeaturePayload
        const sketchNode = world.dag.getNode(p.sketchId)
        const profileSelection = resolveProfileSelector(
          sketchNode?.payload.regions as ProfileRegion[] | undefined,
          p.profileSelector,
        )
        if (!profileSelection.ok) {
          return {
            ok: false,
            diagnostics: [{
              code: 'KERNEL_OP_FAILED',
              severity: 'error',
              params: {
                op: 'revolve',
                reason: workbenchText('SolidsWorkbenchPage.profileSelectorFor', { code: String(profileSelection.code), sketchId: String(p.sketchId), message: String(profileSelection.message) }),
              },
            }],
          }
        }
        // Revolve remains a single-region feature. A whole-sketch selector
        // deliberately keeps the prior first-region behavior here.
        const profile = profileSelection.profiles[0]
        // WO-2222 / B-08: about a world axis, a line of the sketch or an axis datum, else world Z
        const resolved = revolveAxisLine(world.dag, p)
        if (!resolved.ok) {
          const reason = p.axisRef === undefined && p.axisDatumId !== undefined
            ? workbenchText('SolidsWorkbenchPage.axisHasNoResolvedLine', { axisDatumId: String(p.axisDatumId) })
            : resolved.reason
          return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { op: 'revolve', reason } }] }
        }
        const axis = resolved.axis
        await world.disposePriorReplayHandle(node.id)
        const req: RevolveRequest = { featureId: node.id, profile, axis, angleDeg: p.angleDeg, op: 'newBody' }
        return finalizeBody(node, await client.makeRevolve(req))
      }

      if (opType === 'boolean') {
        const p = payload as unknown as BooleanFeaturePayload
        // WO UI-51A-R2 (audit MAJOR, standalone Boolean bypass): target/tool
        // resolve through the SAME lookupLiveBody gate extrude's target does
        // -- a forced payload naming a since-consumed body refuses BY NAME
        // here, never silently resolving its retained-for-undo handle.
        // disposePriorReplayHandle FIRST, same as extrude: liveBodyFeatureIds
        // only supersedes an ancestor once ITS consumer already HAS a body
        // handle, so on a REPLAY (not just this node's first-ever run) this
        // node's own leftover handle from its PRIOR successful pass would
        // otherwise still be present here, making it self-supersede its own
        // target/tool via its own (still-there) `consumes` edge.
        await world.disposePriorReplayHandle(node.id)
        const target = lookupLiveBody(p.targetFeatureId)
        const tool = lookupLiveBody(p.toolFeatureId)
        if (target === undefined || tool === undefined) {
          const missing = target === undefined ? workbenchText('SolidsWorkbenchPage.target', { targetFeatureId: String(p.targetFeatureId) }) : workbenchText('SolidsWorkbenchPage.tool', { toolFeatureId: String(p.toolFeatureId) })
          return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: workbenchText('SolidsWorkbenchPage.booleanHasNoLiveBodyMissingOrAlreadyConsumed', { boolOp: String(p.boolOp), missing: String(missing) }) } }] }
        }
        const req: BooleanRequest = { featureId: node.id, op: p.boolOp, target, tools: [tool] }
        const booleanResult = await client.applyBoolean(req)
        if (booleanResult.ok && booleanResult.body !== undefined) {
          world.setFeatureVisible(p.targetFeatureId, false)
          world.setFeatureVisible(p.toolFeatureId, false)
        }
        return finalizeBody(node, booleanResult)
      }

      // WO UI-13A (INT-5 gate-premise catch): the four GEO-4 dress-up ops.
      // Each consumes ONE upstream body (like boolean's target/tool) and
      // supersedes it in the tree -- the result replaces the owner, so the
      // owner is hidden the same way boolean hides its target/tool.
      if (opType === 'fillet') {
        const p = payload as unknown as FilletFeaturePayload
        // dispose THIS node's own prior handle before the live lookup -- see
        // the boolean branch's comment above for why the order matters.
        await world.disposePriorReplayHandle(node.id)
        const body = lookupLiveBody(p.ownerId)
        if (body === undefined) {
          return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: workbenchText('SolidsWorkbenchPage.filletOwnerHasNoLiveBodyMissingOrAlready', { ownerId: String(p.ownerId) }) } }] }
        }
        // Edge ids are persisted in the Fillet payload for document/edit
        // identity. The current ElementMap contract publishes face lineage
        // only, so Fillet nodes deliberately carry no DAG refs until edge
        // lineage exists; otherwise every successful Fillet is falsely marked
        // degraded. Give the current body's persisted edge ids to the kernel;
        // it remains the authoritative validator and returns the useful named
        // diagnostic for a genuinely stale edge.
        const result = isImportedFilletPayload(p)
          ? await client.applyFillet(importedFilletRequest(node.id, body, p))
          : await client.applyFillet({ featureId: node.id, body, edges: p.edges, radius: p.radius, ...filletShapeOf(p), propagateTangent: true } satisfies FilletRequest)
        if (result.ok && result.body !== undefined) world.setFeatureVisible(p.ownerId, false)
        return finalizeBody(node, result)
      }

      // WO UI-6X: one recognized accept mask becomes one body-producing DAG
      // feature. defeatureBatch mints a new handle and does not consume its
      // input, so a fully successful result disposes the now-superseded input
      // after the new body has been finalized. A partial report is treated as
      // a named refusal: its partial output is disposed and the owner remains
      // live, avoiding a tree label that claims more removals than occurred.
      if (opType === 'defeature') {
        const p = payload as unknown as DefeatureFeaturePayload
        // dispose THIS node's own prior handle before the live lookup -- see
        // the boolean branch's comment above for why the order matters.
        await world.disposePriorReplayHandle(node.id)
        const body = lookupLiveBody(p.ownerId)
        if (body === undefined) {
          return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: workbenchText('SolidsWorkbenchPage.defeatureOwnerHasNoLiveBodyMissingOrAlready', { ownerId: String(p.ownerId) }) } }] }
        }
        const result = await client.defeatureBatch({ featureId: node.id, body, featureKeys: p.featureKeys })
        const rejected = result.report?.items.filter((item) => !item.healed) ?? []
        const notFound = result.report?.notFound ?? []
        if (result.ok && result.body !== undefined && (rejected.length > 0 || notFound.length > 0)) {
          const reasons = [
            ...rejected.map((item) => `${item.featureClass} '${item.featureKey}': ${item.reason ?? workbenchText('SolidsWorkbenchPage.engineGaveNoRefusalReason')}`),
            ...notFound.map((key) => workbenchText('SolidsWorkbenchPage.featureWasNotFoundDuringReplay', { key: String(key) })),
          ]
          world.ownHandle(result.body)
          await world.disposeHandle(result.body)
          return {
            ok: false,
            diagnostics: [
              ...result.diagnostics,
              { code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: workbenchText('SolidsWorkbenchPage.defeatureRefused', { value1: String(reasons.join('; ')) }) } },
            ],
          }
        }
        const finalized = await finalizeBody(node, result)
        if (finalized.ok && finalized.body !== undefined) {
          world.setFeatureVisible(p.ownerId, false)
          if (world.bodyHandles.get(p.ownerId) === body) world.bodyHandles.delete(p.ownerId)
          await world.disposeHandle(body)
        }
        return finalized
      }

      if (opType === 'chamfer') {
        const p = payload as unknown as ChamferFeaturePayload
        // dispose THIS node's own prior handle before the live lookup -- see
        // the boolean branch's comment above for why the order matters.
        await world.disposePriorReplayHandle(node.id)
        const body = lookupLiveBody(p.ownerId)
        if (body === undefined) {
          return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: workbenchText('SolidsWorkbenchPage.chamferOwnerHasNoLiveBodyMissingOrAlready', { ownerId: String(p.ownerId) }) } }] }
        }
        const req: ChamferRequest = isImportedChamferPayload(p)
          ? importedChamferRequest(node.id, body, p)
          : { featureId: node.id, body, edges: p.edges, distance: p.distance, ...chamferShapeOf(p), propagateTangent: true }
        const result = await client.applyChamfer(req)
        if (result.ok && result.body !== undefined) world.setFeatureVisible(p.ownerId, false)
        return finalizeBody(node, result)
      }

      if (opType === 'shell') {
        const p = payload as unknown as ShellFeaturePayload
        // dispose THIS node's own prior handle before the live lookup -- see
        // the boolean branch's comment above for why the order matters.
        await world.disposePriorReplayHandle(node.id)
        const body = lookupLiveBody(p.ownerId)
        if (body === undefined) {
          return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: workbenchText('SolidsWorkbenchPage.shellOwnerHasNoLiveBodyMissingOrAlready', { ownerId: String(p.ownerId) }) } }] }
        }
        const req: ShellRequest = { featureId: node.id, body, removeFaces: p.removeFaces, thickness: p.thickness }
        const result = await client.applyShell(req)
        if (result.ok && result.body !== undefined) world.setFeatureVisible(p.ownerId, false)
        return finalizeBody(node, result)
      }

      if (opType === 'draft') {
        const p = payload as unknown as DraftFeaturePayload
        // dispose THIS node's own prior handle before the live lookup -- see
        // the boolean branch's comment above for why the order matters.
        await world.disposePriorReplayHandle(node.id)
        const body = lookupLiveBody(p.ownerId)
        if (body === undefined) {
          return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: workbenchText('SolidsWorkbenchPage.draftOwnerHasNoLiveBodyMissingOrAlready', { ownerId: String(p.ownerId) }) } }] }
        }
        // New Draft nodes persist face refs; legacy nodes carry only raw
        // payload ids. Resolve the former through ElementMap and retain the
        // latter as the compatibility fallback.
        const resolveDraftFace = (rawId: string): { ok: true; id: string } | { ok: false; reason: string } => {
          const stableRef = node.refs.find((ref) => ref.kind === 'single-face' && ref.id === rawId)
          if (stableRef === undefined) return { ok: true, id: rawId }
          const resolution = world.map.resolve(stableRef.id, stableRef.kind)
          if (resolution.status === 'lost' || resolution.boundTo.length === 0) {
            return { ok: false, reason: workbenchText('SolidsWorkbenchPage.draftFaceWasLostAfterAnUpstreamChange', { rawId: String(rawId) }) }
          }
          return { ok: true, id: resolution.boundTo[0] }
        }
        const resolvedFaces: string[] = []
        for (const faceId of p.faces) {
          const resolved = resolveDraftFace(faceId)
          if (!resolved.ok) {
            return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: resolved.reason } }] }
          }
          resolvedFaces.push(resolved.id)
        }
        const resolvedNeutralFace = p.faceFrameSourceId === undefined
          ? undefined
          : resolveDraftFace(p.faceFrameSourceId)
        if (resolvedNeutralFace !== undefined && !resolvedNeutralFace.ok) {
          return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: resolvedNeutralFace.reason } }] }
        }
        let pullDir: Vec3
        let neutralPlane: { origin: Vec3; normal: Vec3 }
        if (p.pullMode === 'face-normal') {
          if (resolvedNeutralFace !== undefined && resolvedFaces.includes(resolvedNeutralFace.id)) {
            return {
              ok: false,
              diagnostics: [{
                code: 'KERNEL_OP_FAILED',
                severity: 'error',
                params: { reason: workbenchText('SolidsWorkbenchPage.draftNeutralFaceCannotAlsoBeADraftedFace', { faceFrameSourceId: String(p.faceFrameSourceId) }) },
              }],
            }
          }
          const resolved = draftFaceNormalPlane(p.faceFrame, p.pullFlip, p.offset)
          if (!resolved.ok) {
            return {
              ok: false,
              diagnostics: [{
                code: 'KERNEL_OP_FAILED',
                severity: 'error',
                params: { reason: workbenchText('SolidsWorkbenchPage.draftSelectedFacePlaneRefused', { reason: String(resolved.reason) }) },
              }],
            }
          }
          pullDir = resolved.pullDir
          neutralPlane = resolved.neutralPlane
        } else {
          // Legacy payloads have no pullMode and stay on the unchanged world-axis path.
          pullDir = draftPullDir(p.pullAxis, p.pullFlip)
          neutralPlane = draftNeutralPlane(pullDir, p.offset)
        }
        const req: DraftRequest = { featureId: node.id, body, faces: resolvedFaces, neutralPlane, pullDir, angleDeg: p.angleDeg }
        // 11-03: a wall an earlier Chamfer bevelled drafts as chamfer(draft(its input)) when the
        // direct draft cannot be built (the one shared function the background rebuild calls too)
        const drafted = await draftUnderChamfer({
          client, dag: world.dag, req, ownerId: p.ownerId,
          bodyOf: (id) => world.bodyHandles.get(id),
          chamferRequest: (chamferId, chamfer, on) => {
            const c = chamfer as unknown as ChamferFeaturePayload
            return isImportedChamferPayload(c)
              ? importedChamferRequest(chamferId, on, c)
              : { featureId: chamferId, body: on, edges: c.edges, distance: c.distance, ...chamferShapeOf(c), propagateTangent: true }
          },
        })
        if (drafted.kind === 'refused') {
          const r = drafted.refusal
          const reason = r.kind === 'edge-not-found'
            ? workbenchText('SolidsWorkbenchPage.draftChamferEdgeNotFound', { angle: String(r.angleDeg), chamfer: r.chamferName, edge: r.edge })
            : workbenchText('SolidsWorkbenchPage.draftChamferNotRebuilt', { angle: String(r.angleDeg), chamfer: r.chamferName, reason: r.reason })
          return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason } }] }
        }
        const result = drafted.result
        if (result.ok && result.body !== undefined) world.setFeatureVisible(p.ownerId, false)
        return finalizeBody(node, result)
      }

      // WO UI-13A: the two GEO-5 newBody ops -- same "op: 'newBody'" shape
      // extrude/revolve already use, no owner to hide.
      if (opType === 'sweep') {
        const p = payload as unknown as SweepFeaturePayload
        const sketchNode = world.dag.getNode(p.sketchId)
        const profileSelection = resolveProfileSelector(
          sketchNode?.payload.regions as ProfileRegion[] | undefined,
          p.profileSelector,
        )
        if (!profileSelection.ok) {
          return {
            ok: false,
            diagnostics: [{
              code: 'KERNEL_OP_FAILED',
              severity: 'error',
              params: {
                op: 'sweep',
                reason: workbenchText('SolidsWorkbenchPage.profileSelectorFor', { code: String(profileSelection.code), sketchId: String(p.sketchId), message: String(profileSelection.message) }),
              },
            }],
          }
        }
        // Sweep remains a single-region feature. A whole-sketch selector
        // deliberately keeps the prior first-region behavior here.
        const profile = profileSelection.profiles[0]
        await world.disposePriorReplayHandle(node.id)
        if (p.path === undefined) {
          const path = buildAxisPathChain(p.axis, p.length)
          const req: SweepRequest = { featureId: node.id, profile, path, orientation: p.orientation, op: 'newBody' }
          const result = await client.makeSweep(req)
          return finalizeBody(node, result)
        }
        // WO-3230: a sketch-chain path. The ONE resolver (WO-3228) reads the path sketch's CURRENT
        // curves and plane; a path it cannot resolve is named and builds nothing -- never the dormant
        // axis/length, never a straight substitute. Which was created first does not matter: the path
        // sketch is one of this sweep's inputs, so regeneration builds it first (dependency order). It
        // only has to exist at this build -- not deleted, not rolled back past.
        const pathSelector = p.path as SketchChainPathSelector
        const pathProducer = typeof pathSelector?.sketchId === 'string' ? pathSelector.sketchId : ''
        if (world.dag.getNode(pathProducer) === undefined || world.dag.isRolledBack(pathProducer)) {
          return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { op: 'sweep', reason: sweepPathText('pathSketchMissing', { sketchId: pathProducer }) } }] }
        }
        const pathResolution = resolveSweepPathChain(pathSelector, (id) => world.dag.getNode(id))
        if (!pathResolution.ok) {
          return {
            ok: false,
            diagnostics: [{
              code: 'KERNEL_OP_FAILED',
              severity: 'error',
              params: { op: 'sweep', reason: sweepPathText('pathUnresolved', { code: pathResolution.diagnostic.code, message: pathResolution.diagnostic.message }) },
            }],
          }
        }
        const req: SweepRequest = { featureId: node.id, profile, path: pathResolution.path, orientation: p.orientation, op: 'newBody', transition: 'rightCorner' }
        const result = await client.makeSweep(req)
        return finalizeBody(node, result)
      }

      if (opType === 'loft') {
        const p = payload as unknown as LoftFeaturePayload
        const sections: ProfileRegion[] = []
        for (let i = 0; i < p.sectionIds.length; i++) {
          const sketchNode = world.dag.getNode(p.sectionIds[i])
          // A sparse sectionProfileSelectors array (one section's slot never
          // set while a sibling slot is) survives JSON.stringify with the
          // unset slot turned into `null`, not dropped -- unlike a plain
          // missing/undefined property. resolveProfileSelector only treats
          // `undefined` as "no selector"; normalize `null` the same way here
          // so a reopened partly-picked loft falls back to the whole sketch
          // for that section instead of crashing on `null.kind`.
          const sectionSelector = p.sectionProfileSelectors?.[i]
          const profileSelection = resolveProfileSelector(
            sketchNode?.payload.regions as ProfileRegion[] | undefined,
            sectionSelector === null ? undefined : sectionSelector,
          )
          if (!profileSelection.ok) {
            return {
              ok: false,
              diagnostics: [{
                code: 'KERNEL_OP_FAILED',
                severity: 'error',
                params: {
                  op: 'loft',
                  reason: workbenchText('SolidsWorkbenchPage.profileSelectorFor2', { code: String(profileSelection.code), value2: String(p.sectionIds[i]), message: String(profileSelection.message) }),
                },
              }],
            }
          }
          // Each loft section remains a single-region feature. A whole-sketch
          // selector deliberately keeps the prior first-region behavior here.
          const profile = profileSelection.profiles[0]
          // WO UI-13A (LoftDialog.tsx header): the sketch tool has no
          // affordance for a second profile plane at a different height --
          // shift every section AFTER the first along world Z by `spacing`
          // so the sections are genuinely apart, as makeLoft requires.
          const shifted: ProfileRegion =
            i === 0 ? profile : { ...profile, plane: { ...profile.plane, origin: { ...profile.plane.origin, z: profile.plane.origin.z + i * p.spacing } } }
          sections.push(shifted)
        }
        await world.disposePriorReplayHandle(node.id)
        const req: LoftRequest = { featureId: node.id, sections, ruled: p.ruled, op: 'newBody' }
        const result = await client.makeLoft(req)
        return finalizeBody(node, result)
      }

      // WO UI-13A: hole -- mutates the owner body in place (same "supersedes
      // the owner" shape as the dress-up ops above); linear/circular
      // placement is a pure UI computation over HoleRequest.points, done in
      // HoleDialog.tsx before this ever runs (see that file's header).
      if (opType === 'hole') {
        const p = payload as unknown as HoleFeaturePayload
        // dispose THIS node's own prior handle before the live lookup -- see
        // the boolean branch's comment above for why the order matters.
        await world.disposePriorReplayHandle(node.id)
        const body = lookupLiveBody(p.ownerId)
        if (body === undefined) {
          return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: workbenchText('SolidsWorkbenchPage.holeOwnerHasNoLiveBodyMissingOrAlready', { ownerId: String(p.ownerId) }) } }] }
        }
        const req: HoleRequest = { featureId: node.id, body, face: p.faceId, points: p.points, style: p.style, depth: p.depth }
        const result = await client.makeHole(req)
        if (result.ok && result.body !== undefined) world.setFeatureVisible(p.ownerId, false)
        // P2-15 (owner 11-22, #1860): an earlier step took away the face this Hole was placed on (or
        // moved it off the placement). That is a broken reference the operator repairs by picking a
        // face again, not a kernel failure: say so with the one reference diagnostic the tree marks
        // for repair; the kernel's own sentence stays in the console detail.
        const replayResult = holeReplayResult(result, p.faceId)
        if (replayResult !== result) return replayResult
        return finalizeBody(node, result)
      }

      // WO UI-80: push/pull -- a direct planar face offset promoted to its own
      // first-class node. Consumes ONE upstream body (p.ownerId, on the
      // consumes edge) and supersedes it, exactly like the dress-up ops above,
      // via the EXISTING client.editFeature 'faceOffset' kernel op (zero new
      // kernel work). The one thing this does BETTER than the raw-string
      // faceEdits path it replaces (WO UI-80 AM1): the target face is stored as
      // a `single-face` FeatureRef in node.refs and resolved through the
      // ElementMap's exact/lineage/geometric/lost chain HERE -- the same
      // in-executor `map.resolve()` pattern makeDatumPlaneExecutor uses
      // (datumPlane.ts) -- so the edit tracks its face across upstream change
      // instead of pointing at a stale kernel id. A lost ref FAILS LOUD by name
      // (ADR-0003) rather than silently offsetting the wrong (or no) face.
      if (opType === 'pushPull') {
        const p = payload as unknown as PushPullFeaturePayload
        // dispose THIS node's own prior handle before the live lookup -- see
        // the boolean branch's comment above for why the order matters.
        await world.disposePriorReplayHandle(node.id)
        const body = lookupLiveBody(p.ownerId)
        if (body === undefined) {
          return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: workbenchText('SolidsWorkbenchPage.pushPullOwnerHasNoLiveBodyMissingOr', { ownerId: String(p.ownerId) }) } }] }
        }
        const ref = node.refs.find((r) => r.kind === 'single-face')
        if (ref === undefined) {
          return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: workbenchText('SolidsWorkbenchPage.pushPullHasNoSingleFaceTargetRef', { id: String(node.id) }) } }] }
        }
        // AM1: resolve the stored face id to its current survivor. `lost` (the
        // face was deleted/merged-away by an upstream change with no lineage or
        // geometric survivor) is an honest named refusal, NOT a silent no-op --
        // ADR-0003 fail-loud-by-name. A finite guard is unnecessary here (ids
        // are strings), but boundTo[] emptiness is the NaN-equivalent gap and
        // is refused explicitly.
        const res = world.map.resolve(ref.id, ref.kind)
        if (res.status === 'lost' || res.boundTo.length === 0) {
          return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: workbenchText('SolidsWorkbenchPage.pushPullTargetFaceWasLostAfterAnUpstream', { id: String(ref.id) }), id: node.id } }] }
        }
        if (!Number.isFinite(p.delta)) {
          return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: workbenchText('SolidsWorkbenchPage.pushPullHasANonFiniteDelta', { id: String(node.id) }) } }] }
        }
        const liveFaceId = res.boundTo[0]
        const result = await client.editFeature({ featureId: node.id, body, featureKey: liveFaceId, delta: p.delta, kind: 'faceOffset' })
        if (result.ok && result.body !== undefined) world.setFeatureVisible(p.ownerId, false)
        // A geometric fallback resolution is surfaced as a warning alongside the
        // op's own diagnostics so the tree can flag the healed reference.
        const finalized = await finalizeBody(node, result)
        return res.status === 'fallback'
          ? { ...finalized, diagnostics: [...finalized.diagnostics, { code: 'REFERENCE_FALLBACK', severity: 'warning', params: { id: ref.id, boundTo: liveFaceId } }] }
          : finalized
      }

      if (opType === 'resizeHole') {
        const p = payload as unknown as ResizeHoleFeaturePayload
        await world.disposePriorReplayHandle(node.id)
        const body = lookupLiveBody(p.ownerId)
        if (body === undefined) {
          return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: workbenchText('SolidsWorkbenchPage.resizeHoleOwnerHasNoLiveBodyMissingOr', { ownerId: String(p.ownerId) }) } }] }
        }
        // WO-2091: a depth node keeps its diameter (delta 0); its depth is the edit.
        const depthEdit = holeDepthFields(p)
        if (
          typeof p.featureKey !== 'string' || p.featureKey.length === 0 ||
          (p.holeEdit === 'move' ? !Array.isArray(p.translation) || p.translation.length !== 3 || p.translation.some(v => typeof v !== 'number' || !Number.isFinite(v)) : depthEdit === undefined ? !Number.isFinite(p.delta) || Math.abs(p.delta) <= 1e-9 : !Number.isFinite(depthEdit.currentDepth))
        ) {
          return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: workbenchText('SolidsWorkbenchPage.resizeHoleHasAnInvalidFeatureKeyOrDiameter', { id: String(node.id) }) } }] }
        }
        const result = await client.editFeature(resizeHoleKernelRequest(node.id, body, p))
        if (result.ok && result.body !== undefined) world.setFeatureVisible(p.ownerId, false)
        return finalizeBody(node, result)
      }

      if (opType === 'form') {
        // Form: the payload IS the cage; it replays into the exact solid of its
        // limit surface (the faceted one when that cannot be built).
        await world.disposePriorReplayHandle(node.id)
        if (!isFormFeaturePayload(payload)) {
          return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: workbenchText('SolidsWorkbenchPage.formHasNoCageInItsPayload', { id: String(node.id) }) } }] }
        }
        const built = await buildFormBody(client, payload, node.id)
        if (built.ok && built.body !== undefined) world.ownHandle(built.body)
        return finalizeBody(node, built)
      }

      if (opType === 'relief') {
        // WO-2171 image relief: the payload holds the picture and every
        // control; the heights are made again exactly as the palette made
        // them, and the geometry worker lays the exact relief face into the
        // owner's face (editFeature kind 'relief').
        await world.disposePriorReplayHandle(node.id)
        if (!isReliefFeaturePayload(payload)) {
          return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: workbenchText('SolidsWorkbenchPage.reliefHasNoPictureOrSettingsInItsPayload', { id: String(node.id) }) } }] }
        }
        const body = lookupLiveBody(payload.ownerId)
        if (body === undefined) {
          return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: workbenchText('SolidsWorkbenchPage.reliefOwnerHasNoLiveBodyMissingOrAlready', { ownerId: String(payload.ownerId) }) } }] }
        }
        const ref = node.refs.find((r) => r.kind === 'single-face')
        const res = ref === undefined ? undefined : world.map.resolve(ref.id, ref.kind)
        if (res === undefined || res.status === 'lost' || res.boundTo.length === 0) {
          return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: workbenchText('SolidsWorkbenchPage.reliefItsFaceWasLostAfterAnUpstreamChange', { id: String(node.id) }), id: node.id } }] }
        }
        let fields: ReliefKernelFields
        try {
          fields = reliefKernelFields(await pictureOf(payload.image), payload)
        } catch (e) {
          return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: workbenchText('SolidsWorkbenchPage.reliefItsPictureCouldNotBeRead', { id: String(node.id), value2: String((e instanceof Error ? e.message : String(e)).slice(0, 120)) }) } }] }
        }
        const result = await client.editFeature(reliefKernelRequest(node.id, body, res.boundTo[0], fields))
        if (result.ok && result.body !== undefined) world.setFeatureVisible(payload.ownerId, false)
        return finalizeBody(node, result)
      }

      // WO-3244 Mirror and WO-3247 Feature pattern: ./replayBodyCopies
      if (opType === 'bodyTransform') return finalizeBody(node, await replayMirrorNode(node, world, client, lookupLiveBody))
      if (opType === 'featurePattern') return finalizeBody(node, await replayFeaturePatternNode(node, world, client, lookupLiveBody))
      const unhandledOpType: never = opType
      return { ok: false, diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { reason: workbenchText('SolidsWorkbenchPage.unhandledOpType', { value1: String(String(unhandledOpType)) }) } }] }
      }
      // B-04: every size a formula drives is worked out here, once, by the one resolver the
      // background replay runs too (doc/params/driven.ts). A feature without formulas is untouched.
      return async (stored: DagNodeSnapshot): Promise<OpResult> => {
        if (stored.kind !== 'feature') return run(stored)
        const driven = resolveDrivenPayload(world.dag, stored)
        const result = await run(driven.node)
        return driven.diagnostics.length === 0 ? result : { ...result, diagnostics: [...result.diagnostics, ...driven.diagnostics] }
      }
    },
    [makeReplayFinalizer, modelItemId],
  )
  return {
    makeReplayExecutor,
  }
}
