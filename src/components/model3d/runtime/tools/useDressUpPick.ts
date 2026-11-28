import { isTextEntry } from '../../../../ui2/shell/undoKeys'
// WO-3300 (UI M2 W2-7a): dress-up and resize hole picks, push/pull cancel.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import type { BodyHandle, FeatureVerdict, Vec3 } from '../../../../geom/geom-service'
import { selectionFromResult } from '../../../../lib/geometry/partFeatureBinding'
import { isTypingTarget } from '../../../../lib/sketch/tools/shortcuts'
import { pickAcrossBodies, featureAnchorFromMesh, syncBodyEdgeOverlayGeometry } from '../../../../viewport3d'
import { liveBodyFeatureIds, lineageIdOf, bodyFeatureIds } from '../../bodyLineage'
import { computeHoleSnapCandidates } from '../../dialogs/HoleDialog'
import { resizeHoleTargetOnFace, type ResizeHoleListRow, resizeHoleTargetByKey } from '../../dialogs/ResizeHoleDialog'
import { editableImportedFillet, editableImportedChamfer, importedChamferDistance, dressUpDeadClickLine } from '../../dressUpDeadClick'
import { resolveBasePlanePick } from '../../workbench/basePlanePick'
import { dressUpEntityKind, dressUpOwnsDialog, pickedHoleStep, holeDepthSelection } from '../pickModes'
import { type PushPullMounted, type PushPullMode, pushPullGestureFailureReason } from '../previewTypes'
import type { WorkbenchScope19 } from '../scope'
import { draftFaceFrameFromMesh } from '../workbenchBasics'
import { useCallback, useEffect } from 'react'
import * as THREE from 'three'

export function useDressUpPick(scope: Pick<WorkbenchScope19, 'activeUi4Tool' | 'ambientGenesisGlyphsRef' | 'beginPushPullGestureEnd' | 'beginResizeHoleSelection' | 'bodyHandlesRef' | 'bumpUi4Repaint' | 'cacheRef' | 'cancelBasePlanePick' | 'cancelResizeHoleSelection' | 'canvasRef' | 'clientRef' | 'dag' | 'dagVersion' | 'dialog' | 'dressUpPickMode' | 'finishResizeHoleInteraction' | 'meshesRef' | 'nPickArmed' | 'notify' | 'pickEngineRef' | 'pickHighlightSelectionRef' | 'pristineGeometryRef' | 'pushPullActiveGestureRef' | 'pushPullEndingRef' | 'pushPullMode' | 'renderedPickBodies' | 'resizeHoleFeatureSelectionRef' | 'resizeHolePickMode' | 'resizeHoleResultsRef' | 'resizeHoleVerdictsDagVersionRef' | 'runtimeRef' | 'setDialog' | 'setDressUpPickMode' | 'setNPickArmed' | 'setPushPullMode' | 'setPushPullRefusal' | 'setUi4RepaintTick' | 'sketchMode' | 'skipNextDressUpSelectionClearRef' | 'suspended' | 'workbenchPickThresholds'>) {
  const {
    activeUi4Tool, ambientGenesisGlyphsRef, beginPushPullGestureEnd, beginResizeHoleSelection, bodyHandlesRef,
    bumpUi4Repaint, cacheRef, cancelBasePlanePick, cancelResizeHoleSelection, canvasRef, clientRef, dag,
    dagVersion, dialog, dressUpPickMode, finishResizeHoleInteraction, meshesRef, nPickArmed, notify,
    pickEngineRef, pickHighlightSelectionRef, pristineGeometryRef, pushPullActiveGestureRef, pushPullEndingRef,
    pushPullMode, renderedPickBodies, resizeHoleFeatureSelectionRef, resizeHolePickMode, resizeHoleResultsRef,
    resizeHoleVerdictsDagVersionRef, runtimeRef, setDialog, setDressUpPickMode, setNPickArmed, setPushPullMode,
    setPushPullRefusal, setUi4RepaintTick, sketchMode, skipNextDressUpSelectionClearRef, suspended,
    workbenchPickThresholds
  } = scope
  // Audit A1/A2 (11-03): another tool took the panel (Extrude over an open Fillet, say). Its pick
  // ends with it: left armed, it held every dress-up tool disabled and kept its line in the footer.
  useEffect(() => {
    if (dressUpPickMode.kind === 'none' || dressUpOwnsDialog(dressUpPickMode.feature, dialog.kind)) return
    pickHighlightSelectionRef.current.clearSelection()
    pickHighlightSelectionRef.current.setHover(null)
    bumpUi4Repaint()
    setDressUpPickMode({ kind: 'none' })
  }, [dialog.kind, dressUpPickMode, pickHighlightSelectionRef, bumpUi4Repaint, setDressUpPickMode])

  /** WO UI-13A (INT-5 gate-premise catch): the fillet/chamfer/shell/draft/
   *  hole toolbar toggles' canvas click handler -- same ray-resolution shape
   *  as handlePushPullPick above, but picks 'edge' or 'face' per
   *  dressUpEntityKind(feature) and ACCUMULATES ids across repeated clicks
   *  (toggle: clicking an already-picked id removes it) instead of
   *  single-shot mounting. 'hole' is the one exception -- one face pick is
   *  enough, so it opens HoleDialog immediately (mirroring the derived-
   *  normal computation handlePushPullPick already does, reused verbatim
   *  since HoleDialog needs the same face-normal frame push/pull does). A
   *  miss, or a pick on a DIFFERENT body than the one already armed, is a
   *  silent no-op (never strands the user -- they can just try again),
   *  exactly like handlePushPullPick's own miss branch. */
  const handleDressUpPick = useCallback(
    (event: { clientX: number; clientY: number }): void => {
      if (dressUpPickMode.kind === 'none') return
      const canvas = canvasRef.current
      const runtime = runtimeRef.current
      const pickEngine = pickEngineRef.current
      if (canvas === null || runtime === null || pickEngine === null) return
      const rect = canvas.getBoundingClientRect()
      const ndcX = ((event.clientX - rect.left) / rect.width) * 2 - 1
      const ndcY = -(((event.clientY - rect.top) / rect.height) * 2 - 1)
      const ray = runtime.screenToRay(ndcX, ndcY)
      const feature = dressUpPickMode.feature
      const entityKind = dressUpEntityKind(feature)
      // Same candidates as the hover route: an armed CREATE keeps its owner even
      // while the first preview hides the owner's mesh (WO-2077 audit 3).
      const armedOwnerId = dressUpPickMode.kind === 'armed' ? dressUpPickMode.ownerId : null
      const candidateBodyIds = dressUpPickMode.kind === 'armed' && dressUpPickMode.editFeatureId !== undefined
        ? [dressUpPickMode.ownerId]
        : armedOwnerId !== null
        ? liveBodyFeatureIds(dag, (id) => id === armedOwnerId)
        : liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id) && meshesRef.current.get(id)?.mesh.visible === true)

      const hit = pickAcrossBodies(
        cacheRef.current,
        pickEngine,
        candidateBodyIds,
        ray,
        entityKind,
        workbenchPickThresholds(ray, entityKind),
        renderedPickBodies(),
      )
      if (hit === null) {
        // WO-2078 audit fix: ordinary authored fillets keep the established
        // synchronous edge-pick path above. Only an edge miss probes whether
        // the click landed on a recognized imported fillet FACE.
        // WO-2761: a Fillet or Chamfer face click that opens nothing says why
        // on the console (one line) instead of doing nothing silently.
        if ((feature !== 'fillet' && feature !== 'chamfer') || dressUpPickMode.kind !== 'arm') return
        const faceHit = pickAcrossBodies(
          cacheRef.current,
          pickEngine,
          candidateBodyIds,
          ray,
          'face',
          workbenchPickThresholds(ray, 'face'),
          renderedPickBodies(),
        )
        const client = clientRef.current
        let body: BodyHandle | undefined
        if (faceHit !== null) {
          for (const id of candidateBodyIds) {
            if (id !== faceHit.bodyId) continue
            const handle = bodyHandlesRef.current.get(id)
            body = handle
            break
          }
        }
        if (faceHit !== null && faceHit.kind === 'face' && client !== null && body !== undefined) {
          const pickedBody = body
          // A recognition failure still answers the click: with no verdicts the
          // line names the face and the next step.
          void client.recognizeFeatures(pickedBody).catch((): FeatureVerdict[] => []).then(async (verdicts) => {
            const importedFillet = feature === 'fillet' ? editableImportedFillet(verdicts, faceHit.id) : undefined
            // WO-2766: Chamfer changes an imported chamfer chain the same way.
            const importedChamfer = feature === 'chamfer' ? editableImportedChamfer(verdicts, faceHit.id) : undefined
            if (importedChamfer !== undefined) {
              skipNextDressUpSelectionClearRef.current = true
              pickHighlightSelectionRef.current.selectMany(importedChamfer.faceIds)
              pickHighlightSelectionRef.current.setHover(null)
              bumpUi4Repaint()
              setDressUpPickMode({ kind: 'none' })
              setDialog({
                kind: 'chamfer',
                mode: 'imported-edit',
                ownerId: faceHit.bodyId,
                featureKey: importedChamfer.featureKey,
                faceId: faceHit.id,
                currentDistance: importedChamferDistance(importedChamfer) ?? Number(importedChamfer.params.distance),
              })
              return
            }
            if (importedFillet === undefined) {
              const surface = await client.classifyFace(pickedBody, faceHit.id).catch(() => null)
              notify('warning', dressUpDeadClickLine(feature, surface, verdicts, faceHit.id))
              return
            }
            skipNextDressUpSelectionClearRef.current = true
            pickHighlightSelectionRef.current.selectMany(importedFillet.faceIds)
            pickHighlightSelectionRef.current.setHover(null)
            bumpUi4Repaint()
            setDressUpPickMode({ kind: 'none' })
            setDialog({
              kind: 'fillet',
              mode: 'imported-edit',
              ownerId: faceHit.bodyId,
              featureKey: importedFillet.featureKey,
              faceId: faceHit.id,
              currentRadius: Number(importedFillet.params.radius),
            })
          }).catch(() => undefined)
        }
        return
      }
      const hitId = hit.id as string
      const pickedDraftFrame =
        feature === 'draft'
          ? draftFaceFrameFromMesh(meshesRef.current.get(hit.bodyId), ray, hit.point)
          : undefined

      if (feature === 'hole') {
        let normal = { x: 0, y: 0, z: 1 }
        const meshPair = meshesRef.current.get(hit.bodyId)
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
        setDialog({
          kind: 'hole',
          mode: 'create',
          ownerId: hit.bodyId,
          faceId: hitId,
          origin: hit.point,
          normal,
          snapCandidates: computeHoleSnapCandidates(dag, hit.bodyId, hitId),
          selectedSnapId: '',
          hoveredSnapId: null,
        })
        setDressUpPickMode({ kind: 'none' })
        return
      }

      if (dressUpPickMode.kind === 'arm') {
        // WO UI-15 (B3.1): the first pick of a session -- `ids` starts as exactly [hitId], so the
        // highlight selection (guaranteed empty entering 'arm', cleared by the dressUpPickMode.kind
        // === 'none' effect above) mirrors that with a plain add, not a toggle.
        pickHighlightSelectionRef.current.addToSelection(hitId)
        setDressUpPickMode({
          kind: 'armed',
          feature,
          ownerId: hit.bodyId,
          ids: [hitId],
          ...(feature === 'draft' ? { draftStep: 'neutral' as const } : {}),
          ...(pickedDraftFrame === undefined ? {} : { draftFaceFrames: { [hitId]: pickedDraftFrame } }),
        })
        return
      }
      if (hit.bodyId !== dressUpPickMode.ownerId) return
      if (feature === 'draft' && dressUpPickMode.draftStep === 'neutral') {
        pickHighlightSelectionRef.current.clearSelection()
        pickHighlightSelectionRef.current.addToSelection(hitId)
        setDressUpPickMode({
          kind: 'armed',
          feature: 'draft',
          ownerId: hit.bodyId,
          ids: [hitId],
          draftStep: 'neutral',
          ...(pickedDraftFrame === undefined ? {} : { draftFaceFrames: { [hitId]: pickedDraftFrame } }),
        })
        return
      }
      if (feature === 'draft' && dressUpPickMode.ids[0] === hitId) return
      const removing = dressUpPickMode.ids.includes(hitId)
      const ids = removing ? dressUpPickMode.ids.filter((i) => i !== hitId) : [...dressUpPickMode.ids, hitId]
      const draftFaceFrames = { ...(dressUpPickMode.draftFaceFrames ?? {}) }
      if (removing) delete draftFaceFrames[hitId]
      else if (pickedDraftFrame !== undefined) draftFaceFrames[hitId] = pickedDraftFrame
      // WO UI-15 (B3.1): toggleSelection mirrors the `ids` array's own add/remove logic above
      // exactly (both key off the SAME `dressUpPickMode.ids.includes(hitId)` test), so the
      // persistent selected highlight and the accumulated-picks list can never drift apart.
      pickHighlightSelectionRef.current.toggleSelection(hitId)
      setDressUpPickMode({
        kind: 'armed',
        feature,
        ownerId: dressUpPickMode.ownerId,
        ids,
        ...(dressUpPickMode.editFeatureId === undefined
          ? {}
          : {
              editFeatureId: dressUpPickMode.editFeatureId,
              presentationSourceId: dressUpPickMode.presentationSourceId,
            }),
        ...(feature === 'draft' ? { draftStep: 'faces' as const } : {}),
        ...(Object.keys(draftFaceFrames).length === 0 ? {} : { draftFaceFrames }),
      })
    },
    [bumpUi4Repaint, dressUpPickMode, dag, workbenchPickThresholds, renderedPickBodies, notify],
  )

  /** WO UI-58: resize-hole's canvas click. Per P5 (no owner lock), candidates
   *  are drawn from EVERY live body on EVERY click, never narrowed to a
   *  previously-armed owner the way handleDressUpPick's own branch narrows.
   *  A hit that does not match an eligible verdict in resizeHoleVerdictsRef
   *  (a miss, or a face on a non-hole/refused feature) is a silent no-op --
   *  same "they can just try again" contract every other pick mode's own
   *  miss branch uses -- whether nothing is armed yet or a DIFFERENT hole is
   *  already selected (an ineligible click never dismisses the open entry).
   *  A match on a NEW hole (or the currently-selected one again) replaces
   *  the persistent selection and (re)anchors the value entry -- "clicking a
   *  DIFFERENT eligible hole re-anchors the entry to that hole" per the WO's
   *  own Design. */
  const resizeHoleField = resizeHolePickMode.kind === 'none' ? undefined : resizeHolePickMode.field
  const handleResizeHolePick = useCallback(
    (event: { clientX: number; clientY: number }): void => {
      if (resizeHolePickMode.kind === 'none') return
      // WO UI-58-R1 (blocker): refuse the read while the verdict cache is
      // stale for the CURRENT dagVersion -- same version gate as the hover
      // branch above; a click during an in-flight refresh is a no-op, same
      // "try again" contract a miss already uses, never a stale-diameter
      // selection.
      if (resizeHoleVerdictsDagVersionRef.current !== dagVersion) return
      const canvas = canvasRef.current
      const runtime = runtimeRef.current
      const pickEngine = pickEngineRef.current
      if (canvas === null || runtime === null || pickEngine === null) return
      const rect = canvas.getBoundingClientRect()
      const ndcX = ((event.clientX - rect.left) / rect.width) * 2 - 1
      const ndcY = -(((event.clientY - rect.top) / rect.height) * 2 - 1)
      const ray = runtime.screenToRay(ndcX, ndcY)
      const hit = pickAcrossBodies(cacheRef.current, pickEngine, liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id)), ray, 'face')
      if (hit === null || hit.kind !== 'face') return
      // SR-2: cache is keyed by lineageId -- translate the hit body's raw leaf id.
      // WO-3202: the target is read off the shared result for that body.
      const result = resizeHoleResultsRef.current.get(lineageIdOf(dag, bodyFeatureIds(dag), hit.bodyId))
      const target = result !== undefined ? resizeHoleTargetOnFace(result, hit.id) : undefined
      if (result === undefined || target === undefined) return
      const matched = target.verdict
      // WO-2762: a pick on the counterbore wall edits that step, not the pilot.
      const { step, diameter } = resizeHoleField === 'move' ? { step: undefined, diameter: matched.params.diameter } : pickedHoleStep(matched, hit.id)
      if (typeof diameter !== 'number' || !Number.isFinite(diameter) || diameter <= 0) return
      resizeHoleFeatureSelectionRef.current = selectionFromResult('resize-hole', result, matched, hit.id)
      pickHighlightSelectionRef.current.selectMany(matched.faceIds)
      beginResizeHoleSelection({
        ownerId: hit.bodyId,
        featureKey: matched.featureKey,
        faceIds: matched.faceIds,
        currentDiameter: diameter,
        anchorPoint: hit.point,
        ...holeDepthSelection(matched, resizeHoleField, step),
        ...(step !== undefined ? { step } : {}),
      })
    },
    [resizeHolePickMode.kind, resizeHoleField, dag, dagVersion, beginResizeHoleSelection],
  )

  /** One fail-closed exit for the whole armed resize-hole session -- Escape,
   *  the toolbar re-click toggle, and tool switching all funnel here.
   *  Deselecting one hole while staying armed (Escape/Cancel on the entry
   *  itself, or a different-hole re-anchor) does NOT call this -- only a
   *  full disarm does, matching push-pull's own arm/mounted -> none exit. */
  const handleResizeHoleCancel = useCallback((): void => {
    finishResizeHoleInteraction()
  }, [finishResizeHoleInteraction])

  useEffect(() => {
    if (resizeHolePickMode.kind === 'none') return
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented || isTextEntry(event.target)) return
      // An open anchored entry (armed with a selected hole) owns Escape
      // first -- it drops back to 'arm' (deselect, stay armed), not a full
      // disarm; a SECOND Escape (now kind==='arm') is what this effect's own
      // re-fire (new deps) then catches and fully disarms.
      if (resizeHolePickMode.kind === 'armed') {
        cancelResizeHoleSelection()
        return
      }
      handleResizeHoleCancel()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [resizeHolePickMode.kind, cancelResizeHoleSelection, handleResizeHoleCancel])

  /** WO UI-58 (Design: "New data-testids follow existing conventions"):
   *  the supplement-list affordance. Opens the demoted ResizeHoleDialog
   *  picker over EVERY live body's already-cached verdicts (no second
   *  recognizeFeatures call -- resizeHoleVerdictsRef is already warm by the
   *  time this is reachable, since arming is what populates it). */
  const openResizeHoleSupplementList = useCallback((): void => {
    setDialog({ kind: 'resize-hole' })
  }, [setDialog])

  /** A supplement-list row click is a click-select -- identical effect to
   *  clicking the same hole in the viewport (WO UI-58 Design: "selecting
   *  from it behaves as a click-select"), never a second apply path. The
   *  row DTO carries no faceIds (ResizeHoleListRow stays a thin display
   *  shape); re-resolve them from the SAME cache the row was built from. */
  const handleResizeHoleListSelect = useCallback((row: ResizeHoleListRow): void => {
    // WO UI-58-R1 (blocker): same version-gated refusal as the viewport
    // hover/click branches -- the list itself is only reachable once the
    // cache is warm, but a row click landing on the exact tick the fetch
    // effect just invalidated it (dagVersion moved while the list was open)
    // must not resolve against the about-to-be-replaced map.
    if (resizeHoleVerdictsDagVersionRef.current !== dagVersion) return
    // SR-2: cache is keyed by lineageId -- translate the row's raw owner id.
    // WO-3202: the target is read off the shared result for that body.
    const result = resizeHoleResultsRef.current.get(lineageIdOf(dag, bodyFeatureIds(dag), row.ownerId))
    const target = result !== undefined ? resizeHoleTargetByKey(result, row.featureKey) : undefined
    if (result === undefined || target === undefined) return
    const matched = target.verdict
    resizeHoleFeatureSelectionRef.current = selectionFromResult('resize-hole', result, matched, null)
    pickHighlightSelectionRef.current.selectMany(matched.faceIds)
    setDialog({ kind: 'none' })
    // WO UI-58-R1 (minor): no real viewport hit for a list-selected row --
    // anchor at the MATCHED FEATURE's own tessellated faces (featureAnchorFromMesh,
    // the same triFace/faceIds scan faceAreaFromMesh already uses), so the
    // entry lands ON the hole exactly like a viewport click would, even when
    // the hole sits far from the owning body's bounding-box center. Falls
    // back to the body's bbox top-center (the pre-R1 anchor, and
    // SolidsWorkbenchHooks.getBodyTopPoint's own fallback) only if the cache
    // has no matching triangles at all (an unreadable/stale cache), never to
    // the world origin.
    const cached = cacheRef.current.get(row.ownerId)
    let anchorPoint: Vec3 = { x: 0, y: 0, z: 0 }
    const featureAnchor = cached !== undefined ? featureAnchorFromMesh(cached, matched.faceIds) : undefined
    if (featureAnchor !== undefined) {
      anchorPoint = featureAnchor
    } else if (cached !== undefined) {
      cached.geometry.computeBoundingBox()
      const bb = cached.geometry.boundingBox
      if (bb !== null) anchorPoint = { x: (bb.min.x + bb.max.x) / 2, y: (bb.min.y + bb.max.y) / 2, z: bb.max.z }
    }
    beginResizeHoleSelection({
      ownerId: row.ownerId,
      featureKey: matched.featureKey,
      faceIds: matched.faceIds,
      currentDiameter: row.currentDiameter,
      anchorPoint,
      ...holeDepthSelection(matched, resizeHoleField),
    })
  }, [setDialog, dagVersion, beginResizeHoleSelection, resizeHoleField])

  /** WO UI-23 (C3): "N" pick's canvas click -- a single synchronous THREE
   *  raycast (no kernel round-trip; camera orientation only needs a hit
   *  point + face normal, unlike push/pull's classifyFace planarity gate)
   *  against every visible body mesh AND the always-on base-plane glyphs
   *  (their `fill` quad -- see genesisGlyphs.ts -- is a real raycastable
   *  Mesh), so "N" then a plane-glyph click orients normal to XY/XZ/YZ same
   *  as clicking a body face. A miss is a silent no-op (mirrors
   *  handlePushPullPick/handleDressUpPick's own miss branch) -- the mode
   *  stays armed so the user can just try again; only a SUCCESSFUL pick
   *  disarms it (one-shot) or Escape (see the dedicated keydown effect). */
  const handleNormalToFacePick = useCallback(
    (event: { clientX: number; clientY: number }): void => {
      if (!nPickArmed) return
      const canvas = canvasRef.current
      const runtime = runtimeRef.current
      if (canvas === null || runtime === null) return
      const rect = canvas.getBoundingClientRect()
      const ndcX = ((event.clientX - rect.left) / rect.width) * 2 - 1
      const ndcY = -(((event.clientY - rect.top) / rect.height) * 2 - 1)
      const ray = runtime.screenToRay(ndcX, ndcY)
      const visibleBodyMeshes = Array.from(meshesRef.current.values(), (pair) => pair.mesh).filter((mesh) => mesh.visible)
      const hit = resolveBasePlanePick(ray, ambientGenesisGlyphsRef.current, visibleBodyMeshes)
      if (hit.kind !== 'plane' && hit.kind !== 'blocked') return // miss/ambiguous: stay armed
      runtime.orientNormalToPoint(
        hit.point,
        hit.normal,
        20,
      )
      setNPickArmed(false)
    },
    [nPickArmed],
  )

  useEffect(() => {
    if (sketchMode.kind !== 'pick-base-plane') return
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented && !isTextEntry(event.target) && ambientGenesisGlyphsRef.current.basePlanePickActive) {
        cancelBasePlanePick()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [sketchMode.kind, cancelBasePlanePick])

  // Defense in depth for non-rail callers: if another interaction becomes
  // live while the picker owns the canvas, route that switch through the
  // same retirement path and let the new transaction win.
  useEffect(() => {
    if (!ambientGenesisGlyphsRef.current.basePlanePickActive) return
    if (
      pushPullMode.kind !== 'none' ||
      dressUpPickMode.kind !== 'none' ||
      nPickArmed ||
      activeUi4Tool !== 'none' ||
      dialog.kind !== 'none'
    ) {
      cancelBasePlanePick()
    }
  }, [pushPullMode.kind, dressUpPickMode.kind, nPickArmed, activeUi4Tool, dialog.kind, cancelBasePlanePick])

  useEffect(() => () => {
    cancelBasePlanePick()
  }, [cancelBasePlanePick])

  // WO UI-23 (C3) + UI-23-R1 (audit finding 2, "N-mode orphan arming"): arm
  // on a bare "N" keydown -- refuses (no-op) while ANY other pick mode OR
  // tool is already active (mutual exclusion with push/pull, dress-up,
  // sketch pick-face, a UI-4 tool (Measure/Appearance), or an open dialog
  // (Sweep/Loft/Boolean/Fillet.../Hole -- every one of these is a
  // conceptually distinct "tool" the audit's "two conceptual tools active"
  // finding applies to just as much as Measure/Appearance)) or while focus
  // is in a text field (so typing "N" into a numeric/name input never
  // hijacks it). Modifier-held presses (Ctrl/Alt/Meta+N, browser/OS
  // shortcuts) are ignored, not armed.
  //
  // WO INT-18 (F-6 residual, INT-15's disclosed symmetric part-host leak):
  // DISARM this window listener while the Part host is suspended. Its prior
  // guard only checked sibling tool sub-modes (all of which disarmActiveTool
  // already clears on suspend, :4122), never `suspended` itself, so a bare N
  // press with every sub-mode at rest could still arm nPickArmed while the
  // CAM workspace is the one visibly active. Gated at the effect
  // (detach-on-suspend, the INT-15/F-2 idiom applied to this host's own
  // `suspended` signal, :4076) rather than an event-time flag: when
  // suspended the listener is not attached at all; resuming re-runs the
  // effect and re-arms it.
  useEffect(() => {
    if (suspended) return
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'n' && event.key !== 'N') return
      if (event.ctrlKey || event.altKey || event.metaKey) return
      if (isTypingTarget(event.target)) return
      if (
        pushPullMode.kind !== 'none' ||
        dressUpPickMode.kind !== 'none' ||
        sketchMode.kind !== 'none' ||
        activeUi4Tool !== 'none' ||
        dialog.kind !== 'none'
      ) return
      setNPickArmed(true)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [suspended, pushPullMode.kind, dressUpPickMode.kind, sketchMode.kind, activeUi4Tool, dialog.kind])

  // WO UI-23 (C3): Escape cancels -- same per-mode-gated keydown-effect
  // template handlePushPullCancel's own effect uses (:3404 above): installed
  // ONLY while armed, removed the instant it isn't (covers both a successful
  // pick and every OTHER cancel path below, since all of them flip
  // nPickArmed back to false and this effect's cleanup runs on that
  // dependency change).
  useEffect(() => {
    if (!nPickArmed) return
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented && !isTextEntry(event.target)) setNPickArmed(false)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [nPickArmed])

  // WO UI-23 (C3) + UI-23-R1 (audit finding 2): mutual exclusion, the OTHER
  // direction -- if a different pick mode OR tool arms WHILE "N" is already
  // armed (e.g. clicking a dress-up toolbar toggle, a Measure/Appearance
  // toggle, or opening any dialog), disarm "N" rather than leaving two modes
  // conceptually live (the canvas onClick chain below only dispatches to ONE
  // branch per click, so this prevents "N" from silently reading
  // stale-armed after losing that race). This is DEFENSE IN DEPTH alongside
  // the arm guard above (which already refuses to arm N while any of these
  // are active) -- it also covers a tool/dialog activating AFTER N is
  // already armed, the exact "tool switch while N-armed" gap the audit
  // named (activeUi4Tool was previously omitted here entirely).
  useEffect(() => {
    if (
      pushPullMode.kind !== 'none' ||
      dressUpPickMode.kind !== 'none' ||
      sketchMode.kind !== 'none' ||
      activeUi4Tool !== 'none' ||
      dialog.kind !== 'none'
    ) {
      setNPickArmed(false)
    }
  }, [pushPullMode.kind, dressUpPickMode.kind, sketchMode.kind, activeUi4Tool, dialog.kind])

  /** WO UI-5 (mission #2): abort the current push/pull gesture -- disposes
   *  any uncommitted preview handle and restores the pre-drag presentation by
   *  re-tessellating the STILL-COMMITTED `restoreHandle` (untouched by preview
   *  calls, and for an edit possibly a downstream live body) through the SAME
   *  paintFeatureBody chain a normal regen paint uses. editFeature is
   *  deterministic (editfeature.test.ts's #fo-determinism/#hd-determinism/
   *  #pd-determinism), so the re-tessellated buffers are byte-identical to
   *  whatever was on screen before the gesture started -- satisfying
   *  acceptance #2's "cancel restores the original mesh geometry (buffer
   *  identity or hash)" via hash equality even though this allocates a new
   *  BufferGeometry object rather than reusing the disposed old one. */
  /** WO UI-14A-R2: the async TAIL of a gesture end -- restore the pre-drag
   *  mesh, dispose the stolen preview handle, drop back to idle. Split out of
   *  handlePushPullCancel so handlePushPullCommit's refusal/no-op paths can
   *  reuse the restore WITHOUT re-entering the generation bump + lock acquire
   *  that its own synchronous prefix already performed (that re-entry, via
   *  `await handlePushPullCancel()`, is exactly the post-await increment the
   *  UI-14A-R1 audit reproduced). Callers must hold pushPullEndingRef and own
   *  `preview`; this function bumps nothing and takes nothing. */
  const restoreRetainedPushPullPresentation = useCallback((mode: PushPullMounted): void => {
    const cached = cacheRef.current.restoreRetained(mode.presentation)
    const pair = meshesRef.current.get(mode.previewFeatureId)
    const runtime = runtimeRef.current
    if (pair !== undefined) {
      pair.mesh.geometry = cached.geometry
      syncBodyEdgeOverlayGeometry(pair.edgeLines, cached.edgeGeometry)
      runtime?.syncSectionGeometry(pair.mesh)
    }
    if (mode.pristine === undefined) pristineGeometryRef.current.delete(mode.previewFeatureId)
    else pristineGeometryRef.current.set(mode.previewFeatureId, mode.pristine)
    runtime?.requestRender()
    setUi4RepaintTick((tick) => tick + 1)
  }, [])

  const restorePushPullBase = useCallback(
    async (mode: PushPullMode, preview: BodyHandle | null): Promise<void> => {
      const client = clientRef.current
      if (mode.kind === 'mounted') {
        // UI-14A-R3 audit major: the base repaint can REJECT, and this function
        // owns `preview` -- without the finally the throw skips the dispose,
        // the only reference to the native body is dropped, and the kernel
        // handle leaks with the preview geometry still on screen. try/finally
        // disposes on BOTH outcomes without masking the original paint error.
        try {
          restoreRetainedPushPullPresentation(mode)
        } finally {
          if (preview !== null && client !== null) await client.dispose(preview).catch(() => undefined)
        }
      }
      setPushPullMode({ kind: 'none' })
      setPushPullRefusal(null)
    },
    [restoreRetainedPushPullPresentation],
  )

  /** Candidate refusal restores the committed presentation but keeps the tool
   * armed so the exact downstream diagnostic remains visible and actionable. */
  const restorePushPullRefusal = useCallback(
    async (mode: PushPullMounted, message: string): Promise<void> => {
      restoreRetainedPushPullPresentation(mode)
      setPushPullMode({ kind: 'arm' })
      setPushPullRefusal(message)
    },
    [restoreRetainedPushPullPresentation],
  )

  const handlePushPullCancel = useCallback(async (): Promise<void> => {
    const mode = pushPullMode
    // WO UI-14A-R3 (tail path (c)): this closure belongs to the render that
    // mounted `mode`. In the cleanup tail of a COMMIT, that render's Escape
    // listener and Cancel button are both still installed, and the lock is
    // already free -- so without this check a queued Escape would bump the
    // generation and repaint `mode.baseHandle` (the pre-gesture body) straight
    // over the freshly committed one. An 'arm'-mode cancel carries no token
    // (no gesture was ever mounted) and is always the live disarm.
    if (mode.kind === 'mounted' && mode.gesture !== pushPullActiveGestureRef.current) return
    // WO UI-14A-R2: synchronous prefix -- take the single-flight lock and bump
    // the generation together, before any await. A cancel that arrives while a
    // commit (or another cancel) is already ending this gesture is REFUSED:
    // that in-flight end owns the restore and the preview handle.
    const begun = beginPushPullGestureEnd()
    if (begun === null) return
    try {
      await restorePushPullBase(mode, begun.preview)
    } catch (err) {
      // WO UI-14A-R3 (audit finding 3): see pushPullGestureFailureReason.
      // restorePushPullBase's paintFeatureBody can reject (a disposed base
      // handle, a kernel failure); without this the mode would stay 'mounted'
      // while the finally below retires its token, leaving an inert gizmo.
      // Nothing further to restore -- the restore is what failed.
      setPushPullMode({ kind: 'none' })
      setPushPullRefusal(pushPullGestureFailureReason(err))
    } finally {
      // WO UI-14A-R3: retire the token and release the lock in ONE synchronous
      // step -- the handoff described at pushPullActiveGestureRef. Ordering
      // between these two lines is irrelevant (nothing can run between them);
      // what matters is that both precede every queued callback.
      pushPullActiveGestureRef.current = null
      pushPullEndingRef.current = false
    }
  }, [pushPullMode, beginPushPullGestureEnd, restorePushPullBase])
  return {
    handleDressUpPick, resizeHoleField, handleResizeHolePick, handleResizeHoleCancel,
    openResizeHoleSupplementList, handleResizeHoleListSelect, handleNormalToFacePick,
    restoreRetainedPushPullPresentation, restorePushPullBase, restorePushPullRefusal, handlePushPullCancel,
  }
}
