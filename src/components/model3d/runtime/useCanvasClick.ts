// WO-3300 (UI M2 W2-7a): datum picks and the canvas click.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { DagCycleError, type Command, CompositeCommand } from '../../../doc'
import type { Sketch as CamSketch } from '../../../lib/sketch/sketcher'
import { ReattachFacePlaneCommand, type DatumPlanePayload, DatumFrameReplayCommand, type Sketch3dExternalRef, sketch3dIdFromNodeId } from '../../../sketch3d'
import { type RayLike, type SelectionFilterMode, pickAcrossBodies } from '../../../viewport3d'
import { idleDesignPickHit } from './idlePick'
import { liveBodyFeatureIds, bodyFeatureIds, featureLabel } from '../bodyLineage'
import { axisFromEdgePick, axisPointFromVertexPick, axisFromTwoPoints } from '../dialogs/axisDatum'
import { planeTangentAt, lineFromEdgePick, planeFromTwoLines, planeFromThreePoints, planeNormalToEdge, pointAtVertex, pointAtCircleEdge, pointAtCircleFace } from '../dialogs/constructDatum'
import { EditFeaturePayloadCommand } from '../dialogs/EditFeaturePayloadCommand'
import { resolveBasePlanePick } from '../workbench/basePlanePick'
import { resolveReferencePlanePick } from '../workbench/referencePlanePick'
import { imageCardAfterSelect, referenceImageAt } from '../../../referenceImage/selection'
import type { PickedPlaneCreateDialog, PointCreateDialog, PointPlaneFace, PushPullGesture } from './previewTypes'
import type { WorkbenchScope18 } from './scope'
import { camSketchExtentSamples } from './sketchOutlinePaint'
import { isEligibleOffsetPlaneFaceSnapshot, DEFAULT_SKETCH_SIZE_HINT_MM } from './workbenchBasics'
import { currentBodyOwnerForRenderedHit, planeParallelThroughPoint, pointMeetingPlane } from './workbenchDiagnostics'
import { datumPickHit } from './pickPreview'
import { useCallback } from 'react'
import * as THREE from 'three'
import { textFor } from '../../../i18n'
const planeWaysText = textFor('plane-ways.later6')

export function useCanvasClick(scope: Pick<WorkbenchScope18, 'ambientGenesisGlyphsRef' | 'axisFaceLookupFor' | 'beginPackageSketch' | 'bodyHandlesRef' | 'bridgeSessionRef' | 'cacheRef' | 'canvasRef' | 'clientRef' | 'dag' | 'dialog' | 'faceBoundarySeed' | 'fullResync' | 'history' | 'map' | 'meshesRef' | 'notify' | 'paramTable' | 'pickAxisFromFace' | 'pickEngineRef' | 'pickHighlightSelectionRef' | 'pickOffsetPlaneSource' | 'planeFrameOf' | 'pristineGeometryRef' | 'pushPullActiveGestureRef' | 'pushPullGenerationRef' | 'pushPullGestureSeqRef' | 'pushPullMode' | 'referencePlaneGlyphsRef' | 'renderedPickBodies' | 'retargetOffsetPlaneToFace' | 'runtimeRef' | 'scheduler' | 'selectedFacePickRef' | 'setDialogState' | 'setMassBodySelectId' | 'setPickHoverInfo' | 'setPushPullDraftText' | 'setPushPullMode' | 'setPushPullRefusal' | 'setSelectedBodyRowId' | 'setSelectedId' | 'setSketchMode' | 'sketchMode' | 'touchedFutureRef' | 'touchedPastRef' | 'workbenchPickThresholds' | 'workbenchText'>) {
  const {
    ambientGenesisGlyphsRef, axisFaceLookupFor, beginPackageSketch, bodyHandlesRef, bridgeSessionRef, cacheRef,
    canvasRef, clientRef, dag, dialog, faceBoundarySeed, fullResync, history, map, meshesRef, notify,
    paramTable, pickAxisFromFace, pickEngineRef, pickHighlightSelectionRef, pickOffsetPlaneSource,
    planeFrameOf, pristineGeometryRef, pushPullActiveGestureRef, pushPullGenerationRef, pushPullGestureSeqRef,
    pushPullMode, referencePlaneGlyphsRef, renderedPickBodies, retargetOffsetPlaneToFace, runtimeRef,
    scheduler, selectedFacePickRef, setDialogState, setMassBodySelectId, setPickHoverInfo,
    setPushPullDraftText, setPushPullMode, setPushPullRefusal, setSelectedBodyRowId, setSelectedId,
    setSketchMode, sketchMode, touchedFutureRef, touchedPastRef, workbenchPickThresholds, workbenchText
  } = scope
  /** A viewport click while the Axis palette is open (create): face, edge or vertex by its Type. */
  const pickAxisAt = useCallback(async (ray: RayLike, bodyIds: readonly string[]): Promise<void> => {
    if (dialog.kind !== 'axis' || dialog.mode !== 'create') return
    const pickEngine = pickEngineRef.current
    if (pickEngine === null) return
    const pickBy = (filter: SelectionFilterMode) => pickAcrossBodies(cacheRef.current, pickEngine, bodyIds, ray, filter, workbenchPickThresholds(ray, filter), renderedPickBodies())
    // pick preview: the hover shows this same hit (pickPreview.ts)
    const hit = datumPickHit(dialog, pickBy)
    if (hit === null) return
    const currentBodyIds = liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id))
    const ownerId = currentBodyOwnerForRenderedHit(dag, hit.bodyId, currentBodyIds) ?? hit.bodyId
    const body = cacheRef.current.get(hit.bodyId)
    if (body === undefined) return
    const lookup = axisFaceLookupFor(ownerId)
    if (hit.kind === 'face') {
      await pickAxisFromFace(hit.bodyId, ownerId, hit.id)
      return
    }
    if (hit.kind === 'edge') {
      const outcome = await axisFromEdgePick(body, ownerId, hit.id, lookup)
      if (!outcome.ok) {
        notify('warning', outcome.message)
        return
      }
      setDialogState((current) => current.kind === 'axis' && current.mode === 'create' ? { ...current, pick: outcome.pick, firstPoint: undefined } : current)
      return
    }
    if (hit.kind !== 'vertex') return
    const point = await axisPointFromVertexPick(hit.point, ownerId, hit.id.adjacentEdgeIds, lookup)
    const first = dialog.pick === undefined ? dialog.firstPoint : undefined
    if (first === undefined) {
      // the first point (a finished pair starts over)
      setDialogState((current) => current.kind === 'axis' && current.mode === 'create' ? { ...current, pick: undefined, firstPoint: point } : current)
      return
    }
    const outcome = axisFromTwoPoints(first, point)
    if (!outcome.ok) {
      notify('warning', outcome.message)
      return
    }
    setDialogState((current) => current.kind === 'axis' && current.mode === 'create' ? { ...current, pick: outcome.pick, firstPoint: undefined } : current)
  }, [axisFaceLookupFor, dag, dialog, notify, pickAxisFromFace, renderedPickBodies, workbenchPickThresholds])

  // ---- WO-2223: Construct, second wave. The Type chooses the pick filter; picks gather (three
  // vertices, two edges) until they make the plane or point, previewed until Apply.
  const pickPickedPlaneAt = useCallback(async (ray: RayLike, bodyIds: readonly string[]): Promise<void> => {
    if (dialog.kind !== 'picked-plane' || dialog.mode !== 'create') return
    const pickEngine = pickEngineRef.current
    if (pickEngine === null) return
    const pickBy = (filter: SelectionFilterMode) => pickAcrossBodies(cacheRef.current, pickEngine, bodyIds, ray, filter, workbenchPickThresholds(ray, filter), renderedPickBodies())
    const hit = datumPickHit(dialog, pickBy)
    if (hit === null) return
    const currentBodyIds = liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id))
    const ownerId = currentBodyOwnerForRenderedHit(dag, hit.bodyId, currentBodyIds) ?? hit.bodyId
    const body = cacheRef.current.get(hit.bodyId)
    if (body === undefined) return
    const lookup = axisFaceLookupFor(ownerId)
    const update = (patch: Partial<PickedPlaneCreateDialog>): void => {
      setDialogState((current) => current.kind === 'picked-plane' && current.mode === 'create' ? { ...current, ...patch } : current)
    }
    // LATER-6: through a point, parallel to a plane. A vertex is the point; a flat face is the plane
    // (in place of the plane chosen in the palette, World XY to start)
    if (dialog.planeType === 'point-parallel') {
      if (hit.kind === 'vertex') {
        const point = await axisPointFromVertexPick(hit.point, ownerId, hit.id.adjacentEdgeIds, lookup)
        const made = planeParallelThroughPoint(dag, point, dialog.planeId, dialog.planeFace)
        if (!made.ok) notify('warning', made.message)
        return update({ points: [point], pick: made.ok ? made.pick : undefined })
      }
      if (hit.kind !== 'face') return
      const geometry = await lookup(hit.id)
      if (geometry === undefined || geometry.surfaceType !== 'plane' || geometry.normal === undefined) {
        return void notify('warning', planeWaysText('faceNotFlat'))
      }
      const planeFace: PointPlaneFace = { faceId: hit.id, ownerId, frame: { origin: geometry.centroid, normal: geometry.normal } }
      const point = dialog.points?.[0]
      const made = point === undefined ? undefined : planeParallelThroughPoint(dag, point, '', planeFace)
      if (made !== undefined && !made.ok) notify('warning', made.message)
      return update({ planeId: '', planeFace, pick: made?.ok === true ? made.pick : undefined })
    }
    // LATER-6: normal to an edge at a point. An edge sets the line (the plane crosses it where it was
    // clicked); a vertex then sets the point
    if (dialog.planeType === 'edge-normal') {
      const vertex = dialog.points?.[0]
      if (hit.kind === 'edge') {
        const line = await lineFromEdgePick(body, ownerId, hit.id, lookup)
        if (!line.ok) return void notify('warning', workbenchText('SolidsWorkbenchPage.plane2', { message: String(line.message) }))
        // a vertex picked first keeps the point; otherwise the plane crosses the edge where it was clicked
        const made = planeNormalToEdge(line.pick, vertex !== undefined ? { kind: 'vertex', point: vertex } : { kind: 'click', point: { x: hit.point.x, y: hit.point.y, z: hit.point.z } })
        if (!made.ok) return void notify('warning', made.message)
        return update({ lines: [line.pick], pick: made.pick })
      }
      if (hit.kind !== 'vertex') return
      const point = await axisPointFromVertexPick(hit.point, ownerId, hit.id.adjacentEdgeIds, lookup)
      const line = dialog.lines?.[0]
      if (line === undefined) return update({ points: [point], pick: undefined })
      const made = planeNormalToEdge(line, { kind: 'vertex', point })
      if (!made.ok) return void notify('warning', made.message)
      return update({ points: [point], pick: made.pick })
    }
    if (hit.kind === 'face') {
      const outcome = await planeTangentAt(body, ownerId, hit.id, hit.point, lookup)
      if (!outcome.ok) return void notify('warning', outcome.message)
      update({ pick: outcome.pick })
      return
    }
    if (hit.kind === 'edge') {
      const line = await lineFromEdgePick(body, ownerId, hit.id, lookup)
      if (!line.ok) return void notify('warning', workbenchText('SolidsWorkbenchPage.plane2', { message: String(line.message) }))
      // a finished pair starts over
      const first = dialog.pick === undefined ? dialog.lines?.[0] : undefined
      if (first === undefined) return update({ lines: [line.pick], pick: undefined })
      const outcome = planeFromTwoLines(first, line.pick)
      if (!outcome.ok) return void notify('warning', outcome.message)
      update({ lines: [first, line.pick], pick: outcome.pick })
      return
    }
    if (hit.kind !== 'vertex') return
    const point = await axisPointFromVertexPick(hit.point, ownerId, hit.id.adjacentEdgeIds, lookup)
    const points = [...(dialog.pick === undefined ? dialog.points ?? [] : []), point]
    if (points.length < 3) return update({ points, pick: undefined })
    const outcome = planeFromThreePoints(points)
    if (!outcome.ok) return void notify('warning', outcome.message)
    update({ points, pick: outcome.pick })
  }, [axisFaceLookupFor, dag, dialog, notify, renderedPickBodies, workbenchPickThresholds])

  const pickPointDatumAt = useCallback(async (ray: RayLike, bodyIds: readonly string[]): Promise<void> => {
    if (dialog.kind !== 'point-datum' || dialog.mode !== 'create') return
    const pickEngine = pickEngineRef.current
    if (pickEngine === null) return
    const pickBy = (filter: SelectionFilterMode) => pickAcrossBodies(cacheRef.current, pickEngine, bodyIds, ray, filter, workbenchPickThresholds(ray, filter), renderedPickBodies())
    // a vertex by itself; otherwise an edge, and failing that the face under the click (the
    // hover previews this same hit: pickPreview.ts)
    const hit = datumPickHit(dialog, pickBy)
    if (hit === null) return
    const currentBodyIds = liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id))
    const ownerId = currentBodyOwnerForRenderedHit(dag, hit.bodyId, currentBodyIds) ?? hit.bodyId
    const body = cacheRef.current.get(hit.bodyId)
    if (body === undefined) return
    const lookup = axisFaceLookupFor(ownerId)
    const update = (patch: Partial<PointCreateDialog>): void => {
      setDialogState((current) => current.kind === 'point-datum' && current.mode === 'create' ? { ...current, ...patch } : current)
    }
    if (dialog.pointType === 'vertex') {
      if (hit.kind !== 'vertex') return
      update({ pick: pointAtVertex(await axisPointFromVertexPick(hit.point, ownerId, hit.id.adjacentEdgeIds, lookup)) })
      return
    }
    if (dialog.pointType === 'circle-centre') {
      const outcome = hit.kind === 'edge'
        ? await pointAtCircleEdge(body, ownerId, hit.id, lookup)
        : hit.kind === 'face' ? await pointAtCircleFace(ownerId, hit.id, lookup) : undefined
      if (outcome === undefined) return
      if (!outcome.ok) return void notify('warning', outcome.message)
      update({ pick: outcome.pick })
      return
    }
    // where an edge meets a plane: an edge click sets the edge, a flat-face click the plane
    if (hit.kind === 'edge') {
      const line = await lineFromEdgePick(body, ownerId, hit.id, lookup)
      if (!line.ok) return void notify('warning', workbenchText('SolidsWorkbenchPage.point2', { message: String(line.message) }))
      const made = pointMeetingPlane(dag, line.pick, dialog.planeId, dialog.planeFace)
      if (!made.ok && (dialog.planeId !== '' || dialog.planeFace !== undefined)) notify('warning', made.message)
      update({ line: line.pick, pick: made.ok ? made.pick : undefined })
      return
    }
    if (hit.kind !== 'face') return
    const geometry = await lookup(hit.id)
    if (geometry === undefined || geometry.surfaceType !== 'plane' || geometry.normal === undefined) {
      return void notify('warning', workbenchText('SolidsWorkbenchPage.pointThatFaceIsNotFlatClickAFlat'))
    }
    const planeFace: PointPlaneFace = { faceId: hit.id, ownerId, frame: { origin: geometry.centroid, normal: geometry.normal } }
    const made = dialog.line === undefined ? undefined : pointMeetingPlane(dag, dialog.line, '', planeFace)
    if (made !== undefined && !made.ok) notify('warning', made.message)
    update({ planeId: '', planeFace, pick: made?.ok === true ? made.pick : undefined })
  }, [axisFaceLookupFor, dag, dialog, notify, renderedPickBodies, workbenchPickThresholds])

  const handleCanvasClick = useCallback(
    async (event: { clientX: number; clientY: number; additive?: boolean }): Promise<void> => {
      if (sketchMode.kind !== 'none' && sketchMode.kind !== 'pick-face') return
      const canvas = canvasRef.current
      const runtime = runtimeRef.current
      const pickEngine = pickEngineRef.current
      if (canvas === null || runtime === null || pickEngine === null) return
      const rect = canvas.getBoundingClientRect()
      const ndcX = ((event.clientX - rect.left) / rect.width) * 2 - 1
      const ndcY = -(((event.clientY - rect.top) / rect.height) * 2 - 1)
      const ray = runtime.screenToRay(ndcX, ndcY)
      const currentBodyIds = liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id))
      const selectableBodyIds = (sketchMode.kind === 'none' ? bodyFeatureIds(dag) : currentBodyIds)
        .filter((id) => dag.getNode(id)?.hidden !== true)
        .filter((id) => cacheRef.current.has(id))
        .filter((id) => meshesRef.current.get(id)?.mesh.visible === true)
      // WO-2222: the Axis palette owns the click -- a face, edge or vertex by its Type
      if (sketchMode.kind === 'none' && dialog.kind === 'axis' && dialog.mode === 'create') {
        await pickAxisAt(ray, selectableBodyIds)
        return
      }
      // WO-2223: so do the picked-plane and Point palettes
      if (sketchMode.kind === 'none' && dialog.kind === 'picked-plane' && dialog.mode === 'create') {
        await pickPickedPlaneAt(ray, selectableBodyIds)
        return
      }
      if (sketchMode.kind === 'none' && dialog.kind === 'point-datum' && dialog.mode === 'create') {
        await pickPointDatumAt(ray, selectableBodyIds)
        return
      }
      if (sketchMode.kind === 'none') {
        const selectableBodyMeshes = selectableBodyIds.flatMap((id) => {
          const mesh = meshesRef.current.get(id)?.mesh
          return mesh === undefined ? [] : [mesh]
        })
        const planePick = resolveReferencePlanePick(
          ray,
          referencePlaneGlyphsRef.current,
          selectableBodyMeshes,
        )
        if (planePick.kind === 'plane') {
          setMassBodySelectId(null)
          setSelectedBodyRowId(null)
          setSelectedId(planePick.nodeId)
          setDialogState((current) => imageCardAfterSelect(dag, planePick.nodeId, current) as typeof current)
          pickOffsetPlaneSource(planePick.nodeId)
          bridgeSessionRef.current?.selection.clearSelection()
          selectedFacePickRef.current = null
          return
        }
        if (planePick.kind === 'ambiguous') {
          notify('warning', workbenchText('SolidsWorkbenchPage.multipleConstructionPlanesOverlapHereOrbitForAClear', { value1: String(planePick.nodeIds.map((id) => featureLabel(dag, id)).join(', ')) }))
          return
        }
        if (dialog.kind === 'offset-plane' && dialog.mode === 'create') {
          const basePlanePick = resolveBasePlanePick(ray, ambientGenesisGlyphsRef.current, selectableBodyMeshes)
          if (basePlanePick.kind === 'plane') {
            setMassBodySelectId(null)
            setSelectedBodyRowId(null)
            setSelectedId(basePlanePick.nodeId)
            pickOffsetPlaneSource(basePlanePick.nodeId)
            bridgeSessionRef.current?.selection.clearSelection()
            selectedFacePickRef.current = null
            return
          }
          if (basePlanePick.kind === 'ambiguous') {
            notify('warning', workbenchText('SolidsWorkbenchPage.multipleBasePlanesOverlapHereOrbitForAClear', { value1: String(basePlanePick.nodeIds.map((id) => featureLabel(dag, id)).join(', ')) }))
            return
          }
        }
      }
      // P1-90 (the owner 11-22): with no tool open the click takes what the hover lit, an edge or a face
      // (idleDesignPickHit, the same call the hover makes). New sketch and Offset Plane
      // keep their face-only hover contract; an edge cannot supply Offset Plane's support face.
      const hit = sketchMode.kind === 'none' && !(dialog.kind === 'offset-plane' && dialog.mode === 'create')
        ? idleDesignPickHit((filter) => pickAcrossBodies(cacheRef.current, pickEngine, selectableBodyIds, ray, filter, workbenchPickThresholds(ray, filter), renderedPickBodies()))
        : pickAcrossBodies(
          cacheRef.current,
          pickEngine,
          selectableBodyIds,
          ray,
          'face',
        )
      // Owner 11-05: a reference image in front of any face is what the click selects, and its card
      // opens; any other pick closes an open image card (a running tool keeps its own)
      if (sketchMode.kind === 'none') {
        const image = dialog.kind === 'none' || dialog.kind === 'reference-image' ? referenceImageAt(dag, ray) : null
        const picked = image !== null && (hit === null || image.distance < hit.distance) ? image.id : null
        setDialogState((current) => imageCardAfterSelect(dag, picked, current) as typeof current)
        if (picked !== null) {
          setMassBodySelectId(null)
          setSelectedBodyRowId(null)
          setSelectedId(picked)
          bridgeSessionRef.current?.selection.clearSelection()
          selectedFacePickRef.current = null
          return
        }
      }
      if (sketchMode.kind === 'none') {
        // P1-91 (the owner 11-22: "select the edges, then click the fillet tool"): Shift or Ctrl adds the
        // edge or face to the selection (or takes it back out); a modified click on nothing keeps it.
        // The next tool opened starts with that selection (tools/preselectInto.ts).
        const bridgeSelection = bridgeSessionRef.current?.selection
        if (event.additive === true && bridgeSelection !== undefined) {
          if (hit?.kind !== 'face' && hit?.kind !== 'edge') return
          const ownerOfHit = currentBodyOwnerForRenderedHit(dag, hit.bodyId, currentBodyIds)
          if (ownerOfHit === null) return
          setMassBodySelectId(null)
          setSelectedBodyRowId(null)
          setSelectedId(ownerOfHit)
          bridgeSelection.toggleSelection(hit.id)
          if (hit.kind === 'face' && bridgeSelection.isSelected(hit.id)) {
            selectedFacePickRef.current = { clientX: event.clientX, clientY: event.clientY, ownerId: ownerOfHit, faceId: hit.id, ray, point: hit.point }
          }
          return
        }
        // UI-69/UI-94 + SKC-63: a face click maps the rendered hit to its
        // current owning body row, while retaining the stable face selection
        // that selection-first New Sketch revalidates after arming.
        const selectedBodyId = hit?.kind === 'face' || hit?.kind === 'edge'
          ? currentBodyOwnerForRenderedHit(dag, hit.bodyId, currentBodyIds)
          : null
        setMassBodySelectId(null)
        // P1-90: a face or edge click selects that face or edge, lit on its own; the body stays the
        // tree's selection (its row) without tinting the whole body over the pick
        setSelectedBodyRowId(null)
        setSelectedId(selectedBodyId)
        if (hit?.kind === 'edge' && selectedBodyId !== null) {
          bridgeSessionRef.current?.selection.select(hit.id)
          selectedFacePickRef.current = null
        } else if (hit?.kind === 'face' && selectedBodyId !== null) {
          bridgeSessionRef.current?.selection.select(hit.id)
          selectedFacePickRef.current = {
            clientX: event.clientX,
            clientY: event.clientY,
            ownerId: selectedBodyId,
            faceId: hit.id,
            // P1-91: where the click landed, so Draft and Push/pull can start on this face later
            ray,
            point: hit.point,
          }
          if (dialog.kind === 'offset-plane' && dialog.mode === 'create') {
            if (isEligibleOffsetPlaneFaceSnapshot(map.snapshotOf(hit.id))) {
              pickHighlightSelectionRef.current.select(hit.id)
              pickHighlightSelectionRef.current.setHover(null)
              setPickHoverInfo(null)
            } else {
              pickHighlightSelectionRef.current.clearSelection()
              pickHighlightSelectionRef.current.setHover(null)
              setPickHoverInfo(null)
            }
            await retargetOffsetPlaneToFace(selectedBodyId, hit.id)
          }
        } else {
          bridgeSessionRef.current?.selection.clearSelection()
          selectedFacePickRef.current = null
        }
        return
      }
      if (hit === null || hit.kind !== 'face') return
      const ownerId = hit.bodyId
      const faceId = hit.id
      const body = cacheRef.current.get(ownerId)
      if (body === undefined) return

      const forDatumId = sketchMode.forDatumId
      // P2-15 (owner 11-22, #1860): Reattach on a Hole whose face an earlier step removed -- the
      // picked face becomes its support and the click its new seat (every placement point moves
      // with it, so a pattern keeps its shape). One undo step; the Hole rebuilds on the next regen.
      const repairNode = dag.getNode(forDatumId)
      if (repairNode?.kind === 'feature' && repairNode.payload.opType === 'hole') {
        const prior = repairNode.payload as { seed?: { x: number; y: number; z: number }; points?: { x: number; y: number; z: number }[]; normal?: { x: number; y: number; z: number } }
        const seat = { x: hit.point.x, y: hit.point.y, z: hit.point.z }
        const from = prior.seed ?? prior.points?.[0] ?? seat
        const shift = { x: seat.x - from.x, y: seat.y - from.y, z: seat.z - from.z }
        const normal = map.snapshotOf(faceId)?.normal ?? prior.normal
        const nextPayload = {
          ...repairNode.payload,
          ownerId,
          faceId,
          seed: seat,
          ...(normal === undefined ? {} : { normal: { x: normal.x, y: normal.y, z: normal.z } }),
          points: (prior.points ?? [from]).map((q) => ({ x: q.x + shift.x, y: q.y + shift.y, z: q.z + shift.z })),
        }
        try {
          history.execute(new EditFeaturePayloadCommand(forDatumId, nextPayload, [ownerId]))
        } catch (err) {
          if (err instanceof DagCycleError) {
            notify('warning', workbenchText('SolidsWorkbenchPage.alreadyDependsOnThisPlanePickingItWouldCreate', { value1: String(featureLabel(dag, ownerId)) }))
          } else {
            notify('warning', workbenchText('SolidsWorkbenchPage.reattachRefused', { value1: String(err instanceof Error ? err.message : String(err)) }))
          }
          return
        }
        scheduler.markDirty(forDatumId)
        touchedPastRef.current.push([forDatumId])
        touchedFutureRef.current = []
        setSketchMode({ kind: 'none' })
        setSelectedId(forDatumId)
        void fullResync([forDatumId])
        return
      }
      // WO-1414 (BUG-489): validate BEFORE mutating -- the SAME planar check makeDatumPlaneExecutor's
      // own regen pass performs, run here first so an ineligible pick never reaches the DAG at all;
      // the prior reference, diagnostics and repair context all stay exactly as they were.
      const pickedSnap = map.snapshotOf(faceId)
      if (pickedSnap === undefined || pickedSnap.surfaceType !== 'plane') {
        notify('warning', workbenchText('SolidsWorkbenchPage.thatFaceIsNotPlanarPickAFlatFace'))
        return
      }
      // WO UI-16 (Q-14): the reattach path builds/regens its datum in place (no fresh insert), then
      // re-projects the boundary onto whichever sketch(es) consume this datum -- no new sketch, no
      // camera move (the user is repairing in place, still looking at the model).
      const priorDatumPayload = dag.getNode(forDatumId)!.payload
      const reattachCommand = new ReattachFacePlaneCommand(forDatumId, { ownerId, faceId })
      try {
        history.execute(reattachCommand)
      } catch (err) {
        // WO-1414 (BUG-490): a cyclic pick (the clicked body depends on the sketch being repaired)
        // is refused at this command boundary -- dag.setConsumes throws BEFORE mutating anything, so
        // nothing is pushed onto CommandHistory, repair context stays armed, and the operator gets a
        // named reason instead of an uncaught exception.
        if (err instanceof DagCycleError) {
          notify('warning', workbenchText('SolidsWorkbenchPage.alreadyDependsOnThisPlanePickingItWouldCreate', { value1: String(featureLabel(dag, ownerId)) }))
        } else {
          notify('warning', workbenchText('SolidsWorkbenchPage.reattachRefused', { value1: String(err instanceof Error ? err.message : String(err)) }))
        }
        return
      }
      scheduler.markDirty(forDatumId)
      await scheduler.run(paramTable.executor)
      const frame = (dag.getNode(forDatumId)?.payload as DatumPlanePayload | undefined)?.lastGoodFrame
      if (frame === undefined) {
        // The picked face resolved but isn't planar (or the datum op failed outright) -- undo the
        // reattach so consumes/refs/lastGoodFrame land back exactly where they started, and leave
        // pick mode active so the user can try a different face rather than silently stranding them.
        history.undo()
        await fullResync([])
        notify('warning', workbenchText('SolidsWorkbenchPage.thatFaceIsNotPlanarPickAFlatFace'))
        return
      }
      const followUpCommands: Command[] = [
        new DatumFrameReplayCommand(forDatumId, priorDatumPayload, dag.getNode(forDatumId)!.payload),
      ]
      const dirtySketchIds: string[] = []
      for (const sid of dag.nodeIds()) {
        const node = dag.getNode(sid)
        if (node === undefined || node.kind !== 'sketch') continue
        const payload = node.payload as { planeNodeId?: string; sketch?: CamSketch; externalRefs?: Sketch3dExternalRef[] }
        if (payload.planeNodeId !== forDatumId) continue
        const sketch = payload.sketch
        if (sketch === undefined) continue
        // New blank sketches and explicit static Project / Use copies have no legacy association.
        // Read this guard BEFORE boundary extraction so reattach cannot warn or add geometry.
        const priorRefs = payload.externalRefs ?? []
        if (priorRefs.length === 0) continue
        const rawId = sketch3dIdFromNodeId(sid) ?? sketch.id
        const reprojected = faceBoundarySeed(body, faceId, frame, rawId)
        if (reprojected.seed === undefined) continue
        // Replace exactly the entities the PRIOR externalRefs recorded (the stale projection) and
        // their `.fix` constraints; every user-drawn entity survives untouched. The same
        // replacement set sketch3d's own `replaceProjectedEntities` computes, over the CAM model.
        const staleEntityIds = new Set(priorRefs.flatMap((r) => r.entityIds))
        const staleConstraintIds = new Set(priorRefs.flatMap((r) => r.entityIds.map((eid) => `${eid}.fix`)))
        const nextSketch: CamSketch = {
          ...sketch,
          entities: [...sketch.entities.filter((e) => !staleEntityIds.has(e.id)), ...reprojected.seed.entities],
          constraints: [...sketch.constraints.filter((c) => !staleConstraintIds.has(c.id)), ...reprojected.seed.constraints],
        }
        followUpCommands.push(new EditFeaturePayloadCommand(sid, { ...node.payload, sketch: nextSketch, externalRefs: reprojected.externalRefs }))
        dirtySketchIds.push(sid)
      }
      // WO-1414: fold the frame + reprojection into the SAME undo step as the reattach -- one Ctrl+Z
      // reverts frame, refs, consumes AND every reprojected sketch together (mirrors
      // handleDialogApplied's hideConsumedSketches coalesce above). A stale tail (nothing intervened
      // here, but fall back to a second history entry rather than silently dropping the write) still
      // lands the mutation.
      const reprojectionCommand = new CompositeCommand(followUpCommands, 'reattachFacePlaneReprojection')
      if (!history.coalesceIntoLast(reattachCommand, reprojectionCommand)) {
        history.execute(reprojectionCommand)
      }
      for (const sid of dirtySketchIds) scheduler.markDirty(sid)
      // WO-1414: same touchedPast/touchedFuture bookkeeping every other undo-tracked action in this
      // page keeps (see e.g. the offset-plane Apply path above) -- without it, handleUndo/handleRedo's
      // OWN `roots` computation would resync the wrong nodes (or none), leaving the viewport/badge
      // stale even though CommandHistory itself reverted correctly.
      touchedPastRef.current.push([forDatumId, ...dirtySketchIds])
      touchedFutureRef.current = []
      setSketchMode({ kind: 'none' })
      setSelectedId(forDatumId)
      void fullResync([])
    },
    [sketchMode, dag, history, scheduler, paramTable, fullResync, faceBoundarySeed, notify, pickOffsetPlaneSource, retargetOffsetPlaneToFace, dialog, map, pickAxisAt, pickPickedPlaneAt, pickPointDatumAt, renderedPickBodies, workbenchPickThresholds],
  )

  /** WO SKC-8 (BK-71): the whole edit re-entry -- recover the plane + camera-orient exactly the way
   *  the fresh-sketch entries do, for any EXISTING package sketch node the workbench can select. A
   *  rectangle-payload sketch (the 'New sketch' dialog's OWN, unrelated node shape -- no `sketch`
   *  field at all) has no in-viewport draw session to re-enter; Edit stays gated to its existing
   *  extrude/revolve-only dialog behavior for that kind, unchanged. A degraded/missing plane (no
   *  lastGoodFrame yet) leaves sketchMode untouched and just selects the node -- the EXISTING
   *  Reattach-face affordance (reattachTargetDatumId, already wired to selectedId below) is what
   *  surfaces the honest badge + re-pick flow; this function never needs a second one.
   *
   *  WO SKC-15C: re-entry re-opens THE Sketcher on the node's own `payload.sketch`. The sketch's
   *  entities become the session's document verbatim -- no conversion, no round trip.
   */
  const handleEditSketch = useCallback(
    (nodeId: string): void => {
      const node = dag.getNode(nodeId)
      if (node === undefined || node.kind !== 'sketch') return
      const payload = node.payload as { sketch?: CamSketch; planeNodeId?: string }
      const sketch = payload.sketch
      if (sketch === undefined) return
      const frame = planeFrameOf(payload.planeNodeId)
      if (payload.planeNodeId === undefined || frame === undefined) {
        // Degraded/missing plane (BK-71's "never a silent failure"): select it so the existing
        // Reattach-face button (reattachTargetDatumId(selectedId)) shows up -- the same honest badge
        // a fresh sketch-on-face entry would hit if the pick came back non-planar.
        setSelectedId(nodeId)
        return
      }
      // Size the normal-to-plane framing off the sketch's OWN current geometry (re-entry has no new
      // pick and therefore no fresh face loop to measure).
      const radii = camSketchExtentSamples(sketch).map((p) => Math.hypot(p.x, p.y))
      const radiusMm = Math.max(DEFAULT_SKETCH_SIZE_HINT_MM / 4, ...radii)
      beginPackageSketch({ mode: 'reopen', sketchNodeId: nodeId, planeNodeId: payload.planeNodeId, frame, sizeHintMm: radiusMm })
    },
    [dag, planeFrameOf, beginPackageSketch],
  )

  // ==== WO SKC-15C: THE SEVERING -- what stood here, and where each piece went ===================
  //
  // Roughly 300 lines of inline sketch draw/select machine lived between this comment and the
  // push/pull handler below. Every one of them is deleted, not disabled. The old cluster and its
  // replacement, function by function:
  //
  //   commitSketchDocumentMutation  -> workbenchSketchDocumentPort.{append,replace} + SketchStepCommand
  //                                    (one undo step per GESTURE, opened by the package's undo sink,
  //                                    not one per document write).
  //   previewSketchEntity           -> the package's `sketchLayer` renders the live drag; nothing is
  //                                    written to the DAG until the gesture settles. The old preview
  //                                    wrote raw `dag.setPayload` OUTSIDE CommandHistory, which is
  //                                    what made `finalizeSketchDrag`'s revert-then-commit dance
  //                                    necessary in the first place (WO SKC-11-R1 Finding 1).
  //   finalizeSketchDrag            -> SketchInteraction.handlePointerUp / detach(). One abort tail,
  //                                    inside the module that owns the gesture.
  //   handleFinishSketch            -> finishPackageSketch (above): the ONE finish, which also
  //                                    extracts the profile and restores the camera pose.
  //   handleSketchDrawClick         -> the package's toolMachine.
  //   handleSketchPointerDown/Move/Up, handleSketchCanvasPointerDown/Move
  //                                 -> SketchInteraction's own native canvas listeners, attached in
  //                                    Sketcher.enter() and removed in exit(). The page's JSX no
  //                                    longer forwards a single pointer event to a sketch.
  //   the Escape keydown effect     -> SketchInteraction.handleKeyDown, which cancels the in-progress
  //                                    chain, then the selection -- and which also owns Enter, Tab,
  //                                    Delete, Q and the tool shortcuts the inline machine never had.
  //
  // The DELETION is the deliverable. src/tests/model3d/oneWorkbenchSketchPointerOwner.test.ts scans
  // this whole directory tree and fails if any of it grows back, by name (`stepDrawTool(`,
  // `pickGrabTarget(`, `isSketch3dDrawTool(`, the banned pointer-state identifiers) and structurally
  // (no pointer handler under src/components/model3d may drive sketch draw/grab machinery at all).

  /** WO UI-5 (mission #1/#4): the "Push/Pull" toolbar toggle's canvas click
   *  handler -- picks a face, classifies it (client.classifyFace, a cheap
   *  dedicated call, distinct from the drag-preview's editFeature calls
   *  below), and mounts the gizmo for a plane, cylinder or cone. A miss or an
   *  unsupported hit shows the refusal reason and leaves pushPullMode 'arm'
   *  so the user can simply try another face -- same "never a silent no-op,
   *  never strand the user" contract handleCanvasClick's own sketch-pick
   *  miss/non-planar branch already follows. The gizmo's face-normal frame
   *  is derived from the ALREADY-PAINTED THREE.Mesh (a plain raycast against
   *  its vertex normals), not a second kernel round trip -- classifyFace
   *  alone is enough to know whether the pick is supported. */
  /** P1-91: the face Push/pull starts on when it was selected before the tool opened. */
  type PushPullPreset = { readonly ownerId: string; readonly faceId: string; readonly ray: RayLike; readonly point: { x: number; y: number; z: number } }
  const handlePushPullPick = useCallback(
    async (event: { clientX: number; clientY: number }, preset?: PushPullPreset): Promise<void> => {
      // P1-91: a face selected before Push/pull opened is its pick (preset), taken where it was clicked
      if (preset === undefined && pushPullMode.kind !== 'arm') return
      const canvas = canvasRef.current
      const runtime = runtimeRef.current
      const pickEngine = pickEngineRef.current
      const client = clientRef.current
      if (canvas === null || runtime === null || pickEngine === null || client === null) return
      const rect = canvas.getBoundingClientRect()
      const ndcX = ((event.clientX - rect.left) / rect.width) * 2 - 1
      const ndcY = -(((event.clientY - rect.top) / rect.height) * 2 - 1)
      const ray = preset?.ray ?? runtime.screenToRay(ndcX, ndcY)
      const hit = preset !== undefined
        ? { kind: 'face' as const, id: preset.faceId, bodyId: preset.ownerId, point: preset.point }
        : pickAcrossBodies(cacheRef.current, pickEngine, liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id)), ray, 'face')
      if (hit === null || hit.kind !== 'face') return
      const ownerId = hit.bodyId
      const faceId = hit.id
      const handle = bodyHandlesRef.current.get(ownerId)
      if (handle === undefined) return

      // WO UI-14A-R3: the ARM tail, the mirror of the cleanup tail below. This
      // pick suspends on classifyFace; an Escape (or a toolbar toggle) landing
      // during that await runs handlePushPullCancel, which disarms to 'none'
      // -- but this continuation would then mount a gizmo the user has already
      // dismissed, minting a LIVE token for it. handlePushPullCancel's own
      // synchronous prefix bumps the generation even from 'arm' (it calls
      // beginPushPullGestureEnd unconditionally), so the generation captured
      // here is exactly the "was this pick superseded?" token. Read-only: this
      // adds no writer, so the single-writer invariant is untouched.
      const generation = pushPullGenerationRef.current
      const surfaceType = await client.classifyFace(handle, faceId)
      if (pushPullGenerationRef.current !== generation) return
      if (surfaceType !== 'plane' && surfaceType !== 'cylinder' && surfaceType !== 'cone') {
        setPushPullRefusal(`Push/Pull cannot offset a ${surfaceType} face yet. Nothing was changed.`)
        return
      }

      let normal = { x: 0, y: 0, z: 1 }
      const meshPair = meshesRef.current.get(ownerId)
      if (meshPair !== undefined) {
        const raycaster = new THREE.Raycaster()
        raycaster.set(
          new THREE.Vector3(ray.origin.x, ray.origin.y, ray.origin.z),
          new THREE.Vector3(ray.direction.x, ray.direction.y, ray.direction.z).normalize(),
        )
        const [intersection] = raycaster.intersectObject(meshPair.mesh, false)
        const localNormal = intersection?.face?.normal
        if (localNormal !== undefined) {
          const worldNormal = localNormal.clone().transformDirection(meshPair.mesh.matrixWorld).normalize()
          normal = { x: worldNormal.x, y: worldNormal.y, z: worldNormal.z }
        }
      }

      // WO-2813: positive hole-face distance grows the opening. Its solid
      // normal points into the hole, so the drag arrow points the other way.
      // This frame is also persisted for tree Edit.
      if (surfaceType === 'cylinder' || surfaceType === 'cone') {
        normal = { x: -normal.x, y: -normal.y, z: -normal.z }
      }

      const presentation = cacheRef.current.retain(ownerId)
      if (presentation === undefined) {
        setPushPullRefusal(workbenchText('SolidsWorkbenchPage.pushPullRefusedHasNoCommittedViewportPresentation', { ownerId: String(ownerId) }))
        return
      }

      // WO UI-14A-R3: mint this gesture's token and publish it as the LIVE one
      // in the SAME synchronous step that mounts the mode carrying it, so the
      // gizmo's callbacks can never capture a mode whose token was never live.
      pushPullGestureSeqRef.current += 1
      const gesture: PushPullGesture = { id: pushPullGestureSeqRef.current }
      pushPullActiveGestureRef.current = gesture
      setPushPullRefusal(null)
      // WO UI-16/UI-57: the typed-entry field is a fresh "offset from current" every gesture -- reset
      // so a leftover value from a prior gesture can never be re-adjusted/re-committed by an Enter
      // press that lands before the field re-renders.
      setPushPullDraftText('0')
      setPushPullMode({
        kind: 'mounted',
        gesture,
        ownerId,
        previewFeatureId: ownerId,
        faceId,
        frame: { origin: hit.point, normal },
        baseHandle: handle,
        restoreHandle: handle,
        presentation,
        pristine: pristineGeometryRef.current.get(ownerId),
        editFeatureId: null,
      })
    },
    [pushPullMode, dag],
  )
  return {
    pickAxisAt, pickPickedPlaneAt, pickPointDatumAt, handleCanvasClick, handleEditSketch, handlePushPullPick,
  }
}
