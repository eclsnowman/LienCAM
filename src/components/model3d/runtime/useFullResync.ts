// WO-3300 (UI M2 W2-7a): full resync, CAM model refs and projected sketch relinks.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import type { RegenPassResult } from '../../../doc'
import { hasProjectionLinks, hasPierceConstraints, relinkProjectedEntities, unresolvedReferenceSentence, relinkPierceConstraints, pierceUnresolvedSentence } from '../../../lib/sketch/projectLink'
import type { Sketch as CamSketch } from '../../../lib/sketch/sketcher'
import { useCamStore, sameModelBodyShape } from '../../../store'
import type { Operation } from '../../../types'
import { modelBodyDisplayFromCached } from '../../../viewport3d/modelBodyDisplay'
import { liveBodyFeatureIds, featureLabel, bodyFeatureIds } from '../bodyLineage'
import { resolveProjectionLinkSource, projectionLinkBody, resolvePierceCrossing } from '../workbench/projectGeometry'
import { sketchSessionStore } from '../workbench/sketchSessionStore'
import { withOneRender } from '../workbench/withOneRender'
import { solveRelinkedSketch } from '../workbench/workbenchSketchDocumentPort'
import { referenceStableIds, type BodyResolution, findModelBodyGeometryRow } from './camModelLink'
import type { WorkbenchScope11, WorkbenchLate } from './scope'
import { isFinitePlaneFrame } from './workbenchBasics'
import { isIndependentBodyCopy } from '../../../doc/features/bodyDependencies'
import { sketchIds, MAX_PROJECTION_RELINK_ROUNDS } from './workbenchDiagnostics'
import { useCallback } from 'react'

export function useFullResync(scope: Pick<WorkbenchScope11, 'bodyHandlesRef' | 'bootOwnershipEpochRef' | 'cacheRef' | 'clientRef' | 'dag' | 'disposeFeatureBody' | 'drawSketchOutline' | 'evictStaleBodyMesh' | 'modelItemId' | 'paramTable' | 'planeFrameOf' | 'refreshBodiesList' | 'removeSketchOutline' | 'reresolveSeqRef' | 'runtimeRef' | 'scheduler' | 'setDagVersion' | 'setFeatureVisible' | 'sketchLinesRef' | 'syncCamModelBodies' | 'visibilityResetSeqRef' | 'workbenchText'>, late: WorkbenchLate) {
  const {
    bodyHandlesRef, bootOwnershipEpochRef, cacheRef, clientRef, dag, disposeFeatureBody, drawSketchOutline,
    evictStaleBodyMesh, modelItemId, paramTable, planeFrameOf, refreshBodiesList, removeSketchOutline,
    reresolveSeqRef, runtimeRef, scheduler, setDagVersion, setFeatureVisible, sketchLinesRef,
    syncCamModelBodies, visibilityResetSeqRef, workbenchText
  } = scope
  const reresolveCamModelRefs = useCallback(async (
    executedIds: string[],
    ownsDocument: () => boolean = () => true,
  ): Promise<void> => {
    if (!ownsDocument()) return
    const client = clientRef.current
    if (client === null) return
    // Gather the distinct bodies + union of stableIds every CAM op references,
    // AND capture the pre-await fingerprint of each referencing op (WO CAM-1-R1
    // finding 2): opId -> the exact op reference right now, before resolve()'s
    // async gap. The store's apply re-flags an op ONLY if it is still === this
    // captured reference, so a user recompute/re-select during the await is not
    // clobbered by this batch's now-stale outcomes.
    const idsByBody = new Map<string, Set<string>>()
    const expectedOps = new Map<string, Operation>()
    for (const setup of useCamStore.getState().project.setups)
      for (const op of setup.operations) {
        const refs = op.modelReferences
        if (refs === undefined || refs.length === 0) continue
        expectedOps.set(op.id, op)
        for (const ref of refs) {
          let ids = idsByBody.get(ref.bodyId)
          if (ids === undefined) { ids = new Set<string>(); idsByBody.set(ref.bodyId, ids) }
          // STABLEIDS-GUARD-RERESOLVE: refuse a malformed reference BY NAME
          // instead of the bare for-of's cryptic "not iterable" red banner (ADR-0003).
          for (const id of referenceStableIds(ref, workbenchText('SolidsWorkbenchPage.op', { id: String(op.id) }))) ids.add(id)
        }
      }
    if (idsByBody.size === 0) return // no CAM op depends on model geometry
    // Capture the seq for THIS regen before any await, so overlapping regens get
    // strictly increasing seqs and the store guard lets the newest win.
    const seq = ++reresolveSeqRef.current
    const executed = new Set(executedIds)
    // WO UI-51A-R3 (audit MAJOR 2, disclose-and-pass): this runs AFTER
    // fullResync's scheduler.run() has fully settled (its own call site below
    // is gated on `!pass.cancelled`), so nothing is 'dirty' here -- the plain
    // post-pass liveBodyFeatureIds gate (no scheduler filtering needed, unlike
    // lookupLiveBody's mid-pass version) is exactly the SAME live/raw split
    // every other pick-candidate site in this file already uses.
    const liveBodyIds = new Set(liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id)))
    const bodies: BodyResolution[] = []
    for (const [bodyId, idSet] of idsByBody) {
      if (!ownsDocument()) return
      const stableIds = [...idSet]
      const handle = bodyHandlesRef.current.get(bodyId)
      // A CONSUMED-but-retained body degrades exactly like a genuinely deleted
      // one: `handle` alone is not enough, because a superseded owner's kernel
      // handle is deliberately KEPT ALIVE for undo (liveBodyFeatureIds' own
      // header comment) -- resolving stableIds against it would silently
      // report the CAM op as still-current against stale, superseded geometry.
      // Full relineage (re-pointing a ModelReference at the body's live
      // descendant instead of degrading) is a CAM-lane design question, out of
      // this pick-safety WO's scope -- degrade-to-lost is the fail-loud
      // interim (ADR-0003: refuse rather than silently resolve wrong), and a
      // board WO for the full relineage question is disclosed in this WO's
      // own report per the audit's adopted fix.
      if (handle === undefined || !liveBodyIds.has(bodyId)) {
        // The referenced body no longer exists in the kernel (deleted), or its
        // handle survives only for undo after being consumed by a later
        // feature -- either way every reference is lost -> the op degrades.
        // Fail-closed, not skipped.
        bodies.push({ bodyId, changed: true, resolutions: stableIds.map((id) => ({ id, status: 'lost' })) })
        continue
      }
      // WO-2866: a body the pass re-executed but rebuilt exactly as its CAM row
      // already holds it (opening the model replays every feature) did not change.
      const cached = executed.has(bodyId) ? cacheRef.current.get(bodyId) : undefined
      const changed = executed.has(bodyId) && !(cached !== undefined && sameModelBodyShape(
        findModelBodyGeometryRow(useCamStore.getState().project.geometry, bodyId, modelItemId)?.modelBody,
        {
          ref: { bodyId, stableIds: [...cached.faceIds, ...cached.edgeIds], version: cached.version },
          display: modelBodyDisplayFromCached(cached),
        },
      ))
      const resolved = await client.resolve(handle, stableIds)
      if (!ownsDocument()) return
      bodies.push({
        bodyId,
        changed,
        resolutions: resolved.map((r) => ({ id: r.id, status: r.status, localIndex: r.localIndex, type: r.type })),
      })
    }
    if (!ownsDocument()) return
    try {
      const changed = useCamStore.getState().reresolveModelReferences(bodies, seq, expectedOps)
      if (changed.length > 0) {
        useCamStore.getState().addConsoleEvent({
          severity: 'info', source: 'workbench',
          message: workbenchText('SolidsWorkbenchPage.modelChangedOperationReFlaggedStaleDegraded', { length: String(changed.length), value2: String(changed.length === 1 ? '' : 's') }),
        })
      }
    } catch (err) {
      if (!ownsDocument()) return
      // Fail-loud: a malformed resolver reply refuses by name; surface it rather
      // than silently leaving ops mis-flagged.
      useCamStore.getState().addConsoleEvent({
        severity: 'error', source: 'workbench',
        message: workbenchText('SolidsWorkbenchPage.modelReferenceReResolutionRefused', { value1: String(err instanceof Error ? err.message : String(err)) }),
      })
    }
  }, [dag, modelItemId])

  // WO-1864: projected sketch geometry that stays tied to the model. After a regen pass settles,
  // every package sketch whose Project/Use pieces carry a live link re-resolves each source
  // against the regenerated bodies (persistent face/edge ids, followed to the live descendant
  // body -- projectGeometry.resolveProjectionLinkSource), rewrites the grounded pieces in place and
  // re-solves, so the pieces AND everything constrained to them move together. A source that
  // cannot be found keeps its pieces where they last stood, marked unresolved, and the console
  // names it once (rule 11: never a refusal, never a reason not to solve or bake). The live
  // session's own node is skipped: its document is the session's until Finish. Returns the sketch
  // ids whose payload changed; fullResync re-runs those (profile + downstream features).
  // WO-1865: the same pass re-resolves every PIERCE (the point where a stored model edge crosses the
  // sketch plane -- same stored identity, same body lineage) and writes the fresh crossing onto the
  // constraint before the one solve, so a pierced point and everything tied to it follow together.
  // An edge with no crossing keeps the point where it last was, marked unresolved, named once.
  const relinkProjectedSketches = useCallback((): string[] => {
    const liveBodyIds = liveBodyFeatureIds(dag, (id) => cacheRef.current.has(id))
      .filter((id) => scheduler.statusOf(id) !== 'failed')
    const liveSession = sketchSessionStore.getState()
    const liveNodeId = liveSession.active ? liveSession.sketchNodeId : null
    const changed: string[] = []
    for (const id of sketchIds(dag)) {
      if (id === liveNodeId || dag.isEffectivelySuppressed(id) || dag.isRolledBack(id)) continue
      const node = dag.getNode(id)
      const sketch = node?.payload.sketch as CamSketch | undefined
      if (node === undefined || typeof sketch !== 'object' || sketch === null) continue
      if (!hasProjectionLinks(sketch.entities) && !hasPierceConstraints(sketch.constraints)) continue
      const frame = planeFrameOf(node.payload.planeNodeId as string | undefined)
      if (!isFinitePlaneFrame(frame)) continue
      const relinked = relinkProjectedEntities(sketch.entities, (link) => resolveProjectionLinkSource({
        link, frame, cache: cacheRef.current, body: projectionLinkBody(dag, liveBodyIds, link.bodyId),
      }))
      if (relinked.newlyUnresolved.length > 0) {
        useCamStore.getState().addConsoleEvent({
          severity: 'warning', source: 'workbench',
          message: unresolvedReferenceSentence(featureLabel(dag, id), relinked.newlyUnresolved),
        })
      }
      const pierced = relinkPierceConstraints(sketch.constraints, (source, near) => resolvePierceCrossing({
        source, frame, cache: cacheRef.current, body: projectionLinkBody(dag, liveBodyIds, source.bodyId), near,
      }))
      if (pierced.newlyUnresolved.length > 0) {
        useCamStore.getState().addConsoleEvent({
          severity: 'warning', source: 'workbench',
          message: pierceUnresolvedSentence(featureLabel(dag, id), pierced.newlyUnresolved),
        })
      }
      if (!relinked.changed && !pierced.changed) continue
      const next = solveRelinkedSketch(
        { ...sketch, entities: relinked.entities, constraints: pierced.constraints }, frame, late.gcsWrapperRef.current)
      dag.setPayload(id, { ...node.payload, sketch: next })
      changed.push(id)
    }
    return changed
  }, [dag, scheduler, planeFrameOf])

  const fullResync = useCallback(
    async (
      roots: string[] = [],
      ownership?: () => boolean,
    ): Promise<RegenPassResult> => {
      const invocationEpoch = bootOwnershipEpochRef.current
      const ownsDocument = ownership ?? (
        () => bootOwnershipEpochRef.current === invocationEpoch
      )
      const abandoned = (executed: string[] = []): RegenPassResult => ({
        executed,
        cancelled: true,
      })
      if (!ownsDocument()) return abandoned()
      // WO UI-6 (BK-39, mission #5) + WO UI-7 (BK-40 rider): a suppressed OR
      // rolled-back feature's body is ABSENT from the viewport, never stale
      // -- dispose it the same way a removed-node body is disposed just
      // below (the executor is never even called for either -- regen/
      // scheduler.ts's isEffectivelySuppressed/isRolledBack skips -- so any
      // PRIOR handle from before suppression/rollback must be torn down
      // here instead).
      for (const featureId of [...bodyHandlesRef.current.keys()]) {
        if (!ownsDocument()) return abandoned()
        if (!dag.has(featureId) || dag.isEffectivelySuppressed(featureId) || dag.isRolledBack(featureId)) {
          await disposeFeatureBody(featureId)
          if (!ownsDocument()) return abandoned()
        }
      }
      for (const sid of [...sketchLinesRef.current.keys()]) {
        if (!dag.has(sid) || dag.isEffectivelySuppressed(sid) || dag.isRolledBack(sid)) removeSketchOutline(sid)
      }
      // WO SKC-15C-R1 (B2): the LIVE session's node is drawn by the package's own `sketchLayer`, not
      // by this page. `beginPackageSketch` calls `removeSketchOutline(nodeId)` on entry for exactly
      // this reason. Now that a workbench undo ALWAYS resyncs (even mid-session), skip the active node
      // here so the page outline never doubles up over the package's editable layer for the duration of
      // the session. A finished sketch has `active: false`, so it is drawn normally.
      const liveSession = sketchSessionStore.getState()
      const liveNodeId = liveSession.active ? liveSession.sketchNodeId : null
      for (const id of sketchIds(dag)) {
        if (dag.isEffectivelySuppressed(id) || dag.isRolledBack(id)) continue
        const node = dag.getNode(id)
        if (node === undefined) continue
        // WO UI-53: hide is display-only, but it must remove an outline that
        // was already painted. The suppression teardown loop above does not
        // inspect hidden by design, so this branch owns both teardown and the
        // draw short-circuit (mirrors the live-session branch below).
        if (node.hidden) { removeSketchOutline(id); continue }
        if (id === liveNodeId) { removeSketchOutline(id); continue }
        // WO SKC-5: a plane-bound sketch's outline is redrawn on EVERY resync (not just "first time
        // drawn" like the static rectangle-sketch outline below) -- its world-space geometry is
        // derived from the datum's resolved frame, which a parent parameter edit changes (AC #2's
        // "sketch plane follows the moved face"), so a stale cached Line would silently show the
        // WRONG plane after such an edit.
        //
        // WO SKC-15C: `payload.sketch` (a package sketch) needs this for the SAME reason AND a
        // second one -- its entities change every time the user draws. Before this line a package
        // sketch was drawn once and never again, so re-entering it, drawing, and finishing left the
        // viewport showing the sketch exactly as it looked on first paint.
        const isPlaneBound =
          (typeof node.payload.document === 'object' && node.payload.document !== null) ||
          (typeof node.payload.sketch === 'object' && node.payload.sketch !== null)
        if (isPlaneBound) removeSketchOutline(id)
        if (isPlaneBound || !sketchLinesRef.current.has(id)) drawSketchOutline(node)
      }
      // Reset every surviving body feature BEFORE the regen pass -- a
      // boolean's own executor branch re-hides its two inputs as the LAST
      // step of the SAME pass (topo order runs target/tool before the boolean
      // that consumes them), so a reset-to-visible only "sticks" for bodies
      // still actually consumed by a boolean feature this pass. Without this
      // reset, undoing a boolean would leave its former target/tool
      // permanently hidden -- their meshes already exist (just
      // .visible=false) so the paint path's "existing mesh" branch never
      // re-derives visibility on its own. This reset is a plain UI-visibility
      // flag, not a regen trigger, so it stays unconditional regardless of
      // R1.3's narrower dirty-marking below.
      //
      // WO UI-56 (Operator finding: "if a solid is unchecked, it needs to stay
      // unchecked unless the user rechecks it"): the reset target is no
      // longer a hardcoded `true` -- it re-derives from the node's own
      // PERSISTED `hidden` flag (WO UI-53 machinery, reused here kind-
      // agnostically). A boolean-consumed target/tool was never user-hidden
      // (node.hidden stays false for it), so `!hidden` still resolves to
      // `true` and the boolean-undo behavior above is unchanged byte-for-byte
      // in that case. A body the user unchecked via the Bodies-panel eye icon
      // DOES have node.hidden===true, so this reset now re-affirms invisible
      // instead of wiping the user's choice -- the bug this WO fixes.
      // WO-2124: one paint for the whole sweep, not two per body.
      const visibilityReset = ++visibilityResetSeqRef.current
      withOneRender(runtimeRef.current, () => {
        for (const id of bodyFeatureIds(dag)) setFeatureVisible(id, dag.getNode(id)?.hidden !== true)
      })
      // Terminal references are dependencies, not consumed solids. Keeping a
      // body target out of `consumes` preserves New-body lineage; expand dirty
      // roots here so a rebuilt/lost target still replays every referencing
      // extrude. Datum-plane targets remain ordinary consumes dependencies.
      const expandedRoots = new Set(roots)
      const rebuildingIds = new Set(roots)
      for (const root of roots) {
        if (dag.has(root)) {
          for (const downstreamId of dag.transitiveConsumersOf(root)) rebuildingIds.add(downstreamId)
        }
      }
      // Repeat to a fixed point: a terminal-reference dependent rebuilt in
      // this pass can itself be the terminal target of another extrude.
      let addedReferenceDependent: boolean
      do {
        addedReferenceDependent = false
        for (const id of dag.nodeIds()) {
          if (expandedRoots.has(id)) continue
          const node = dag.getNode(id)
          if (node?.payload.opType !== 'extrude') continue
          const referencedBodyIds: string[] = []
          const endTarget = node.payload.endTarget
          if (endTarget !== null && typeof endTarget === 'object' && 'bodyFeatureId' in endTarget && typeof endTarget.bodyFeatureId === 'string') {
            referencedBodyIds.push(endTarget.bodyFeatureId)
          }
          const resolved = node.payload.resolvedEndTargets
          if (Array.isArray(resolved)) {
            for (const target of resolved) {
              if (target !== null && typeof target === 'object' && 'bodyFeatureId' in target && typeof target.bodyFeatureId === 'string') {
                referencedBodyIds.push(target.bodyFeatureId)
              }
            }
          }
          if (!referencedBodyIds.some((targetId) => rebuildingIds.has(targetId))) continue
          expandedRoots.add(id)
          rebuildingIds.add(id)
          for (const downstreamId of dag.transitiveConsumersOf(id)) rebuildingIds.add(downstreamId)
          addedReferenceDependent = true
        }
      } while (addedReferenceDependent)
      for (const id of expandedRoots) {
        if (dag.has(id)) scheduler.markDirty(id)
      }
      // WO UI-13B: routed through paramTable's OWN composed executor (a
      // parameter-node-aware wrapper around this page's `executor`, see
      // the ModelSession block's executorRef comment) rather than `executor` directly -- a
      // roots closure can never actually reach a 'parameter' node today
      // (parameters are only ever upstream of features, and markDirty only
      // expands DOWNSTREAM), but routing every scheduler.run() call through
      // the SAME composed executor keeps there being exactly one regen path,
      // matching ruling 2's "there is no second/parallel regeneration path".
      if (!ownsDocument()) return abandoned()
      let pass = await scheduler.run(paramTable.executor)
      if (!ownsDocument()) return abandoned(pass.executed)
      // WO-1864: linked projected sketch geometry follows the bodies this pass regenerated, then a
      // follow-up pass regenerates what those sketches feed (their profile, downstream features).
      // Bounded: a sketch that projects from a body its own features rebuild settles or stops here.
      for (let round = 0; round < MAX_PROJECTION_RELINK_ROUNDS && !pass.cancelled; round++) {
        const relinked = relinkProjectedSketches()
        if (relinked.length === 0) break
        for (const id of relinked) {
          scheduler.markDirty(id)
          if (id === liveNodeId) continue
          removeSketchOutline(id)
          const node = dag.getNode(id)
          if (node !== undefined && !node.hidden) drawSketchOutline(node)
        }
        const followUp = await scheduler.run(paramTable.executor)
        pass = { executed: [...pass.executed, ...followUp.executed], cancelled: followUp.cancelled }
        if (!ownsDocument()) return abandoned(pass.executed)
      }
      // WO UI-14A (C1, UI-14.report.json defects[0]): end this pass with
      // every NON-leaf body hidden UNCONDITIONALLY -- the line-1443 reset
      // above only "sticks" for a body whose superseding feature actually
      // regenerated THIS pass (opType branches only hide their own ownerId
      // on `result.ok`, never on a legitimate kernel refusal like
      // DRAFT_FAILED), so a superseded ancestor left dirty-but-unvisited or
      // whose regen this pass FAILED would otherwise stay reset-to-visible
      // and visually overwrite its live descendant. Independent of, and a
      // superset of, each opType branch's own conditional hide above.
      // V08 (10-09): when a newer fullResync has reset visibility since this one did (it is what
      // cancelled this pass: Finish Form while the first rebuild of the model was still running),
      // this sweep is skipped -- it would read a half-rebuilt model, hide every body not rebuilt
      // yet (the final body among them) AFTER the newer reset, and nothing would show them again.
      // The newer pass sweeps once it has rebuilt everything.
      const live = new Set(liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id)))
      // WO-2124: one paint for the whole sweep, not two per superseded body.
      if (visibilityResetSeqRef.current === visibilityReset) withOneRender(runtimeRef.current, () => {
        for (const id of bodyFeatureIds(dag)) {
          // WO-3245 fix round 3: a refused New body copy that kept its last
          // good body (above) stays a body like any other, not evicted.
          if (scheduler.statusOf(id) === 'failed' && !(bodyHandlesRef.current.has(id) && isIndependentBodyCopy(dag.getNode(id)?.payload ?? {}))) {
            // WO INT-6A-R2 (INT-6A-R1 audit major): a node whose replay genuinely FAILED (as
            // opposed to one merely superseded by a later dress-up/boolean feature, which stays
            // hidden-but-cached below to support fast undo) gets its stale mesh/cache evicted
            // outright here, not just hidden -- see evictStaleBodyMesh's own doc comment for why
            // this must be a SEPARATE branch from the plain hide below.
            evictStaleBodyMesh(id)
          } else if (!live.has(id)) {
            setFeatureVisible(id, false)
          }
        }
      })
      refreshBodiesList()
      // CAM-1: re-resolve CAM ModelReferences against the just-regenerated bodies
      // (skip a cancelled pass -- its rescheduled successor fires a clean one).
      if (!pass.cancelled) {
        await reresolveCamModelRefs(pass.executed, ownsDocument)
        if (!ownsDocument()) return abandoned(pass.executed)
      }
      // INT-17A B4a: surface/refresh each live body as a CAM geometry entry with
      // the SAME pass.executed. Runs unconditionally on a non-cancelled pass
      // (independent of reresolveCamModelRefs, which no-ops in Stage 1). A
      // cancelled pass is skipped - its rescheduled successor fires a clean one.
      if (!pass.cancelled && ownsDocument()) syncCamModelBodies(pass.executed)
      if (!ownsDocument()) return abandoned(pass.executed)
      setDagVersion((v) => v + 1)
      return pass
    },
    [dag, scheduler, paramTable, disposeFeatureBody, evictStaleBodyMesh, removeSketchOutline, drawSketchOutline, refreshBodiesList, setFeatureVisible, reresolveCamModelRefs, syncCamModelBodies, relinkProjectedSketches],
  )

  // WO-1864: the routes that publish a regenerated body WITHOUT a fullResync -- re-editing an
  // existing Push/Pull (transactExistingPushPull), and a dress-up (fillet/chamfer/shell/draft/
  // defeature/resize-hole) whose body has no DAG downstream -- still move model geometry a linked sketch follows (a sketch is not a DAG
  // consumer of the body it projects from). Each calls this once the body is published, beside
  // its CAM reference re-resolution: re-resolve the links now, and only when a sketch actually
  // moved run the ordinary regen pass for those sketches (their profile, their downstream).
  const followLinkedProjections = useCallback(async (): Promise<void> => {
    const moved = relinkProjectedSketches()
    if (moved.length > 0) await fullResync(moved)
  }, [relinkProjectedSketches, fullResync])
  return {
    reresolveCamModelRefs, relinkProjectedSketches, fullResync, followLinkedProjections,
  }
}
