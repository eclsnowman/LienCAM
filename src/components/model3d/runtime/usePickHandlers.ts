// WO-3300 (UI M2 W2-7a): pick and hover handlers (targets, profiles, faces, base planes).
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { isOffsetPlaneDatumPayload } from '../../../sketch3d'
import { useCamStore } from '../../../store'
import { type PickHit, pickAcrossBodies } from '../../../viewport3d'
import { featureLabel, liveBodyFeatureIds, lineageIdOf, bodyFeatureIds } from '../bodyLineage'
import { defeatureVerdictForFace } from '../dialogs/DefeatureDialog'
import { type ExtrudeEndTargetPickKind, isUpstreamProducer, type ExtrudeEndTargetSelection } from '../dialogs/ExtrudeDialog'
import { eligibleResizeHoleVerdicts } from '../dialogs/ResizeHoleDialog'
import { resolveBasePlanePick, BASE_PLANE_PICK_TIE_EPSILON } from '../workbench/basePlanePick'
import { basePlaneFrame, BASE_PLANE_BY_NODE_ID } from '../workbench/basePlanes'
import { type ProfilePickResult, pickProfileRegion, profilePickKey } from '../workbench/profileRegionPicker'
import { resolveReferencePlanePick } from '../workbench/referencePlanePick'
import { dressUpEntityKind } from './pickModes'
import { datumPickArmed, datumPickHit, pickPreviewTarget } from './pickPreview'
import { idleDesignPickHit } from './idlePick'
import type { WorkbenchScope5 } from './scope'
import { isUnresolvedPlaneStatus, extrudePlaneDef, stableVertexIdFromEdges, isEligibleOffsetPlaneFaceSnapshot, basePlanePickReadout } from './workbenchBasics'
import { upperFirst, faceDisplayWords, profilePickCandidates } from './workbenchDiagnostics'
import { useCallback, useEffect } from 'react'
import { planeTargetArmed } from './planeTarget'

export function usePickHandlers(scope: Pick<WorkbenchScope5, 'activeUi4Tool' | 'ambientGenesisGlyphsRef' | 'bodyHandlesRef' | 'bridgeSessionRef' | 'bumpUi4Repaint' | 'cacheRef' | 'cancelExtrudeEndTargetPick' | 'canvasRef' | 'computeUi4Ray' | 'dag' | 'dagVersion' | 'defeatureHoverKey' | 'defeaturePreviewSelectionSourceBodyIdRef' | 'defeatureRecognizeBodyIdRef' | 'defeatureVerdictsRef' | 'dialog' | 'dressUpPickMode' | 'extrudeEndTargetPickRef' | 'handleDefeatureToggleKey' | 'lastHoverPlaneConsoleRef' | 'map' | 'meshesRef' | 'modelItemId' | 'nPickArmed' | 'offsetPlaneFacePickArmed' | 'pickEngineRef' | 'pickHighlightSelectionRef' | 'profilePickMode' | 'pushPullMode' | 'referencePlaneGlyphsRef' | 'renderedPickBodies' | 'resizeHolePickMode' | 'resizeHoleVerdictsDagVersionRef' | 'resizeHoleVerdictsRef' | 'runtimeRef' | 'scheduler' | 'setBasePlanePickFaceHover' | 'setExtrudeEndTargetHoverBodyId' | 'setHoveredBasePlaneNodeId' | 'setPickHoverInfo' | 'setPickVertexHover' | 'setPlanePickStatus' | 'setProfilePickMode' | 'setProfilePickPreview' | 'sketchLinesRef' | 'sketchMode' | 'updateDefeatureHover' | 'workbenchPickThresholds' | 'workbenchText'>) {
  const {
    activeUi4Tool, ambientGenesisGlyphsRef, bodyHandlesRef, bridgeSessionRef, bumpUi4Repaint, cacheRef,
    cancelExtrudeEndTargetPick, canvasRef, computeUi4Ray, dag, dagVersion, defeatureHoverKey,
    defeaturePreviewSelectionSourceBodyIdRef, defeatureRecognizeBodyIdRef, defeatureVerdictsRef, dialog,
    dressUpPickMode, extrudeEndTargetPickRef, handleDefeatureToggleKey, lastHoverPlaneConsoleRef, map,
    meshesRef, modelItemId, nPickArmed, offsetPlaneFacePickArmed, pickEngineRef, pickHighlightSelectionRef,
    profilePickMode, pushPullMode, referencePlaneGlyphsRef, renderedPickBodies, resizeHolePickMode,
    resizeHoleVerdictsDagVersionRef, resizeHoleVerdictsRef, runtimeRef, scheduler, setBasePlanePickFaceHover,
    setExtrudeEndTargetHoverBodyId, setHoveredBasePlaneNodeId, setPickHoverInfo, setPickVertexHover, setPlanePickStatus,
    setProfilePickMode, setProfilePickPreview, sketchLinesRef, sketchMode, updateDefeatureHover,
    workbenchPickThresholds, workbenchText
  } = scope
  const extrudeEndTargetEligibility = useCallback((
    kind: ExtrudeEndTargetPickKind | 'datumPlane',
    nodeId: string,
  ): { eligible: true } | { eligible: false; reason?: string } => {
    if (dialog.kind !== 'extrude') return { eligible: false }

    if (kind === 'datumPlane') {
      const node = dag.getNode(nodeId)
      const isPlaneNode = basePlaneFrame(nodeId) !== undefined || (node !== undefined && isOffsetPlaneDatumPayload(node.payload))
      if (!isPlaneNode) return { eligible: false }
      if (node?.degraded === true || isUnresolvedPlaneStatus(scheduler.statusOf(nodeId))) {
        return {
          eligible: false,
          reason: workbenchText('SolidsWorkbenchPage.isUnresolvedAndCannotBeUsedAsAnExtrude', { value1: String(featureLabel(dag, nodeId)) }),
        }
      }
      if (extrudePlaneDef(dag, nodeId, scheduler.statusOf(nodeId)) === undefined) {
        return {
          eligible: false,
          reason: workbenchText('SolidsWorkbenchPage.hasNoLivePlaneDefinitionAndCannotBeUsed', { value1: String(featureLabel(dag, nodeId)) }),
        }
      }
    } else if (!bodyHandlesRef.current.has(nodeId)) {
      return { eligible: false }
    }

    if (dialog.mode === 'edit' && (
      dialog.featureId === undefined ||
      !isUpstreamProducer(dag, dialog.featureId, nodeId)
    )) {
      return {
        eligible: false,
        reason: workbenchText('SolidsWorkbenchPage.isNotUpstreamOfAndCannotBeUsedAs', { value1: String(featureLabel(dag, nodeId)), value2: String(featureLabel(dag, dialog.featureId ?? '')) }),
      }
    }
    return { eligible: true }
  }, [dag, dialog, scheduler])

  const extrudeEndSelectionFromHit = useCallback((hit: PickHit | null): ExtrudeEndTargetSelection | null => {
    const request = extrudeEndTargetPickRef.current
    if (request === null || hit === null) return null
    if (!extrudeEndTargetEligibility(request.kind, hit.bodyId).eligible) return null
    if (request.kind === 'part' && hit.kind === 'body') {
      return {
        identity: { modelItemId, bodyFeatureId: hit.bodyId },
        label: featureLabel(dag, hit.bodyId),
      }
    }
    if (request.kind === 'face' && hit.kind === 'face' && map.snapshotOf(hit.id)?.surfaceType === 'plane') {
      return {
        identity: { modelItemId, bodyFeatureId: hit.bodyId, subshape: { kind: 'face', stableId: hit.id } },
        label: workbenchText('SolidsWorkbenchPage.on', { value1: upperFirst(faceDisplayWords(map.snapshotOf(hit.id))), value2: featureLabel(dag, hit.bodyId) }),
      }
    }
    if (request.kind === 'vertex' && hit.kind === 'vertex') {
      const stableId = stableVertexIdFromEdges(hit.id.adjacentEdgeIds)
      if (stableId === undefined) return null
      return {
        identity: { modelItemId, bodyFeatureId: hit.bodyId, subshape: { kind: 'vertex', stableId } },
        label: workbenchText('SolidsWorkbenchPage.vertex', { value1: String(featureLabel(dag, hit.bodyId)) }),
      }
    }
    return null
  }, [dag, extrudeEndTargetEligibility, map, modelItemId])

  const handleExtrudeEndTargetPickHover = useCallback(
    (event: { clientX: number; clientY: number }): void => {
      const request = extrudeEndTargetPickRef.current
      const pickEngine = pickEngineRef.current
      const ray = computeUi4Ray(event.clientX, event.clientY)
      if (request === null || pickEngine === null || ray === null) {
        setExtrudeEndTargetHoverBodyId(null)
        return
      }
      const candidateIds = liveBodyFeatureIds(dag, (id) =>
        extrudeEndTargetEligibility(request.kind, id).eligible,
      )
      const filter = request.kind === 'part' ? 'body' : request.kind
      const hit = pickAcrossBodies(cacheRef.current, pickEngine, candidateIds, ray, filter, workbenchPickThresholds(ray, filter))
      const selection = extrudeEndSelectionFromHit(hit)
      setExtrudeEndTargetHoverBodyId(selection === null ? null : hit?.bodyId ?? null)
      pickHighlightSelectionRef.current.clearSelection()
      pickHighlightSelectionRef.current.setHover(null)
      if (selection !== null && hit?.kind === 'face') pickHighlightSelectionRef.current.setHover(hit.id)
      if (selection !== null && hit?.kind === 'vertex') pickHighlightSelectionRef.current.selectMany(hit.id.adjacentEdgeIds)
      bumpUi4Repaint()
    },
    [bumpUi4Repaint, computeUi4Ray, dag, extrudeEndSelectionFromHit, extrudeEndTargetEligibility],
  )

  const handleExtrudeEndTargetPick = useCallback(
    (event: { clientX: number; clientY: number }): void => {
      const request = extrudeEndTargetPickRef.current
      const pickEngine = pickEngineRef.current
      const ray = computeUi4Ray(event.clientX, event.clientY)
      if (request === null || pickEngine === null || ray === null) return
      const candidateIds = liveBodyFeatureIds(dag, (id) =>
        extrudeEndTargetEligibility(request.kind, id).eligible,
      )
      const filter = request.kind === 'part' ? 'body' : request.kind
      const hit = pickAcrossBodies(cacheRef.current, pickEngine, candidateIds, ray, filter, workbenchPickThresholds(ray, filter))
      const selection = extrudeEndSelectionFromHit(hit)
      if (selection === null) return
      request.onPicked(selection)
      useCamStore.getState().addConsoleEvent({ severity: 'success', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.extrudeEndTargetSetTo', { label: String(selection.label) }) })
      cancelExtrudeEndTargetPick()
    },
    [cancelExtrudeEndTargetPick, computeUi4Ray, dag, extrudeEndSelectionFromHit, extrudeEndTargetEligibility],
  )

  const handleExtrudeEndTargetTreePick = useCallback((nodeId: string): boolean => {
    const request = extrudeEndTargetPickRef.current
    if (request === null) return false
    if (request.kind === 'vertex') return false
    let selection: ExtrudeEndTargetSelection | null = null
    const candidateKind = request.kind === 'face' ? 'datumPlane' : request.kind
    const eligibility = extrudeEndTargetEligibility(candidateKind, nodeId)
    if (!eligibility.eligible && eligibility.reason !== undefined) {
      useCamStore.getState().addConsoleEvent({
        severity: 'error',
        source: 'workbench',
        message: eligibility.reason,
      })
      return true
    }
    if (request.kind === 'face' && eligibility.eligible) {
      selection = {
        identity: { modelItemId, planeFeatureId: nodeId },
        label: workbenchText('SolidsWorkbenchPage.plane3', { value1: String(featureLabel(dag, nodeId)) }),
      }
    } else if (request.kind === 'part' && eligibility.eligible) {
      selection = { identity: { modelItemId, bodyFeatureId: nodeId }, label: featureLabel(dag, nodeId) }
    }
    if (selection === null) return false
    request.onPicked(selection)
    useCamStore.getState().addConsoleEvent({ severity: 'success', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.extrudeEndTargetSetTo', { label: String(selection.label) }) })
    cancelExtrudeEndTargetPick()
    return true
  }, [cancelExtrudeEndTargetPick, dag, extrudeEndTargetEligibility, modelItemId])

  // DEFEATURE-CLICK-PICK (Q-68): raycast a FACE on the rendered/recognized body
  // and resolve the complete removable feature group that owns it. A through
  // hole or counterbore spans several faces; selecting the whole verdict keeps
  // the request coherent instead of handing the healer one arbitrary sub-face.
  // No per-hover recognizeFeatures call is needed.
  const handleDefeaturePickHover = useCallback(
    (event: { clientX: number; clientY: number }): void => {
      const pickBodyId = defeaturePreviewSelectionSourceBodyIdRef.current
        ?? defeatureRecognizeBodyIdRef.current
      const pickEngine = pickEngineRef.current
      const ray = pickBodyId !== null ? computeUi4Ray(event.clientX, event.clientY) : null
      if (pickBodyId === null || pickEngine === null || ray === null) {
        if (defeatureHoverKey !== null) updateDefeatureHover(null, undefined)
        return
      }
      // Edit preview presents a reconstructed pre-feature body under a
      // temporary cache id. Raycast that exact selection source instead of
      // filtering it through the authored DAG's live-body ids.
      const hit = pickAcrossBodies(cacheRef.current, pickEngine, [pickBodyId], ray, 'face')
      const matched = hit !== null && hit.kind === 'face' && hit.bodyId === pickBodyId
        ? defeatureVerdictForFace(defeatureVerdictsRef.current, hit.id)
        : undefined
      updateDefeatureHover(matched?.featureKey ?? null, matched)
    },
    [computeUi4Ray, defeatureHoverKey, updateDefeatureHover],
  )

  const handleDefeaturePick = useCallback(
    (event: { clientX: number; clientY: number }): void => {
      const pickBodyId = defeaturePreviewSelectionSourceBodyIdRef.current
        ?? defeatureRecognizeBodyIdRef.current
      const pickEngine = pickEngineRef.current
      const ray = pickBodyId !== null ? computeUi4Ray(event.clientX, event.clientY) : null
      if (pickBodyId === null || pickEngine === null || ray === null) return
      const hit = pickAcrossBodies(cacheRef.current, pickEngine, [pickBodyId], ray, 'face')
      if (hit === null || hit.kind !== 'face' || hit.bodyId !== pickBodyId) return
      const matched = defeatureVerdictForFace(defeatureVerdictsRef.current, hit.id)
      if (matched === undefined) return
      handleDefeatureToggleKey(matched.featureKey)
    },
    [computeUi4Ray, handleDefeatureToggleKey],
  )

  const resolveProfilePick = useCallback(
    (clientX: number, clientY: number): ProfilePickResult | null => {
      if (profilePickMode === null) return null
      const ray = computeUi4Ray(clientX, clientY)
      if (ray === null) return null
      return pickProfileRegion(
        profilePickCandidates(dag, profilePickMode.request.allowedIds)
          .filter((candidate) => sketchLinesRef.current.get(candidate.sketchId)?.visible !== false &&
            sketchLinesRef.current.has(candidate.sketchId)),
        ray,
      )
    },
    [profilePickMode, computeUi4Ray, dag],
  )

  const handleProfilePickClick = useCallback(
    (event: { clientX: number; clientY: number }): void => {
      if (profilePickMode === null) return
      const hit = resolveProfilePick(event.clientX, event.clientY)
      if (hit === null) return
      if (profilePickMode.request.maxPicks === 1) {
        setProfilePickPreview(hit)
        profilePickMode.request.onDone([hit])
        setProfilePickMode(null)
        return
      }
      const hitKey = profilePickKey(hit.sketchId, hit.profileSelector)
      const alreadySelected = profilePickMode.selected.some(
        (result) => profilePickKey(result.sketchId, result.profileSelector) === hitKey,
      )
      if (
        profilePickMode.request.maxPicks === 'many' &&
        profilePickMode.selected.length > 0 &&
        profilePickMode.selected[0].sketchId !== hit.sketchId
      ) return
      const selected = alreadySelected
        ? profilePickMode.selected.filter(
            (result) => profilePickKey(result.sketchId, result.profileSelector) !== hitKey,
          )
        : profilePickMode.request.maxPicks === 'many' || profilePickMode.selected.length < profilePickMode.request.maxPicks
          ? [...profilePickMode.selected, hit]
          : [profilePickMode.selected[0], hit]
      const next = { ...profilePickMode, selected, hoveredKey: hitKey }
      profilePickMode.request.onSelectionChange?.(selected)
      setProfilePickMode(next)
    },
    [profilePickMode, resolveProfilePick],
  )

  const handleProfilePickHover = useCallback(
    (event: { clientX: number; clientY: number }): void => {
      const hovered = resolveProfilePick(event.clientX, event.clientY)
      const hoveredKey = hovered === null ? null : profilePickKey(hovered.sketchId, hovered.profileSelector)
      setProfilePickMode((current) =>
        current === null || current.hoveredKey === hoveredKey
          ? current
          : { ...current, hoveredKey },
      )
    },
    [resolveProfilePick],
  )

  const finishProfilePick = useCallback((): void => {
    if (profilePickMode === null) return
    const complete = profilePickMode.request.maxPicks === 'many'
      ? profilePickMode.selected.length > 0
      : profilePickMode.selected.length === profilePickMode.request.maxPicks
    if (!complete) return
    profilePickMode.request.onDone(profilePickMode.selected)
    setProfilePickMode(null)
  }, [profilePickMode])

  /** WO UI-15 (B1): pointermove hover for the armed pick paths -- the SAME pickAcrossBodies
   *  call each mode's own click handler uses (handlePushPullPick's face pick, handleDressUpPick's
   *  edge/face pick, handleCanvasClick's face pick, all further down this file), run on every move
   *  instead of only on click. Dress-up restricts the candidate body list to the already-armed owner
   *  once one exists -- mirrors handleDressUpPick's own `hit.bodyId !== dressUpPickMode.ownerId`
   *  no-op, so hover can never light up a face/edge on a body a click there would silently ignore.
   *  Hitting nothing (or a kind the armed mode doesn't pick, e.g. a body/vertex hit some other filter
   *  mode could theoretically return) clears the hover; leaving the mode entirely is the effect
   *  above's job, not this function's.
   *
   *  WO UI-58 (preflight P9): FOURTH branch -- resize-hole. Per P5 (no owner
   *  lock), this NEVER narrows candidateIds the way dress-up's own branch
   *  does once armed; every live body stays a hover candidate for the whole
   *  session. A hit is then matched against resizeHoleVerdictsRef: a face
   *  belonging to an eligible hole highlights the WHOLE feature (multi-id
   *  hover via SelectionState.setHoverSet, WO UI-58's own SelectionState
   *  extension) and surfaces via pickHoverInfo exactly like the single-id
   *  modes; a face belonging to NO eligible hole gets no highlight at all
   *  (setHoverSet(null)), never a lone-face highlight the other three modes
   *  would give it. */
  const handlePickHover = useCallback(
    (event: { clientX: number; clientY: number }): void => {
      const pickEngine = pickEngineRef.current
      if (pickEngine === null) return
      const ray = computeUi4Ray(event.clientX, event.clientY)
      if (ray === null) return

      let hit: ReturnType<typeof pickAcrossBodies> = null
      if (pushPullMode.kind === 'arm') {
        hit = pickAcrossBodies(cacheRef.current, pickEngine, liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id)), ray, 'face')
      } else if (dressUpPickMode.kind !== 'none') {
        const entityKind = dressUpEntityKind(dressUpPickMode.feature)
        const armedOwnerId = dressUpPickMode.kind === 'armed' ? dressUpPickMode.ownerId : null
        const candidateIds =
          dressUpPickMode.kind === 'armed' && dressUpPickMode.editFeatureId !== undefined
            ? [dressUpPickMode.ownerId]
            : armedOwnerId !== null
            ? liveBodyFeatureIds(dag, (id) => id === armedOwnerId)
            : liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id) && meshesRef.current.get(id)?.mesh.visible === true)
        hit = pickAcrossBodies(
          cacheRef.current,
          pickEngine,
          candidateIds,
          ray,
          entityKind,
          workbenchPickThresholds(ray, entityKind),
          renderedPickBodies(),
        )
      } else if (sketchMode.kind === 'pick-face') {
        hit = pickAcrossBodies(cacheRef.current, pickEngine, liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id)), ray, 'face')
      } else if (offsetPlaneFacePickArmed) {
        hit = pickAcrossBodies(cacheRef.current, pickEngine, liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id)), ray, 'face')
      } else if (resizeHolePickMode.kind !== 'none') {
        hit = pickAcrossBodies(cacheRef.current, pickEngine, liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id)), ray, 'face')
      } else if (datumPickArmed(dialog)) {
        // Pick preview (owner 11-05): the Point, Axis and Plane palettes hover the SAME hit their
        // click takes (useCanvasClick's datum pickers: same bodies, same filters, same thresholds).
        const bodyIds = bodyFeatureIds(dag)
          .filter((id) => dag.getNode(id)?.hidden !== true)
          .filter((id) => cacheRef.current.has(id))
          .filter((id) => meshesRef.current.get(id)?.mesh.visible === true)
        hit = datumPickHit(dialog, (filter) => pickAcrossBodies(cacheRef.current, pickEngine, bodyIds, ray, filter, workbenchPickThresholds(ray, filter), renderedPickBodies()))
      } else if (nPickArmed) {
        // Normal to: the face the view would turn to.
        hit = pickAcrossBodies(cacheRef.current, pickEngine, liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id) && meshesRef.current.get(id)?.mesh.visible === true), ray, 'face')
      }

      // A vertex target shows a snap marker; faces and edges light up below.
      const target = pickPreviewTarget(hit)
      const vertex = target?.kind === 'vertex' ? target.point : null
      setPickVertexHover((prev) => (prev === null && vertex === null) || (prev !== null && vertex !== null && prev.x === vertex.x && prev.y === vertex.y && prev.z === vertex.z) ? prev : vertex)

      const rawNext = hit !== null && (hit.kind === 'face' || hit.kind === 'edge') ? { kind: hit.kind, id: hit.id, ownerId: hit.bodyId } : null
      const next = offsetPlaneFacePickArmed && rawNext?.kind === 'face' && !isEligibleOffsetPlaneFaceSnapshot(map.snapshotOf(rawNext.id))
        ? null
        : rawNext

      if (resizeHolePickMode.kind !== 'none') {
        // WO UI-58-R1 (blocker): refuse the read entirely while the verdict
        // cache is stale for the CURRENT dagVersion (an in-flight refresh --
        // see the fetch effect's own comment) -- a refused read behaves
        // exactly like a miss (no highlight, no readout), never the
        // pre-refresh cached diameter.
        const stale = resizeHoleVerdictsDagVersionRef.current !== dagVersion
        // SR-2: cache is keyed by lineageId (see lineageIdOf/fetch effect) --
        // translate the hovered body's raw leaf id before the lookup.
        const verdicts = !stale && next !== null
          ? resizeHoleVerdictsRef.current.get(lineageIdOf(dag, bodyFeatureIds(dag), next.ownerId)) ?? []
          : []
        const matched = !stale && next !== null ? eligibleResizeHoleVerdicts(verdicts).find((v) => v.faceIds.includes(next.id)) : undefined
        pickHighlightSelectionRef.current.setHoverSet(matched !== undefined ? matched.faceIds : null)
        const nextInfo = matched !== undefined ? next : null
        setPickHoverInfo((prev) => (prev?.kind === nextInfo?.kind && prev?.id === nextInfo?.id && prev?.ownerId === nextInfo?.ownerId ? prev : nextInfo))
        return
      }
      pickHighlightSelectionRef.current.setHover(next?.id ?? null)
      setPickHoverInfo((prev) => (prev?.kind === next?.kind && prev?.id === next?.id && prev?.ownerId === next?.ownerId ? prev : next))
    },
    [pushPullMode.kind, dressUpPickMode, sketchMode.kind, offsetPlaneFacePickArmed, resizeHolePickMode.kind, dialog, nPickArmed, dag, dagVersion, map, computeUi4Ray, workbenchPickThresholds, renderedPickBodies],
  )

  /** P1-90 (the owner 11-22): in Design with no tool open the edge or face under the pointer lights, every
   *  time: the same hit a click there selects (idleDesignPickHit; useCanvasClick's idle branch). The
   *  hover lives on the view's own selection (bridge.selection), whose change repaints the view. */
  const handleIdleDesignHover = useCallback((event: { clientX: number; clientY: number } | null): void => {
    const pickEngine = pickEngineRef.current
    const bridge = bridgeSessionRef.current
    if (pickEngine === null || bridge === null) return
    // null: the pointer left the view or a tool opened, so nothing stays lit from before
    if (event === null) return void bridge.selection.setHover(null)
    const ray = computeUi4Ray(event.clientX, event.clientY)
    if (ray === null) return
    const bodyIds = bodyFeatureIds(dag)
      .filter((id) => dag.getNode(id)?.hidden !== true)
      .filter((id) => cacheRef.current.has(id))
      .filter((id) => meshesRef.current.get(id)?.mesh.visible === true)
    const hit = idleDesignPickHit((filter) => pickAcrossBodies(cacheRef.current, pickEngine, bodyIds, ray, filter, workbenchPickThresholds(ray, filter), renderedPickBodies()))
    bridge.selection.setHover(hit?.id ?? null)
  }, [dag, computeUi4Ray, workbenchPickThresholds, renderedPickBodies])

  /** The unified New-sketch plane resolver. Base and constructed planes live in separate scene
   *  registries because they have different persistence, but the operator sees one set of plane
   *  sheets. Adjudicate their nearest hits here so an offset plane is a first-class target without
   *  changing the base-plane resolver used by the independent Normal-to command. */
  const resolveSketchPlanePickAt = useCallback((clientX: number, clientY: number) => {
    if (!ambientGenesisGlyphsRef.current.basePlanePickActive || sketchMode.kind !== 'pick-base-plane') return null
    const ray = computeUi4Ray(clientX, clientY)
    if (ray === null) return null
    const visibleBodyMeshes = Array.from(meshesRef.current.values(), (pair) => pair.mesh).filter((mesh) => mesh.visible)
    const base = resolveBasePlanePick(ray, ambientGenesisGlyphsRef.current, visibleBodyMeshes)
    const reference = resolveReferencePlanePick(ray, referencePlaneGlyphsRef.current, visibleBodyMeshes)

    if (reference.kind === 'ambiguous') {
      if (base.kind === 'plane' || base.kind === 'ambiguous') {
        if (base.distance < reference.distance - BASE_PLANE_PICK_TIE_EPSILON) return base
        if (Math.abs(base.distance - reference.distance) <= BASE_PLANE_PICK_TIE_EPSILON) {
          const baseNodeIds = base.kind === 'plane' ? [base.nodeId] : base.nodeIds
          return {
            kind: 'ambiguous' as const,
            nodeIds: [...baseNodeIds, ...reference.nodeIds].sort(),
            distance: reference.distance,
          }
        }
      }
      // A reference ambiguity is emitted only when its nearest tied sheets
      // precede every visible body, so it also outranks base.kind=blocked.
      return reference
    }
    if (base.kind === 'ambiguous') {
      if (reference.kind !== 'plane') return base
      if (reference.distance < base.distance - BASE_PLANE_PICK_TIE_EPSILON) return reference
      if (Math.abs(reference.distance - base.distance) <= BASE_PLANE_PICK_TIE_EPSILON) {
        return { kind: 'ambiguous' as const, nodeIds: [...base.nodeIds, reference.nodeId] }
      }
      return base
    }
    if (base.kind === 'plane' && reference.kind === 'plane') {
      if (Math.abs(base.distance - reference.distance) <= BASE_PLANE_PICK_TIE_EPSILON) {
        return { kind: 'ambiguous' as const, nodeIds: [base.nodeId, reference.nodeId].sort() }
      }
      return base.distance < reference.distance ? base : reference
    }
    if (reference.kind === 'plane' && base.kind === 'blocked') {
      return reference.distance < base.distance - BASE_PLANE_PICK_TIE_EPSILON ? reference : base
    }
    if (base.kind === 'plane') return base
    if (reference.kind === 'plane') return reference
    if (base.kind === 'blocked') return base
    if (reference.kind === 'blocked') return reference
    return base.reason === 'no-hit' ? reference : base
  }, [computeUi4Ray, sketchMode.kind])

  /** SKETCH-ON-FACE-FIX: resolve the actual body FACE under a screen point, using the SAME
   *  pickAcrossBodies(...,'face') resolver every other face pick (handleCanvasClick, push/pull,
   *  dress-up, resize-hole) uses -- the shared-resolver law. The base-plane resolver only reports
   *  "a body is nearest" (its 'blocked' kind, which carries no face id); this recovers the id so the
   *  unified New-sketch pick can start a sketch on that face. Returns null when no live, visible body
   *  face is under the point. */
  const resolveWorkbenchFaceHitAt = useCallback(
    (clientX: number, clientY: number): { ownerId: string; faceId: string } | null => {
      const canvas = canvasRef.current
      const runtime = runtimeRef.current
      const pickEngine = pickEngineRef.current
      if (canvas === null || runtime === null || pickEngine === null) return null
      const rect = canvas.getBoundingClientRect()
      const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1
      const ndcY = -(((clientY - rect.top) / rect.height) * 2 - 1)
      const ray = runtime.screenToRay(ndcX, ndcY)
      const selectableBodyIds = liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id))
        .filter((id) => dag.getNode(id)?.hidden !== true)
        .filter((id) => cacheRef.current.has(id))
        .filter((id) => meshesRef.current.get(id)?.mesh.visible === true)
      const hit = pickAcrossBodies(cacheRef.current, pickEngine, selectableBodyIds, ray, 'face')
      if (hit === null || hit.kind !== 'face') return null
      return { ownerId: hit.bodyId, faceId: hit.id }
    },
    [dag],
  )

  const handleBasePlanePickHover = useCallback((event: { clientX: number; clientY: number }): void => {
    const result = resolveSketchPlanePickAt(event.clientX, event.clientY)
    // Recheck the live synchronous owner after resolving. This rejects a
    // queued handler from a render that still captured pick-base-plane.
    if (result === null || !ambientGenesisGlyphsRef.current.basePlanePickActive) return
    if (result.kind === 'plane') {
      const readout = result.nodeId in BASE_PLANE_BY_NODE_ID
        ? basePlanePickReadout(result.nodeId)
        : featureLabel(dag, result.nodeId)
      pickHighlightSelectionRef.current.setHover(null)
      setPickHoverInfo(null)
      setBasePlanePickFaceHover(false)
      setHoveredBasePlaneNodeId(result.nodeId)
      setPlanePickStatus(readout)
      // Contextual-feedback rule: name the armed-for-selection plane in the console, ONCE per
      // hover-target change (ref-dedup'd), never once per pointermove frame.
      if (lastHoverPlaneConsoleRef.current !== result.nodeId) {
        lastHoverPlaneConsoleRef.current = result.nodeId
        useCamStore.getState().addConsoleEvent({
          severity: 'info',
          source: 'workbench',
          message: workbenchText(planeTargetArmed() ? 'SolidsWorkbenchPage.armedForSelectionClickToPlaceItOn' : 'SolidsWorkbenchPage.armedForSelectionClickToStartTheSketchOn', { readout: String(readout) }),
        })
      }
      return
    }
    if (result.kind === 'blocked') {
      // SKETCH-ON-FACE-FIX: a body face is under the cursor. In the unified pick this is a VALID
      // target, not a refusal -- highlight the face, name it in the hint bar + console, and let the
      // click start a sketch on it.
      const face = resolveWorkbenchFaceHitAt(event.clientX, event.clientY)
      if (face !== null) {
        const ownerLabel = featureLabel(dag, face.ownerId)
        setHoveredBasePlaneNodeId(null)
        setBasePlanePickFaceHover(true)
        pickHighlightSelectionRef.current.setHover(face.faceId)
        setPickHoverInfo({ kind: 'face', id: face.faceId, ownerId: face.ownerId })
        setPlanePickStatus(workbenchText(planeTargetArmed() ? 'SolidsWorkbenchPage.faceOnClickToPlaceIt' : 'SolidsWorkbenchPage.faceOnClickToSketchOnIt', { faceLabel: faceDisplayWords(map.snapshotOf(face.faceId)), ownerLabel: String(ownerLabel) }))
        const key = `face:${face.faceId}`
        if (lastHoverPlaneConsoleRef.current !== key) {
          lastHoverPlaneConsoleRef.current = key
          useCamStore.getState().addConsoleEvent({
            severity: 'info',
            source: 'workbench',
            message: workbenchText(planeTargetArmed() ? 'SolidsWorkbenchPage.armedForSelectionFaceOnClickToPlaceIt' : 'SolidsWorkbenchPage.armedForSelectionFaceOnClickToSketchOn', { faceLabel: faceDisplayWords(map.snapshotOf(face.faceId)), ownerLabel: String(ownerLabel) }),
          })
        }
        return
      }
    }
    lastHoverPlaneConsoleRef.current = null
    pickHighlightSelectionRef.current.setHover(null)
    setPickHoverInfo(null)
    setBasePlanePickFaceHover(false)
    setHoveredBasePlaneNodeId(null)
    setPlanePickStatus(
      result.kind === 'ambiguous'
        ? workbenchText('SolidsWorkbenchPage.multiplePlanesUnderCursorOrbitForAClearPick')
        : result.kind === 'blocked'
          ? workbenchText('SolidsWorkbenchPage.aBodyBlocksThatPlaneOrbitForAClear')
          : result.reason === 'no-hit'
            ? null
            : workbenchText('SolidsWorkbenchPage.cannotPickAPlaneFromTheCurrentViewRay'),
    )
  }, [resolveSketchPlanePickAt, resolveWorkbenchFaceHitAt, dag])

  /** WO UI-13B: syncs every currently-live body into the bridge session the
   *  instant a UI-4 tool is armed (covers the common "build bodies first,
   *  THEN open Measure/Appearance" flow -- paintFeatureBody's own bridge
   *  sync above only fires for bodies painted WHILE a tool is already
   *  active). Runs once per activation, not per body-count change. */
  useEffect(() => {
    if (activeUi4Tool === 'none') return
    const bridge = bridgeSessionRef.current
    if (bridge === null) return
    let cancelled = false
    void (async () => {
      for (const featureId of bodyFeatureIds(dag)) {
        const handle = bodyHandlesRef.current.get(featureId)
        if (handle === undefined) continue
        bridge.adoptBody(featureId, handle, featureId)
        await bridge.tessellateProgressive(featureId).catch(() => undefined)
        if (cancelled) return
      }
      bumpUi4Repaint()
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeUi4Tool])
  return {
    extrudeEndTargetEligibility, extrudeEndSelectionFromHit, handleExtrudeEndTargetPickHover,
    handleExtrudeEndTargetPick, handleExtrudeEndTargetTreePick, handleDefeaturePickHover, handleDefeaturePick,
    resolveProfilePick, handleProfilePickClick, handleProfilePickHover, finishProfilePick, handlePickHover, handleIdleDesignHover,
    resolveSketchPlanePickAt, resolveWorkbenchFaceHitAt, handleBasePlanePickHover,
  }
}
