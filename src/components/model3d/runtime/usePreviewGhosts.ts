// WO-3300 (UI M2 W2-7a): preview ghosts and edit picks of the dress-up tools.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { rendererDpr } from '../../../lib/ui/zoomDpr'
import { modeledBodyEdgesVisibleForMode } from '../../../lib/viewport/displayModes'
import { type PlaneFrame, isDatumPlanePayload, type DatumPlanePayload } from '../../../sketch3d'
import { createCachedBodyInteractionOverlay, disposeInteractionOverlay, setBodyPresentationVisible } from '../../../viewport3d'
import type { ChamferFeaturePayload } from '../dialogs/ChamferDialog'
import type { FilletFeaturePayload } from '../dialogs/FilletDialog'
import type { ShellFeaturePayload } from '../dialogs/ShellDialog'
import { DRAFT_PREVIEW_BODY_ID, DEFEATURE_PREVIEW_BODY_ID, DEFEATURE_PREVIEW_SOURCE_BODY_ID, type FilletEditPickPresentationRestore, FILLET_PREVIEW_BODY_ID, type ChamferEditPickPresentationRestore, CHAMFER_PREVIEW_BODY_ID, type ShellEditPickPresentationRestore, SHELL_PREVIEW_BODY_ID, RESIZE_HOLE_PREVIEW_BODY_ID } from './previewTypes'
import type { WorkbenchScope3 } from './scope'
import { useCallback, useEffect } from 'react'
import * as THREE from 'three'

export function usePreviewGhosts(scope: Pick<WorkbenchScope3, 'bodyHandlesRef' | 'bumpUi4Repaint' | 'chamferPreviewSourceBodyIdRef' | 'draftPreviewSourceBodyIdRef' | 'filletPreviewSourceBodyIdRef' | 'resizeHolePreviewSourceBodyIdRef' | 'shellPreviewSourceBodyIdRef' | 'cacheRef' | 'canvasRef' | 'chamferEditPickPresentationRestoreRef' | 'chamferPreviewGhostRef' | 'chamferPreviewSelectionRestoreRef' | 'dag' | 'defeatureHoverKey' | 'defeaturePreviewFeedback' | 'defeaturePreviewSelectionSourceBodyIdRef' | 'defeatureSelectedKeys' | 'dialog' | 'displayMode' | 'disposeDefeaturePreviewGhost' | 'disposeDraftPreviewGhost' | 'draftPreviewGhostRef' | 'evictStaleBodyMesh' | 'filletEditPickPresentationRestoreRef' | 'filletPreviewGhostRef' | 'filletPreviewSelectionRestoreRef' | 'meshesRef' | 'pickHighlightSelectionRef' | 'resizeHolePreviewGhostRef' | 'resizeHolePreviewPresentedRef' | 'runtimeRef' | 'setDefeatureSourcePresentationVisible' | 'setDressUpPickMode' | 'shellEditPickPresentationRestoreRef' | 'shellPreviewGhostRef' | 'shellPreviewPresentedRef' | 'shellPreviewSelectionRestoreRef' | 'sketchLinesRef' | 'syncDefeaturePreviewGhost' | 'themeColorsRef'>) {
  const {
    bodyHandlesRef, bumpUi4Repaint, chamferPreviewSourceBodyIdRef, draftPreviewSourceBodyIdRef,
    filletPreviewSourceBodyIdRef, resizeHolePreviewSourceBodyIdRef, shellPreviewSourceBodyIdRef, cacheRef, canvasRef, chamferEditPickPresentationRestoreRef,
    chamferPreviewGhostRef, chamferPreviewSelectionRestoreRef, dag, defeatureHoverKey,
    defeaturePreviewFeedback, defeaturePreviewSelectionSourceBodyIdRef, defeatureSelectedKeys, dialog,
    displayMode, disposeDefeaturePreviewGhost, disposeDraftPreviewGhost, draftPreviewGhostRef,
    evictStaleBodyMesh, filletEditPickPresentationRestoreRef, filletPreviewGhostRef,
    filletPreviewSelectionRestoreRef, meshesRef, pickHighlightSelectionRef, resizeHolePreviewGhostRef,
    resizeHolePreviewPresentedRef, runtimeRef, setDefeatureSourcePresentationVisible, setDressUpPickMode,
    shellEditPickPresentationRestoreRef, shellPreviewGhostRef, shellPreviewPresentedRef,
    shellPreviewSelectionRestoreRef, sketchLinesRef, syncDefeaturePreviewGhost, themeColorsRef
  } = scope
  const syncDraftPreviewGhost = useCallback((sourceBodyId: string): void => {
    disposeDraftPreviewGhost()
    const runtime = runtimeRef.current
    const canvas = canvasRef.current
    const cached = cacheRef.current.get(sourceBodyId)
    const sourcePair = meshesRef.current.get(sourceBodyId)
    if (runtime === null || canvas === null || cached === undefined || sourcePair === undefined) return
    const dpr = runtime.getPixelRatio?.() ?? rendererDpr()
    const ghost = createCachedBodyInteractionOverlay({
      body: cached,
      selection: pickHighlightSelectionRef.current,
      resolution: {
        width: Math.max(1, Math.round(canvas.clientWidth * dpr)),
        height: Math.max(1, Math.round(canvas.clientHeight * dpr)),
      },
      clippingPlanes: (sourcePair.mesh.material as THREE.Material).clippingPlanes,
      colors: themeColorsRef.current.interaction,
    })
    if (ghost === null) return
    ghost.traverse((child) => {
      child.renderOrder = 40
      const material = (child as THREE.Mesh).material
      const materials = material === undefined ? [] : (Array.isArray(material) ? material : [material])
      for (const candidate of materials) {
        candidate.depthTest = false
        candidate.depthWrite = false
        candidate.needsUpdate = true
      }
    })
    runtime.addObject(ghost)
    draftPreviewGhostRef.current = ghost
    runtime.requestRender()
  }, [disposeDraftPreviewGhost])

  const restoreDraftPreviewPresentation = useCallback((sourceBodyId: string | null): void => {
    evictStaleBodyMesh(DRAFT_PREVIEW_BODY_ID)
    disposeDraftPreviewGhost()
    if (sourceBodyId !== null) setDefeatureSourcePresentationVisible(sourceBodyId, true)
  }, [disposeDraftPreviewGhost, evictStaleBodyMesh, setDefeatureSourcePresentationVisible])

  const restoreDefeaturePreviewPresentation = useCallback((sourceBodyId: string | null): void => {
    evictStaleBodyMesh(DEFEATURE_PREVIEW_BODY_ID)
    evictStaleBodyMesh(DEFEATURE_PREVIEW_SOURCE_BODY_ID)
    disposeDefeaturePreviewGhost()
    if (sourceBodyId !== null) setDefeatureSourcePresentationVisible(sourceBodyId, true)
  }, [disposeDefeaturePreviewGhost, evictStaleBodyMesh, setDefeatureSourcePresentationVisible])

  const disposeFilletPreviewGhost = useCallback((): void => {
    const ghost = filletPreviewGhostRef.current
    if (ghost === null) return
    runtimeRef.current?.removeObject(ghost)
    disposeInteractionOverlay(ghost)
    filletPreviewGhostRef.current = null
    runtimeRef.current?.requestRender()
  }, [])

  const syncFilletPreviewGhost = useCallback((sourceBodyId: string): void => {
    disposeFilletPreviewGhost()
    const runtime = runtimeRef.current
    const canvas = canvasRef.current
    const cached = cacheRef.current.get(sourceBodyId)
    const sourcePair = meshesRef.current.get(sourceBodyId)
    if (runtime === null || canvas === null || cached === undefined || sourcePair === undefined) return
    const dpr = runtime.getPixelRatio?.() ?? rendererDpr()
    const ghost = createCachedBodyInteractionOverlay({
      body: cached,
      selection: pickHighlightSelectionRef.current,
      resolution: {
        width: Math.max(1, Math.round(canvas.clientWidth * dpr)),
        height: Math.max(1, Math.round(canvas.clientHeight * dpr)),
      },
      clippingPlanes: (sourcePair.mesh.material as THREE.Material).clippingPlanes,
      colors: themeColorsRef.current.interaction,
    })
    if (ghost === null) return
    ghost.traverse((child) => {
      child.renderOrder = 40
      const material = (child as THREE.Mesh).material
      const materials = material === undefined ? [] : (Array.isArray(material) ? material : [material])
      for (const candidate of materials) {
        candidate.depthTest = false
        candidate.depthWrite = false
        candidate.needsUpdate = true
      }
    })
    runtime.addObject(ghost)
    filletPreviewGhostRef.current = ghost
    runtime.requestRender()
  }, [disposeFilletPreviewGhost])

  const showFilletEditPickOwner = useCallback((restore: FilletEditPickPresentationRestore): void => {
    const ownerPair = meshesRef.current.get(restore.ownerId)
    const sourcePair = meshesRef.current.get(restore.presentationSourceId)
    if (ownerPair !== undefined) {
      ownerPair.mesh.visible = true
      ownerPair.edgeLines.visible = modeledBodyEdgesVisibleForMode(displayMode)
      runtimeRef.current?.setSectionableVisible(ownerPair.mesh, true)
    }
    if (sourcePair !== undefined && sourcePair !== ownerPair) {
      setBodyPresentationVisible(sourcePair, false)
      runtimeRef.current?.setSectionableVisible(sourcePair.mesh, false)
    }
    runtimeRef.current?.requestRender()
  }, [displayMode])

  const restoreFilletEditPickPresentation = useCallback((): void => {
    const restore = filletEditPickPresentationRestoreRef.current
    if (restore === null) return
    filletEditPickPresentationRestoreRef.current = null
    const restorePair = (bodyId: string, meshVisible: boolean, edgesVisible: boolean): void => {
      const pair = meshesRef.current.get(bodyId)
      if (pair === undefined) return
      pair.mesh.visible = meshVisible
      pair.edgeLines.visible = edgesVisible
      runtimeRef.current?.setSectionableVisible(pair.mesh, meshVisible)
    }
    restorePair(restore.ownerId, restore.ownerMeshVisible, restore.ownerEdgesVisible)
    if (restore.presentationSourceId !== restore.ownerId) {
      restorePair(restore.presentationSourceId, restore.sourceMeshVisible, restore.sourceEdgesVisible)
    }
    runtimeRef.current?.requestRender()
  }, [])

  const restoreFilletPreviewPresentation = useCallback((sourceBodyId: string | null): void => {
    evictStaleBodyMesh(FILLET_PREVIEW_BODY_ID)
    disposeFilletPreviewGhost()
    const editPickRestore = filletEditPickPresentationRestoreRef.current
    if (editPickRestore !== null) {
      showFilletEditPickOwner(editPickRestore)
    } else if (sourceBodyId !== null) {
      setDefeatureSourcePresentationVisible(sourceBodyId, true)
    }
  }, [disposeFilletPreviewGhost, evictStaleBodyMesh, setDefeatureSourcePresentationVisible, showFilletEditPickOwner])

  const disposeChamferPreviewGhost = useCallback((): void => {
    const ghost = chamferPreviewGhostRef.current
    if (ghost === null) return
    runtimeRef.current?.removeObject(ghost)
    disposeInteractionOverlay(ghost)
    chamferPreviewGhostRef.current = null
    runtimeRef.current?.requestRender()
  }, [])

  const syncChamferPreviewGhost = useCallback((sourceBodyId: string): void => {
    disposeChamferPreviewGhost()
    const runtime = runtimeRef.current
    const canvas = canvasRef.current
    const cached = cacheRef.current.get(sourceBodyId)
    const sourcePair = meshesRef.current.get(sourceBodyId)
    if (runtime === null || canvas === null || cached === undefined || sourcePair === undefined) return
    const dpr = runtime.getPixelRatio?.() ?? rendererDpr()
    const ghost = createCachedBodyInteractionOverlay({
      body: cached,
      selection: pickHighlightSelectionRef.current,
      resolution: {
        width: Math.max(1, Math.round(canvas.clientWidth * dpr)),
        height: Math.max(1, Math.round(canvas.clientHeight * dpr)),
      },
      clippingPlanes: (sourcePair.mesh.material as THREE.Material).clippingPlanes,
      colors: themeColorsRef.current.interaction,
    })
    if (ghost === null) return
    ghost.traverse((child) => {
      child.renderOrder = 40
      const material = (child as THREE.Mesh).material
      const materials = material === undefined ? [] : (Array.isArray(material) ? material : [material])
      for (const candidate of materials) {
        candidate.depthTest = false
        candidate.depthWrite = false
        candidate.needsUpdate = true
      }
    })
    runtime.addObject(ghost)
    chamferPreviewGhostRef.current = ghost
    runtime.requestRender()
  }, [disposeChamferPreviewGhost])

  const showChamferEditPickOwner = useCallback((restore: ChamferEditPickPresentationRestore): void => {
    const ownerPair = meshesRef.current.get(restore.ownerId)
    const sourcePair = meshesRef.current.get(restore.presentationSourceId)
    if (ownerPair !== undefined) {
      ownerPair.mesh.visible = true
      ownerPair.edgeLines.visible = modeledBodyEdgesVisibleForMode(displayMode)
      runtimeRef.current?.setSectionableVisible(ownerPair.mesh, true)
    }
    if (sourcePair !== undefined && sourcePair !== ownerPair) {
      setBodyPresentationVisible(sourcePair, false)
      runtimeRef.current?.setSectionableVisible(sourcePair.mesh, false)
    }
    runtimeRef.current?.requestRender()
  }, [displayMode])

  const restoreChamferEditPickPresentation = useCallback((): void => {
    const restore = chamferEditPickPresentationRestoreRef.current
    if (restore === null) return
    chamferEditPickPresentationRestoreRef.current = null
    const restorePair = (bodyId: string, meshVisible: boolean, edgesVisible: boolean): void => {
      const pair = meshesRef.current.get(bodyId)
      if (pair === undefined) return
      pair.mesh.visible = meshVisible
      pair.edgeLines.visible = edgesVisible
      runtimeRef.current?.setSectionableVisible(pair.mesh, meshVisible)
    }
    restorePair(restore.ownerId, restore.ownerMeshVisible, restore.ownerEdgesVisible)
    if (restore.presentationSourceId !== restore.ownerId) {
      restorePair(restore.presentationSourceId, restore.sourceMeshVisible, restore.sourceEdgesVisible)
    }
    runtimeRef.current?.requestRender()
  }, [])

  const restoreChamferPreviewPresentation = useCallback((sourceBodyId: string | null): void => {
    evictStaleBodyMesh(CHAMFER_PREVIEW_BODY_ID)
    disposeChamferPreviewGhost()
    const editPickRestore = chamferEditPickPresentationRestoreRef.current
    if (editPickRestore !== null) {
      showChamferEditPickOwner(editPickRestore)
    } else if (sourceBodyId !== null) {
      setDefeatureSourcePresentationVisible(sourceBodyId, true)
    }
  }, [disposeChamferPreviewGhost, evictStaleBodyMesh, setDefeatureSourcePresentationVisible, showChamferEditPickOwner])

  const disposeShellPreviewGhost = useCallback((): void => {
    const ghost = shellPreviewGhostRef.current
    if (ghost === null) return
    runtimeRef.current?.removeObject(ghost)
    disposeInteractionOverlay(ghost)
    shellPreviewGhostRef.current = null
    runtimeRef.current?.requestRender()
  }, [])

  const syncShellPreviewGhost = useCallback((sourceBodyId: string): void => {
    disposeShellPreviewGhost()
    const runtime = runtimeRef.current
    const canvas = canvasRef.current
    const cached = cacheRef.current.get(sourceBodyId)
    const sourcePair = meshesRef.current.get(sourceBodyId)
    if (runtime === null || canvas === null || cached === undefined || sourcePair === undefined) return
    const dpr = runtime.getPixelRatio?.() ?? rendererDpr()
    const ghost = createCachedBodyInteractionOverlay({
      body: cached,
      selection: pickHighlightSelectionRef.current,
      resolution: {
        width: Math.max(1, Math.round(canvas.clientWidth * dpr)),
        height: Math.max(1, Math.round(canvas.clientHeight * dpr)),
      },
      clippingPlanes: (sourcePair.mesh.material as THREE.Material).clippingPlanes,
      colors: themeColorsRef.current.interaction,
    })
    if (ghost === null) return
    ghost.traverse((child) => {
      child.renderOrder = 40
      const material = (child as THREE.Mesh).material
      const materials = material === undefined ? [] : (Array.isArray(material) ? material : [material])
      for (const candidate of materials) {
        candidate.depthTest = false
        candidate.depthWrite = false
        candidate.needsUpdate = true
      }
    })
    runtime.addObject(ghost)
    shellPreviewGhostRef.current = ghost
    runtime.requestRender()
  }, [disposeShellPreviewGhost])

  const showShellEditPickOwner = useCallback((restore: ShellEditPickPresentationRestore): void => {
    const ownerPair = meshesRef.current.get(restore.ownerId)
    const sourcePair = meshesRef.current.get(restore.presentationSourceId)
    if (ownerPair !== undefined) {
      ownerPair.mesh.visible = true
      ownerPair.edgeLines.visible = modeledBodyEdgesVisibleForMode(displayMode)
      runtimeRef.current?.setSectionableVisible(ownerPair.mesh, true)
    }
    if (sourcePair !== undefined && sourcePair !== ownerPair) {
      setBodyPresentationVisible(sourcePair, false)
      runtimeRef.current?.setSectionableVisible(sourcePair.mesh, false)
    }
    runtimeRef.current?.requestRender()
  }, [displayMode])

  const restoreShellEditPickPresentation = useCallback((): void => {
    const restore = shellEditPickPresentationRestoreRef.current
    if (restore === null) return
    shellEditPickPresentationRestoreRef.current = null
    const restorePair = (bodyId: string, meshVisible: boolean, edgesVisible: boolean): void => {
      const pair = meshesRef.current.get(bodyId)
      if (pair === undefined) return
      pair.mesh.visible = meshVisible
      pair.edgeLines.visible = edgesVisible
      runtimeRef.current?.setSectionableVisible(pair.mesh, meshVisible)
    }
    restorePair(restore.ownerId, restore.ownerMeshVisible, restore.ownerEdgesVisible)
    if (restore.presentationSourceId !== restore.ownerId) {
      restorePair(restore.presentationSourceId, restore.sourceMeshVisible, restore.sourceEdgesVisible)
    }
    runtimeRef.current?.requestRender()
  }, [])

  const restoreShellPreviewPresentation = useCallback((sourceBodyId: string | null): void => {
    shellPreviewPresentedRef.current = false
    evictStaleBodyMesh(SHELL_PREVIEW_BODY_ID)
    disposeShellPreviewGhost()
    const editPickRestore = shellEditPickPresentationRestoreRef.current
    if (editPickRestore !== null) {
      showShellEditPickOwner(editPickRestore)
    } else if (sourceBodyId !== null) {
      setDefeatureSourcePresentationVisible(sourceBodyId, true)
    }
  }, [disposeShellPreviewGhost, evictStaleBodyMesh, setDefeatureSourcePresentationVisible, showShellEditPickOwner])

  const disposeResizeHolePreviewGhost = useCallback((): void => {
    const ghost = resizeHolePreviewGhostRef.current
    if (ghost === null) return
    runtimeRef.current?.removeObject(ghost)
    disposeInteractionOverlay(ghost)
    resizeHolePreviewGhostRef.current = null
    runtimeRef.current?.requestRender()
  }, [])

  const syncResizeHolePreviewGhost = useCallback((sourceBodyId: string): void => {
    disposeResizeHolePreviewGhost()
    const runtime = runtimeRef.current
    const canvas = canvasRef.current
    const cached = cacheRef.current.get(sourceBodyId)
    const sourcePair = meshesRef.current.get(sourceBodyId)
    if (runtime === null || canvas === null || cached === undefined || sourcePair === undefined) return
    const dpr = runtime.getPixelRatio?.() ?? rendererDpr()
    const ghost = createCachedBodyInteractionOverlay({
      body: cached,
      selection: pickHighlightSelectionRef.current,
      resolution: {
        width: Math.max(1, Math.round(canvas.clientWidth * dpr)),
        height: Math.max(1, Math.round(canvas.clientHeight * dpr)),
      },
      clippingPlanes: (sourcePair.mesh.material as THREE.Material).clippingPlanes,
      colors: themeColorsRef.current.interaction,
    })
    if (ghost === null) return
    ghost.traverse((child) => {
      child.renderOrder = 40
      const material = (child as THREE.Mesh).material
      const materials = material === undefined ? [] : (Array.isArray(material) ? material : [material])
      for (const candidate of materials) {
        candidate.depthTest = false
        candidate.depthWrite = false
        candidate.needsUpdate = true
      }
    })
    runtime.addObject(ghost)
    resizeHolePreviewGhostRef.current = ghost
    runtime.requestRender()
  }, [disposeResizeHolePreviewGhost])

  const restoreResizeHolePreviewPresentation = useCallback((sourceBodyId: string | null): void => {
    resizeHolePreviewPresentedRef.current = false
    evictStaleBodyMesh(RESIZE_HOLE_PREVIEW_BODY_ID)
    disposeResizeHolePreviewGhost()
    if (sourceBodyId !== null) setDefeatureSourcePresentationVisible(sourceBodyId, true)
  }, [disposeResizeHolePreviewGhost, evictStaleBodyMesh, setDefeatureSourcePresentationVisible])

  const renderedPreviewSourceId = useCallback((featureId: string, fallbackId: string): string => {
    const descendants = new Set([featureId, ...dag.transitiveConsumersOf(featureId)])
    const newestFirst = [...dag.featureOrder()].reverse().filter((id) => descendants.has(id))
    return newestFirst.find((id) => meshesRef.current.get(id)?.mesh.visible === true)
      ?? newestFirst.find((id) => meshesRef.current.has(id))
      ?? fallbackId
  }, [dag])

  const beginFilletEditPick = useCallback((featureId: string, payload: FilletFeaturePayload): boolean => {
    const ownerId = payload.ownerId
    const featureNode = dag.getNode(featureId)
    const selectedEdgeIds = Array.isArray(payload.edges)
      ? payload.edges.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : []
    if (
      typeof ownerId !== 'string' ||
      ownerId.length === 0 ||
      selectedEdgeIds.length === 0 ||
      featureNode?.kind !== 'feature' ||
      !featureNode.consumes.includes(ownerId) ||
      dag.getNode(ownerId) === undefined ||
      !bodyHandlesRef.current.has(ownerId)
    ) return false

    const presentationSourceId = renderedPreviewSourceId(featureId, featureId)
    const ownerPair = meshesRef.current.get(ownerId)
    const sourcePair = meshesRef.current.get(presentationSourceId)
    if (ownerPair === undefined || sourcePair === undefined) return false

    restoreFilletEditPickPresentation()
    filletPreviewSelectionRestoreRef.current = {
      selected: [...pickHighlightSelectionRef.current.selection],
      hovered: pickHighlightSelectionRef.current.hovered,
    }
    const restore: FilletEditPickPresentationRestore = {
      ownerId,
      presentationSourceId,
      ownerMeshVisible: ownerPair.mesh.visible,
      ownerEdgesVisible: ownerPair.edgeLines.visible,
      sourceMeshVisible: sourcePair.mesh.visible,
      sourceEdgesVisible: sourcePair.edgeLines.visible,
    }
    filletEditPickPresentationRestoreRef.current = restore
    showFilletEditPickOwner(restore)
    pickHighlightSelectionRef.current.selectMany(selectedEdgeIds)
    pickHighlightSelectionRef.current.setHover(null)
    bumpUi4Repaint()
    setDressUpPickMode({
      kind: 'armed',
      feature: 'fillet',
      ownerId,
      ids: selectedEdgeIds,
      editFeatureId: featureId,
      presentationSourceId,
    })
    return true
  }, [bumpUi4Repaint, dag, renderedPreviewSourceId, restoreFilletEditPickPresentation, showFilletEditPickOwner])

  const beginChamferEditPick = useCallback((featureId: string, payload: ChamferFeaturePayload): boolean => {
    const ownerId = payload.ownerId
    const featureNode = dag.getNode(featureId)
    const selectedEdgeIds = Array.isArray(payload.edges)
      ? payload.edges.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : []
    if (
      typeof ownerId !== 'string' ||
      ownerId.length === 0 ||
      selectedEdgeIds.length === 0 ||
      featureNode?.kind !== 'feature' ||
      !featureNode.consumes.includes(ownerId) ||
      dag.getNode(ownerId) === undefined ||
      !bodyHandlesRef.current.has(ownerId)
    ) return false

    const presentationSourceId = renderedPreviewSourceId(featureId, featureId)
    const ownerPair = meshesRef.current.get(ownerId)
    const sourcePair = meshesRef.current.get(presentationSourceId)
    if (ownerPair === undefined || sourcePair === undefined) return false

    restoreChamferEditPickPresentation()
    chamferPreviewSelectionRestoreRef.current = {
      selected: [...pickHighlightSelectionRef.current.selection],
      hovered: pickHighlightSelectionRef.current.hovered,
    }
    const restore: ChamferEditPickPresentationRestore = {
      ownerId,
      presentationSourceId,
      ownerMeshVisible: ownerPair.mesh.visible,
      ownerEdgesVisible: ownerPair.edgeLines.visible,
      sourceMeshVisible: sourcePair.mesh.visible,
      sourceEdgesVisible: sourcePair.edgeLines.visible,
    }
    chamferEditPickPresentationRestoreRef.current = restore
    showChamferEditPickOwner(restore)
    pickHighlightSelectionRef.current.selectMany(selectedEdgeIds)
    pickHighlightSelectionRef.current.setHover(null)
    bumpUi4Repaint()
    setDressUpPickMode({
      kind: 'armed',
      feature: 'chamfer',
      ownerId,
      ids: selectedEdgeIds,
      editFeatureId: featureId,
      presentationSourceId,
    })
    return true
  }, [bumpUi4Repaint, dag, renderedPreviewSourceId, restoreChamferEditPickPresentation, showChamferEditPickOwner])

  const beginShellEditPick = useCallback((featureId: string, payload: ShellFeaturePayload): boolean => {
    const ownerId = payload.ownerId
    const featureNode = dag.getNode(featureId)
    const selectedFaceIds = Array.isArray(payload.removeFaces)
      ? payload.removeFaces.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : []
    if (
      typeof ownerId !== 'string' ||
      ownerId.length === 0 ||
      selectedFaceIds.length === 0 ||
      featureNode?.kind !== 'feature' ||
      !featureNode.consumes.includes(ownerId) ||
      dag.getNode(ownerId) === undefined ||
      !bodyHandlesRef.current.has(ownerId)
    ) return false

    const presentationSourceId = renderedPreviewSourceId(featureId, featureId)
    const ownerPair = meshesRef.current.get(ownerId)
    const sourcePair = meshesRef.current.get(presentationSourceId)
    if (ownerPair === undefined || sourcePair === undefined) return false

    restoreShellEditPickPresentation()
    shellPreviewSelectionRestoreRef.current = {
      selected: [...pickHighlightSelectionRef.current.selection],
      hovered: pickHighlightSelectionRef.current.hovered,
    }
    const restore: ShellEditPickPresentationRestore = {
      ownerId,
      presentationSourceId,
      ownerMeshVisible: ownerPair.mesh.visible,
      ownerEdgesVisible: ownerPair.edgeLines.visible,
      sourceMeshVisible: sourcePair.mesh.visible,
      sourceEdgesVisible: sourcePair.edgeLines.visible,
    }
    shellEditPickPresentationRestoreRef.current = restore
    showShellEditPickOwner(restore)
    pickHighlightSelectionRef.current.selectMany(selectedFaceIds)
    pickHighlightSelectionRef.current.setHover(null)
    bumpUi4Repaint()
    setDressUpPickMode({
      kind: 'armed',
      feature: 'shell',
      ownerId,
      ids: selectedFaceIds,
      editFeatureId: featureId,
      presentationSourceId,
    })
    return true
  }, [bumpUi4Repaint, dag, renderedPreviewSourceId, restoreShellEditPickPresentation, showShellEditPickOwner])

  useEffect(() => {
    if (dialog.kind === 'defeature' && defeaturePreviewFeedback.kind === 'ready') {
      syncDefeaturePreviewGhost(defeaturePreviewSelectionSourceBodyIdRef.current ?? dialog.recognizeBodyId)
    } else {
      disposeDefeaturePreviewGhost()
    }
  }, [
    defeatureHoverKey,
    defeaturePreviewFeedback.kind,
    defeatureSelectedKeys,
    dialog,
    disposeDefeaturePreviewGhost,
    syncDefeaturePreviewGhost,
  ])

  // P0-126: while a dress-up preview shows, the source body (and the hover/selection overlay
  // parented to it) is hidden, so the preview's ghost is the only thing that can paint a pick
  // highlight -- and it was built once, so the edge/face under the cursor never lit. Rebuild
  // the live ghost whenever the shared pick selection or hover changes (every armed pick mode
  // writes pickHighlightSelectionRef, so this one place covers them all).
  useEffect(() => {
    const selection = pickHighlightSelectionRef.current
    return selection.subscribe(() => {
      const resync = (ghost: THREE.Object3D | null, sourceId: string | null, sync: (id: string) => void): void => {
        if (ghost !== null && sourceId !== null) sync(sourceId)
      }
      resync(filletPreviewGhostRef.current, filletPreviewSourceBodyIdRef.current, syncFilletPreviewGhost)
      resync(chamferPreviewGhostRef.current, chamferPreviewSourceBodyIdRef.current, syncChamferPreviewGhost)
      resync(shellPreviewGhostRef.current, shellPreviewSourceBodyIdRef.current, syncShellPreviewGhost)
      resync(draftPreviewGhostRef.current, draftPreviewSourceBodyIdRef.current, syncDraftPreviewGhost)
      resync(resizeHolePreviewGhostRef.current, resizeHolePreviewSourceBodyIdRef.current, syncResizeHolePreviewGhost)
    })
  }, [
    pickHighlightSelectionRef, filletPreviewGhostRef, chamferPreviewGhostRef, shellPreviewGhostRef, draftPreviewGhostRef,
    resizeHolePreviewGhostRef, filletPreviewSourceBodyIdRef, chamferPreviewSourceBodyIdRef, shellPreviewSourceBodyIdRef,
    draftPreviewSourceBodyIdRef, resizeHolePreviewSourceBodyIdRef, syncFilletPreviewGhost, syncChamferPreviewGhost,
    syncShellPreviewGhost, syncDraftPreviewGhost, syncResizeHolePreviewGhost,
  ])

  const removeSketchOutline = useCallback((sketchId: string): void => {
    const line = sketchLinesRef.current.get(sketchId)
    if (line === undefined) return
    runtimeRef.current?.removeObject(line)
    line.traverse((object) => {
      const drawable = object as THREE.Object3D & {
        geometry?: THREE.BufferGeometry
        material?: THREE.Material | THREE.Material[]
      }
      drawable.geometry?.dispose()
      const materials = drawable.material === undefined
        ? []
        : Array.isArray(drawable.material)
          ? drawable.material
          : [drawable.material]
      for (const material of materials) material.dispose()
    })
    sketchLinesRef.current.delete(sketchId)
  }, [])

  /** WO SKC-5/SKC-8-R1 (Blocker 1): a sketch3d-backed (face) sketch's payload has NO `plane`/
   *  `width`/`height`/`offset` fields (see regen.ts's Sketch3dNodePayload) --
   *  it carries a `document` of local-2D entities plus a `planeNodeId`
   *  naming the datum whose resolved frame transforms them to world space.
   *  Drawn as world-space line segments using the SAME local->world convention planeMath.ts's
   *  localToWorld defines (verified against the pre-existing xy/xz planes in
   *  that file's own header comment). Circle/arc entities are tessellated via the SHARED
   *  sampleArcPoints helper (geometry2d.ts) -- the audit-caught defect this fixes is that only
   *  'line' entities ever reached this loop, so a committed circle/arc was invisible (and, on
   *  re-entry, silently dropped from the rendered outline) even though it was in the document. */
  /** WO SKC-15C: THE resolver from a plane NODE id to its `PlaneFrame`. One definition, so a base
   *  plane (genesis datum, frame from BASE_PLANE_FRAMES) and a face plane (frame recomputed from
   *  the resolved face on every regen) can never be resolved two different ways by two callers.
   *  Returns undefined for a degraded/missing plane -- every caller then refuses rather than
   *  inventing a frame. */
  const planeFrameOf = useCallback(
    (planeNodeId: string | undefined): PlaneFrame | undefined => {
      if (planeNodeId === undefined) return undefined
      const planeNode = dag.getNode(planeNodeId)
      if (planeNode === undefined || !isDatumPlanePayload(planeNode.payload)) return undefined
      return (planeNode.payload as DatumPlanePayload).lastGoodFrame
    },
    [dag],
  )
  return {
    syncDraftPreviewGhost, restoreDraftPreviewPresentation, restoreDefeaturePreviewPresentation,
    disposeFilletPreviewGhost, syncFilletPreviewGhost, showFilletEditPickOwner,
    restoreFilletEditPickPresentation, restoreFilletPreviewPresentation, disposeChamferPreviewGhost,
    syncChamferPreviewGhost, showChamferEditPickOwner, restoreChamferEditPickPresentation,
    restoreChamferPreviewPresentation, disposeShellPreviewGhost, syncShellPreviewGhost, showShellEditPickOwner,
    restoreShellEditPickPresentation, restoreShellPreviewPresentation, disposeResizeHolePreviewGhost,
    syncResizeHolePreviewGhost, restoreResizeHolePreviewPresentation, renderedPreviewSourceId,
    beginFilletEditPick, beginChamferEditPick, beginShellEditPick, removeSketchOutline, planeFrameOf,
  }
}
