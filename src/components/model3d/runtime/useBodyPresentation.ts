import { isTextEntry } from '../../../ui2/shell/undoKeys'
// WO-3300 (UI M2 W2-7a): offset plane sources and how bodies are painted.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import type { ProfileRegion, FeatureVerdict, BodyHandle } from '../../../geom/geom-service'
import { type ModelBodyFeatureResult, readLiveModelBodyFeatures } from '../../../lib/geometry/partFeatureBinding'
import { rendererDpr } from '../../../lib/ui/zoomDpr'
import { modeledBodyEdgesVisibleForMode } from '../../../lib/viewport/displayModes'
import { modeledBodyEdgeUsesFatLines, modeledBodyEdgeOverlayOptions, createModeledBodyMaterial } from '../../../lib/viewport/lighting/bodyVisualStyle'
import { AO_OFF_THREAD_KEY, onBodyAoLanded, AO_SKIP_KEY } from '../../../lib/viewport/lighting/vertexAO'
import { DEFAULT_VIEWPORT_THEME } from '../../../lib/viewport/lighting/viewportThemes'
import { markerInsertIndex } from '../../../doc'
import { buildFacePlaneDatumNodeInput, type DatumPlanePayload } from '../../../sketch3d'
import { useCamStore } from '../../../store'
import { disposeInteractionOverlay, type CachedBody, createBodyPresentationPair, setBodyPresentationVisible, disposeBodyEdgeOverlay, createBodyEdgeOverlay, type TessPaintPhase, attachHighlightAttributes, syncBodyEdgeOverlayGeometry, progressiveTessellate, attachBodySilhouette } from '../../../viewport3d'
import { liveBodyFeatureIds, bodyFeatureIds, lineageIdOf, projectBodyLineages, featureLabel } from '../bodyLineage'
import type { BodyListEntry } from '../BodyListPanel'
import { capturePristineGeometry } from '../visibility'
import { profilePickKey } from '../workbench/profileRegionPicker'
import { resolveProfileSelector, resolveOpenChainProfileSelector } from '../workbench/regionSelector'
import { sweepPathPreviewSegments } from '../workbench/sweepPathPicker'
import { findModelBodyGeometryRow } from './camModelLink'
import { disposeProfileRegionPickOutline, makeProfileRegionPickOutline } from './pickModes'
import { type PushPullGesture, type OffsetPlaneSource, stylePreviewBodyMaterial } from './previewTypes'
import type { WorkbenchScope1 } from './scope'
import { paintFinishedSketchProfilePick, PROFILE_PICK_SELECTED_COLOR, PROFILE_PICK_HOVER_COLOR, PROFILE_PICK_UNPICK_COLOR, PROFILE_PICK_UNPICK_WIDTH_PX } from './sketchOutlinePaint'
import { type MeshPair, isFinitePlaneFrame } from './workbenchBasics'
import { profilePickCandidates, faceDisplayWords, nextReferencePlaneId } from './workbenchDiagnostics'
import { useCallback, useEffect, useRef } from 'react'
import { previewActivity } from '../previewActivity'
import { withOneRender } from '../workbench/withOneRender'

export function useBodyPresentation(scope: Pick<WorkbenchScope1, 'activeUi4ToolRef' | 'bodyHandlesRef' | 'bodyInteractionPresentationsRef' | 'booleanBodyPickRole' | 'bridgeSessionRef' | 'cacheRef' | 'cancelBooleanBodyPick' | 'cancelExtrudeTargetPick' | 'cancelProfilePick' | 'canvasRef' | 'clientRef' | 'dag' | 'dagVersion' | 'dialog' | 'displayMode' | 'dressUpPickMode' | 'map' | 'meshesRef' | 'modelItemId' | 'notify' | 'offsetPlaneFacePickArmed' | 'offsetPlaneFaceProbeGenerationRef' | 'offsetPlaneFaceSourceSequenceRef' | 'paramTable' | 'pickHighlightSelectionRef' | 'pristineGeometryRef' | 'profilePickMode' | 'profilePickOutlinesRef' | 'profilePickPreview' | 'pushPullMode' | 'resizeHolePickMode' | 'resizeHoleRecognitionFailuresRef' | 'resizeHoleResultsRef' | 'resizeHoleVerdictsDagVersionRef' | 'resizeHoleVerdictsRef' | 'runtimeRef' | 'scheduler' | 'session' | 'setBodies' | 'setBooleanBodySelection' | 'setDagVersion' | 'setDialogState' | 'setPickHoverInfo' | 'setProfilePickMode' | 'setResizeHoleRecognizing' | 'setResizeHoleVerdictsTick' | 'setUi4RepaintTick' | 'ui4RepaintNowRef' | 'sketchLinesRef' | 'sketchMode' | 'skipNextDressUpSelectionClearRef' | 'sweepPathPreview' | 'themeColorsRef' | 'visibleRef' | 'workbenchText'>) {
  const {
    activeUi4ToolRef, bodyHandlesRef, bodyInteractionPresentationsRef, booleanBodyPickRole, bridgeSessionRef,
    cacheRef, cancelBooleanBodyPick, cancelExtrudeTargetPick, cancelProfilePick, canvasRef, clientRef, dag,
    dagVersion, dialog, displayMode, dressUpPickMode, map, meshesRef, modelItemId, notify,
    offsetPlaneFacePickArmed, offsetPlaneFaceProbeGenerationRef, offsetPlaneFaceSourceSequenceRef, paramTable,
    pickHighlightSelectionRef, pristineGeometryRef, profilePickMode, profilePickOutlinesRef,
    profilePickPreview, pushPullMode, resizeHolePickMode, resizeHoleRecognitionFailuresRef,
    resizeHoleResultsRef, resizeHoleVerdictsDagVersionRef, resizeHoleVerdictsRef, runtimeRef, scheduler,
    session, setBodies, setBooleanBodySelection, setDagVersion, setDialogState, setPickHoverInfo,
    setProfilePickMode, setResizeHoleRecognizing, setResizeHoleVerdictsTick, setUi4RepaintTick, ui4RepaintNowRef, sketchLinesRef,
    sketchMode, skipNextDressUpSelectionClearRef, sweepPathPreview, themeColorsRef, visibleRef, workbenchText
  } = scope
  /** Keep these hoisted declarations below the line-keyed overlay JSX. The UI-70
   *  census intentionally uses source coordinates, so command-only helpers must
   *  not create unrelated overlay artifact drift. */
  async function probeOffsetPlaneFaceSourceImpl(
    ownerId: string,
    faceId: string,
    rawSupportId: string,
  ): Promise<OffsetPlaneSource | null> {
    const ownerLabel = featureLabel(dag, ownerId)
    const label = workbenchText('SolidsWorkbenchPage.faceOf', { faceLabel: faceDisplayWords(map.snapshotOf(faceId)), ownerLabel: String(ownerLabel) })
    const built = buildFacePlaneDatumNodeInput({ id: rawSupportId, ownerId, faceId })
    // At the history bar and above it: a rolled-back probe never computes, so a flat face read
    // as not planar while later steps were rolled back (owner report 11-22). The bar is put back below.
    const barBefore = dag.getRollbackMarker()
    dag.insertNode(built.input, markerInsertIndex(dag.featureOrder(), barBefore))
    if (barBefore.kind !== 'end') dag.setRollbackMarker({ kind: 'after', nodeId: built.nodeId })
    try {
      scheduler.markDirty(built.nodeId)
      await scheduler.run(paramTable.executor)
      const probeNode = dag.getNode(built.nodeId)
      const frame = (probeNode?.payload as DatumPlanePayload | undefined)?.lastGoodFrame
      if (!isFinitePlaneFrame(frame)) {
        notify('error', workbenchText('SolidsWorkbenchPage.offsetPlaneRefusedIsNotPlanarOrHasA', { label: String(label) }))
        return null
      }
      return {
        id: built.nodeId,
        label,
        frame: structuredClone(frame),
        supportInput: {
          ...built.input,
          payload: { ...built.input.payload, lastGoodFrame: structuredClone(frame) },
        },
      }
    } catch (error) {
      notify('error', workbenchText('SolidsWorkbenchPage.offsetPlaneRefusedCouldNotBeEvaluated', { label: String(label), value2: String(error instanceof Error ? error.message : String(error)) }))
      return null
    } finally {
      if (barBefore.kind !== 'end') dag.setRollbackMarker(barBefore)
      if (dag.has(built.nodeId)) dag.removeNode(built.nodeId)
      setDagVersion((version) => version + 1)
    }
  }

  async function retargetOffsetPlaneToFaceImpl(ownerId: string, faceId: string): Promise<void> {
    const generation = ++offsetPlaneFaceProbeGenerationRef.current
    const ordinal = offsetPlaneFaceSourceSequenceRef.current++
    const rawOffsetId = nextReferencePlaneId(dag)
    const rawSupportId = `${rawOffsetId}-support${ordinal === 0 ? '' : `-${ordinal + 1}`}`
    const source = await probeOffsetPlaneFaceSource(ownerId, faceId, rawSupportId)
    if (source === null || offsetPlaneFaceProbeGenerationRef.current !== generation) return
    setDialogState((current) => {
      if (current.kind !== 'offset-plane' || current.mode !== 'create') return current
      if (current.planeType === 'midplane') {
        // a Midplane keeps the face it picked for its other plane
        const other = current.pickSlot === 'second' ? current.initialSourceId : current.initialSecondSourceId
        const kept = current.sources.filter((candidate) => candidate.supportInput === undefined || candidate.id === other)
        return current.pickSlot === 'second'
          ? { ...current, sources: [source, ...kept], initialSecondSourceId: source.id, pickSlot: 'first' }
          : { ...current, sources: [source, ...kept], initialSourceId: source.id, pickSlot: 'second' }
      }
      return {
        ...current,
        sources: [source, ...current.sources.filter((candidate) => candidate.supportInput === undefined)],
        initialSourceId: source.id,
      }
    })
  }

  /** The checkbox reverses both the frame orientation and which signed side a
   *  positive UI distance addresses. The stored definition keeps the effective
   *  signed distance so scheduler replay reproduces the preview exactly. The
   *  transform is its own inverse, so edit mode uses it to recover UI distance. */
  function flipAwareOffsetPlaneDistance(distance: number, flipNormal: boolean): number {
    return flipNormal ? -distance : distance
  }

  const selectOffsetPlaneSource = useCallback((sourceId: string): void => {
    setDialogState((current) => {
      if (
        current.kind !== 'offset-plane' ||
        current.mode !== 'create' ||
        !current.sources.some((source) => source.id === sourceId)
      ) return current
      if (current.initialSourceId === sourceId) return current
      offsetPlaneFaceProbeGenerationRef.current += 1
      return { ...current, initialSourceId: sourceId, pickSlot: 'second' }
    })
  }, [])

  /** Midplane: the dialog's second-plane choice. */
  const selectOffsetPlaneSecondSource = useCallback((sourceId: string): void => {
    setDialogState((current) => {
      if (current.kind !== 'offset-plane' || current.mode !== 'create' || !current.sources.some((source) => source.id === sourceId)) return current
      offsetPlaneFaceProbeGenerationRef.current += 1
      return { ...current, initialSecondSourceId: sourceId, pickSlot: 'first' }
    })
  }, [])

  /** A plane clicked in the viewport while the dialog is open: the source, or for a Midplane the
   *  first then the second plane, in turn. */
  const pickOffsetPlaneSource = useCallback((sourceId: string): void => {
    setDialogState((current) => {
      if (current.kind !== 'offset-plane' || current.mode !== 'create' || !current.sources.some((source) => source.id === sourceId)) return current
      offsetPlaneFaceProbeGenerationRef.current += 1
      if (current.planeType === 'midplane' && current.pickSlot === 'second') return { ...current, initialSecondSourceId: sourceId, pickSlot: 'first' }
      if (current.initialSourceId === sourceId && current.planeType !== 'midplane') return current
      return { ...current, initialSourceId: sourceId, pickSlot: 'second' }
    })
  }, [])

  // eslint-disable-next-line react-hooks/use-memo -- hoisted function declaration keeps its identity; the dep list below is the intended one
  const probeOffsetPlaneFaceSource = useCallback(probeOffsetPlaneFaceSourceImpl, [dag, notify, paramTable.executor, scheduler])
  // eslint-disable-next-line react-hooks/use-memo -- hoisted function declaration keeps its identity; the dep list below is the intended one
  const retargetOffsetPlaneToFace = useCallback(retargetOffsetPlaneToFaceImpl, [dag, probeOffsetPlaneFaceSource])
  useEffect(() => {
    if (profilePickMode === null) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented && !isTextEntry(event.target)) cancelProfilePick()
      if (
        event.key === 'Enter' &&
        profilePickMode.request.maxPicks === 'many' &&
        profilePickMode.selected.length > 0
      ) {
        profilePickMode.request.onDone(profilePickMode.selected)
        setProfilePickMode(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [profilePickMode, cancelProfilePick])

  useEffect(() => {
    for (const line of sketchLinesRef.current.values()) paintFinishedSketchProfilePick(line, null)
    for (const outline of profilePickOutlinesRef.current) {
      runtimeRef.current?.removeObject(outline)
      disposeProfileRegionPickOutline(outline)
    }
    profilePickOutlinesRef.current = []

    if (profilePickMode !== null || profilePickPreview !== null) {
      const allowedIds = profilePickMode?.request.allowedIds ?? [profilePickPreview!.sketchId]
      const candidates = profilePickCandidates(dag, allowedIds)
      const selectedKeys = new Set(
        [
          ...(profilePickMode?.selected ?? []),
          ...(profilePickPreview === null ? [] : [profilePickPreview]),
        ].map((result) => profilePickKey(result.sketchId, result.profileSelector)),
      )
      const previewKey = profilePickPreview === null
        ? null
        : profilePickKey(profilePickPreview.sketchId, profilePickPreview.profileSelector)
      for (const candidate of candidates) {
        const line = sketchLinesRef.current.get(candidate.sketchId)
        // A consumed sketch is hidden by default after feature creation, but
        // its persisted region still needs an edit-palette preview. Interactive
        // hover candidates continue to honor sketch visibility; only the
        // non-interactive persisted choice can outline without a sketch line.
        if (candidate.key !== previewKey && (line === undefined || line.visible === false)) continue
        const selected = selectedKeys.has(candidate.key)
        const hovered = profilePickMode?.hoveredKey === candidate.key
        if (!selected && !hovered) continue
        // P2-26: hover shows what a click does: on a picked region the click unpicks it
        const outline = makeProfileRegionPickOutline(
          candidate.profile,
          selected && hovered ? PROFILE_PICK_UNPICK_COLOR : selected ? PROFILE_PICK_SELECTED_COLOR : PROFILE_PICK_HOVER_COLOR,
          selected && hovered ? PROFILE_PICK_UNPICK_WIDTH_PX : selected ? 4.25 : 3.5,
        )
        if (outline === null) continue
        outline.userData.profilePickRegionKey = candidate.key
        profilePickOutlinesRef.current.push(outline)
        runtimeRef.current?.addObject(outline)
      }
      // A persisted whole-sketch or multi-region choice has a composite key,
      // not one per-region candidate key. Resolve it exactly as the executor
      // will and outline every resulting profile so edit mode restores all of
      // the saved highlights.
      const previewSelector = profilePickPreview?.profileSelector
      if (
        previewKey !== null &&
        (previewSelector?.kind === 'whole-sketch' || previewSelector?.kind === 'regions') &&
        !candidates.some((candidate) => candidate.key === previewKey)
      ) {
        const sketchNode = dag.getNode(profilePickPreview!.sketchId)
        const resolution = resolveProfileSelector(
          sketchNode?.payload.regions as ProfileRegion[] | undefined,
          previewSelector,
        )
        if (resolution.ok) {
          for (const profile of resolution.profiles) {
            const outline = makeProfileRegionPickOutline(profile, PROFILE_PICK_SELECTED_COLOR, 4.25)
            if (outline !== null) {
              outline.userData.profilePickRegionKey = previewKey
              profilePickOutlinesRef.current.push(outline)
              runtimeRef.current?.addObject(outline)
            }
          }
        }
      }
      // WO-3237: an open chain chosen for a Thin wall - the chain itself plus
      // the arrow of its persisted direction, which Left / Right are read from.
      if (previewKey !== null && previewSelector?.kind === 'sketch-chain') {
        const chain = resolveOpenChainProfileSelector(previewSelector, (id) => dag.getNode(id))
        if (chain.ok) {
          const outline = makeProfileRegionPickOutline(
            { sketchId: chain.path.sketchId, plane: chain.path.plane, loops: [sweepPathPreviewSegments(chain.path)] },
            PROFILE_PICK_SELECTED_COLOR,
            4.25,
          )
          if (outline !== null) {
            outline.userData.profilePickRegionKey = previewKey
            outline.userData.thinOpenChain = previewKey
            profilePickOutlinesRef.current.push(outline)
            runtimeRef.current?.addObject(outline)
          }
        }
      }
    }
    runtimeRef.current?.requestRender()
    return () => {
      for (const outline of profilePickOutlinesRef.current) {
        runtimeRef.current?.removeObject(outline)
        disposeProfileRegionPickOutline(outline)
      }
      profilePickOutlinesRef.current = []
    }
  }, [profilePickMode, profilePickPreview, dagVersion, dag])

  // WO-3230: draw the chosen sweep path (and which way it starts) while the Sweep dialog is open.
  useEffect(() => {
    if (sweepPathPreview === null) return
    const outline = makeProfileRegionPickOutline(
      { sketchId: sweepPathPreview.sketchId, plane: sweepPathPreview.plane, loops: [sweepPathPreviewSegments(sweepPathPreview)] },
      PROFILE_PICK_SELECTED_COLOR,
      4.25,
    )
    if (outline === null) return
    outline.userData.sweepPathPreview = sweepPathPreview.sketchId
    const runtime = runtimeRef.current
    runtime?.addObject(outline)
    runtime?.requestRender()
    return () => {
      runtime?.removeObject(outline)
      disposeProfileRegionPickOutline(outline)
      runtime?.requestRender()
    }
  }, [sweepPathPreview])

  // WO UI-15 (B1.1 "leaving the mode clears it"): push-pull disarming/mounting, dress-up Done/Cancel/
  // dialog-apply, and sketch-pick cancel/resolve all land here as a `.kind` change away from the
  // "armed" value each mode's own hover branch below checks -- clear the hover (not the dress-up
  // PERSISTENT selection, a separate lifecycle handled by the next effect) so a stale highlight from
  // the mode just left never keeps painting on whatever body/face it last pointed at.
  useEffect(() => {
    const armed =
      pushPullMode.kind === 'arm' ||
      dressUpPickMode.kind !== 'none' ||
      sketchMode.kind === 'pick-base-plane' ||
      sketchMode.kind === 'pick-face' ||
      offsetPlaneFacePickArmed ||
      resizeHolePickMode.kind !== 'none' ||
      booleanBodyPickRole !== null
    if (!armed) {
      setPickHoverInfo(null)
      // A qualified dress-up Cancel restores the exact pre-session hover in
      // finish*Interaction immediately before the mode retires. The shared
      // one-shot guard survives until the selection effect below consumes it,
      // so this earlier hover effect must honor the same restoration window.
      if (!skipNextDressUpSelectionClearRef.current) {
        pickHighlightSelectionRef.current.setHover(null)
      }
    }
  }, [pushPullMode.kind, dressUpPickMode.kind, sketchMode.kind, offsetPlaneFacePickArmed, resizeHolePickMode.kind, booleanBodyPickRole])

  useEffect(() => {
    if (dialog.kind === 'boolean') return
    cancelBooleanBodyPick()
    setBooleanBodySelection(null)
  }, [dialog.kind, cancelBooleanBodyPick])

  // MW-PICKS-1: same "leaving the owning dialog cancels any outstanding
  // pick" contract as Boolean's cleanup effect just above.
  useEffect(() => {
    if (dialog.kind === 'extrude') return
    cancelExtrudeTargetPick()
  }, [dialog.kind, cancelExtrudeTargetPick])

  // WO UI-15 (B3): the dress-up pick-accumulate lifecycle owns the PERSISTENT selected set --
  // cleared only when the whole dress-up session ends (Done/Cancel/dialog-apply all funnel through
  // dressUpPickMode returning to 'none'), never on an arm<->armed `.kind` flicker within one session.
  // WO UI-58: resize-hole's own armed<->arm re-anchor flicker (selecting a different hole) must
  // likewise survive this clear -- gated on BOTH modes being fully retired, same reasoning.
  useEffect(() => {
    if (dressUpPickMode.kind !== 'none' || resizeHolePickMode.kind !== 'none') return
    if (skipNextDressUpSelectionClearRef.current) {
      skipNextDressUpSelectionClearRef.current = false
      return
    }
    pickHighlightSelectionRef.current.clearSelection()
  }, [dressUpPickMode.kind, resizeHolePickMode.kind])

  // WO UI-58 (Design: "on arm ... run client.recognizeFeatures for the live
  // bodies", "cached per dag generation"): populates resizeHoleVerdictsRef
  // for every live body the instant the mode arms, and RE-populates it
  // whenever dagVersion moves while it stays armed -- the preflight-named
  // stale-cache control: an Apply that lands while STAYING armed must
  // invalidate this cache on the WO's OWN dagVersion bump, not only react to
  // some external change. The dagVersion guard makes this a no-op on a
  // camera-only re-render (dagVersion did not move) once already fresh for
  // the current generation.
  useEffect(() => {
    if (resizeHolePickMode.kind === 'none') return
    if (resizeHoleVerdictsDagVersionRef.current === dagVersion) return
    const client = clientRef.current
    if (client === null) return
    const liveIds = liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id))
    // SR-2 (armed resize-hole verdict cache, WO UI-58-R1 blocker regression):
    // the cache is keyed by LINEAGE id, not raw leaf id -- see lineageIdOf's
    // own header comment (bodyLineage.ts). A direct-edit apply (resize-hole,
    // push/pull) supersedes its owner with a brand-new leaf id in the SAME
    // render pass that starts this refresh, so a raw-leaf-id key would go
    // instantly (and wrongly) empty for the new id until this async refresh
    // lands -- exactly the "List affordance disappears mid-refresh" bug this
    // WO fixes. The census is snapshotted once per effect run; dag is stable
    // for the duration of this closure (same contract every other dag-reading
    // effect in this file relies on).
    const lineageCensus = bodyFeatureIds(dag)
    let cancelled = false
    // WO UI-58-R1 (blocker, auditor's exact required fix): invalidate the
    // cache's version stamp BEFORE the first `await` below -- every
    // hover/click/list-select consumer of resizeHoleVerdictsRef refuses to
    // read it (no highlight, no match, no entry) while this ref does not
    // equal the CURRENT dagVersion. Without this line the ref still held the
    // PRIOR dagVersion for the whole in-flight duration of this refresh (it
    // is only written on success, below), which is indistinguishable from
    // "already fresh" to a caller that never checks it -- exactly the race
    // the auditor built: apply -> dagVersion bumps -> this effect re-fires
    // -> a re-pick before the awaited recognizeFeatures below resolves used
    // to read the pre-apply verdicts straight out of the still-populated
    // map. Setting -1 here (the ref's own "never populated" sentinel,
    // dagVersion never goes negative) makes that window a guaranteed
    // mismatch for every consumer, independent of timing.
    resizeHoleVerdictsDagVersionRef.current = -1
    setResizeHoleRecognizing(true)
    void (async () => {
      const next = new Map<string, FeatureVerdict[]>()
      const results = new Map<string, ModelBodyFeatureResult>()
      const failures = new Map<string, string>()
      for (const id of liveIds) {
        const handle = bodyHandlesRef.current.get(id)
        if (handle === undefined) continue
        const lineageId = lineageIdOf(dag, lineageCensus, id)
        try {
          // WO-3202: the session's shared result for this committed body
          // revision -- recognized once, whoever asks first.
          const result = await readLiveModelBodyFeatures(session, id)
          results.set(lineageId, result)
          next.set(lineageId, [...result.verdicts])
        } catch (err) {
          // WO UI-58-R1 (major 2, ADR-0003): a per-body recognition failure
          // still degrades ONLY that one body to "no eligible holes" here
          // (every OTHER live body's holes stay pickable -- unchanged from
          // the pre-R1 per-body try/catch), but the failure and its reason
          // are now NAMED in resizeHoleRecognitionFailuresRef instead of
          // silently disappearing into an empty array. The armed hint below
          // reads this map so a genuinely failed recognizer is never
          // indistinguishable from a body that honestly has zero holes.
          next.set(lineageId, [])
          failures.set(lineageId, err instanceof Error ? err.message : String(err))
        }
        if (cancelled) return
      }
      if (cancelled) return
      resizeHoleVerdictsRef.current = next
      resizeHoleResultsRef.current = results
      resizeHoleRecognitionFailuresRef.current = failures
      resizeHoleVerdictsDagVersionRef.current = dagVersion
      setResizeHoleRecognizing(false)
      setResizeHoleVerdictsTick((t) => t + 1)
    })()
    return () => { cancelled = true }
  }, [resizeHolePickMode.kind, dagVersion, dag, session])

  // The uncommitted PREVIEW body handle from the most recent in-flight
  // editFeature call (never written to bodyHandlesRef -- that map only ever
  // holds COMMITTED handles, mission #2's "never enters command history"
  // extended to "never becomes the handle of record" either). Disposed the
  // instant a newer preview lands, on cancel, and on commit (the executor's
  // own regen mints a fresh handle from the committed faceEdits list).
  const pushPullPreviewHandleRef = useRef<BodyHandle | null>(null)
  // WO UI-5 throttle policy (mission #2 "onChange throttled -- state your
  // policy"): at most ONE editFeature preview call in flight at a time. A
  // new onChange while one is in flight replaces `pendingDelta` rather than
  // queuing every intermediate drag sample -- when the in-flight call
  // resolves it immediately re-fires with the latest pending delta (a
  // trailing-edge coalescing throttle), so the preview always eventually
  // converges on the pointer's current position without ever running two
  // editFeature calls concurrently against the same base handle.
  const pushPullPreviewStateRef = useRef<{ inFlight: boolean; pendingDelta: number | null }>({ inFlight: false, pendingDelta: null })
  // WO UI-5-R1 (finding 1, blocker): bumped every time a gesture ends
  // (cancel or commit) BEFORE that path's own repaint/dispose runs. A
  // preview's editFeature call captures the current value before it awaits;
  // if the value has moved on by the time it resolves, the gesture that
  // started it is no longer live -- its result is disposed unpainted
  // instead of racing the cancel/commit repaint that already ran.
  //
  // WO UI-14A-R2 (UI-14A-R1.audit.json blocker -- REPLACES the UI-14A comment
  // that used to live here). That comment asserted "every write to this ref
  // executes in the synchronous prefix of a DOM-event handler, so no bump can
  // be queued into the gap between paintPreviewBodyGuarded's wrapper check and
  // progressiveTessellate's cache.ingest". THAT WAS FALSE. handlePushPullCommit
  // used to `await handlePushPullCancel()` on its refusal/no-op paths, and
  // handlePushPullCancel's synchronous prefix bumps this ref -- so a bump DID
  // occur in a post-await continuation. Because onCommit is void-called and
  // nothing disabled onChange, a SECOND drag could start while the first
  // commit's validation was still pending; that second preview's buffers then
  // passed the wrapper check, the async cancel bump landed, and the stale
  // buffers ingested into GeometryCache and painted over the restored base.
  //
  // The invariant is now ENFORCED rather than assumed, by two coupled rules:
  //   R1. This ref is written in EXACTLY ONE place -- beginPushPullGestureEnd
  //       below -- which contains no `await` and cannot be re-entered while a
  //       gesture end is already in flight (it takes pushPullEndingRef first).
  //   R2. handlePushPullCommit never calls handlePushPullCancel; both call
  //       beginPushPullGestureEnd in their own SYNCHRONOUS prefix (before any
  //       await) and share the non-bumping restorePushPullBase for the actual
  //       restore work. There is therefore no post-await increment anywhere.
  // Together these mean the generation can only change between gestures, from
  // the synchronous prefix of a DOM-event handler (Escape keydown, a toolbar
  // click, the shared AnchoredValueEntry's Apply path -- WO UI-79 F-A retired
  // the gizmo's own onCommit seam) -- a macrotask. Microtasks (including the
  // promise reactions between the wrapper check and cache.ingest) drain to
  // completion before the event loop runs the next macrotask, so no bump can
  // be queued into that gap. Both rules are mechanically checked by
  // src/tests/model3d/SolidsWorkbenchPage.pushPullGenerationInvariant.test.ts
  // and behaviourally by the two single-flight tests in
  // SolidsWorkbenchPage.pushPull.test.tsx -- a future edit that reintroduces a
  // post-await bump, or drops the lock, fails a named test.
  const pushPullGenerationRef = useRef(0)
  /** Test-only deterministic interleave at the live prepared-adoption boundary. */
  const pushPullAdoptionProbeRef = useRef<(() => void) | null>(null)

  /** WO UI-14A-R2 (UI-14A-R1.audit.json blocker): the push/pull gesture
   *  SINGLE-FLIGHT lock. True from the SYNCHRONOUS prefix of a gesture end
   *  (cancel or commit) until that end's async work has fully settled. The
   *  gizmo stays mounted across the whole commit-pending window (its
   *  `setPushPullMode({kind:'none'})` only runs after the validation awaits),
   *  so the gizmo's onChange and the shared AnchoredValueEntry's Apply/Cancel
   *  callbacks remain wired to a gesture that is already ending (WO UI-79 F-A:
   *  handlePushPullCommit is reached only via that Apply path now, never the
   *  gizmo directly); every one of those seams -- runPushPullPreview,
   *  handlePushPullCommit, handlePushPullCancel -- is refused while this is
   *  held. That is what makes
   *  "a second drag starts while the first commit's validation is pending"
   *  unreachable, which in turn is what lets the generation gate stay a pure
   *  between-gestures token (see pushPullGenerationRef above). */
  const pushPullEndingRef = useRef(false)

  /** WO UI-14A-R3 (UI-14A-R2.audit.json blocker): THE CLEANUP-TAIL TOKEN.
   *
   *  R2's lock made the gesture single-flight for the duration of its own END,
   *  and R2's report treated `setPushPullMode({kind:'none'})` as the end of the
   *  lifecycle. It is not. That call only SCHEDULES a React render; the old
   *  PushPullGizmo, its TransformControls listeners, and every callback those
   *  listeners have already queued all outlive it. The R2 `finally` released
   *  the lock inside that window, so a queued old-adapter onChange could start
   *  a NEW preview -- capturing the POST-bump generation. Nothing bumps again
   *  (the gesture is over), so `pushPullGenerationRef.current === generation`
   *  stayed true through paintPreviewBodyGuarded and the stale buffers ingested
   *  on top of the committed fullResync. The generation gate ACCEPTED it,
   *  because "the generation did not change" only ever meant "no gesture ended
   *  while I was awaiting" -- never "the gesture asking is still alive".
   *
   *  This ref answers the second question, and it answers it SYNCHRONOUSLY.
   *  `pushPullActiveGestureRef.current` is the token of the one live gesture,
   *  minted in handlePushPullPick and retired to null in the gesture end's own
   *  `finally`, in the SAME uninterruptible step that releases the lock. A
   *  callback holding a mounted mode whose `gesture` is not this token is a
   *  closure over a DEAD MOUNT and is refused before it touches anything.
   *
   *  THE SUCCESS-COMMIT CLEANUP TAIL, enumerated (t0 = the last synchronous
   *  step of handlePushPullCommit's final continuation):
   *
   *    t0  history.execute -> setPushPullMode({kind:'none'}) [schedules only]
   *        -> setPushPullRefusal(null) -> void fullResync([ownerId]) [suspends
   *        at its first await] -> finally { token := null; lock := false }.
   *        This whole step is ONE synchronous job: nothing -- microtask or
   *        macrotask -- can interleave inside it. The token therefore dies
   *        BEFORE any queued callback runs, no matter how React schedules.
   *    t1  microtask drain: adapter callbacks already queued ahead of React's
   *        cleanup; fullResync's own continuations.
   *    t2  React commits the idle render; PushPullGizmo unmounts; its
   *        mount-once effect cleanup removes the 'change'/'dragging-changed'
   *        listeners, detaches and disposes the adapter.
   *    t3  fullResync's cache.ingest publishes the committed body.
   *
   *  (t1..t3 interleave freely; t0 precedes all of them.) EVERY path from a
   *  callback queued before t2 to paintPreviewBodyGuarded / cache.ingest, and
   *  the mechanism that refuses it:
   *
   *    (a) onChange (micro- or macrotask) -> runPushPullPreview(oldMounted):
   *        REFUSED by `mounted.gesture !== pushPullActiveGestureRef.current`,
   *        the FIRST statement -- before the lock check, before the generation
   *        is captured, before the throttle records a pendingDelta.
   *    (b) the shared AnchoredValueEntry's Apply path (a queued Enter or
   *        Apply-button click -- WO UI-79 F-A retired the gizmo's own
   *        onCommit seam; handlePushPullCommit is reached only this way now,
   *        never from 'dragging-changed') -> handlePushPullCommit: REFUSED by
   *        the same token check, before beginPushPullGestureEnd. (The lock
   *        cannot refuse it here: at t1 the lock is already free.)
   *    (c) Escape keydown / the still-rendered Cancel button -> the OLD render's
   *        handlePushPullCancel closure: REFUSED by its own token check, which
   *        is what stops it repainting `mode.baseHandle` over the commit.
   *    (d) the throttle's trailing re-fire, `void runPushPullPreview(mounted,
   *        pending)`: unreachable (its `finally` is generation-gated and the
   *        generation moved), and refused by (a) if it were ever reached.
   *    (e) a preview that started BEFORE t0 and is resuming after an await:
   *        NOT the token's job -- its token was live when it started. Refused
   *        by the GENERATION gate, at each of its three await boundaries
   *        (editFeature resolve, paintPreviewBodyGuarded's per-tessellate
   *        wrapper throw, the post-paint re-check). The two mechanisms are
   *        complementary and neither subsumes the other: the token validates
   *        the LIVENESS OF THE ASKER, the generation validates SURVIVAL ACROSS
   *        AN AWAIT. Both are individually mutation-bound (MT1/MT4 vs M1/MD).
   *    (f) the gizmo's own unmount at t2: `removeEventListener` runs BEFORE
   *        `detach()`/`dispose()` (PushPullGizmo.tsx's cleanup order), and
   *        handleChange early-returns on `!controls.object`, so cleanup itself
   *        emits nothing. No adapter change was needed for this fix.
   *
   *  HANDOFF, and why both mechanisms stay: the lock is true EXACTLY while an
   *  end is in flight, and over that window the token is still live (it retires
   *  in the same `finally` that clears the lock). So during the pending window
   *  the LOCK is the sole refusal (a),(b),(c) -- and after it, the TOKEN is.
   *  They hand off in one synchronous step, with no gap and no overlap, which
   *  is why removing either one fails a differently-named committed test rather
   *  than being masked by the other. */
  const pushPullActiveGestureRef = useRef<PushPullGesture | null>(null)
  const pushPullGestureSeqRef = useRef(0)

  /** WO UI-14A-R2: the ONE writer of pushPullGenerationRef, and the ONE
   *  acquirer of pushPullEndingRef. Deliberately synchronous and await-free:
   *  taking the lock, bumping the generation, and stealing the preview handle
   *  happen in a single uninterruptible step, so no gesture can observe a
   *  half-ended state. Returns null when a gesture end is ALREADY in flight
   *  (the caller must then do nothing at all -- not even a restore, which the
   *  in-flight end owns). On success returns the preview handle it stole; the
   *  caller now owns that handle's disposal. */
  const beginPushPullGestureEnd = useCallback((): { preview: BodyHandle | null } | null => {
    if (pushPullEndingRef.current) return null
    pushPullEndingRef.current = true
    const preview = pushPullPreviewHandleRef.current
    pushPullGenerationRef.current += 1
    pushPullPreviewHandleRef.current = null
    pushPullPreviewStateRef.current = { inFlight: false, pendingDelta: null }
    return { preview }
  }, [])

  /** WO INT-6A-R2 (INT-6A-R1 audit major: "substitutes absence of body-volume-IMP1 for absence of
   *  the complete Bodies row... the product trace agrees: ... refreshBodiesList still emits every
   *  bodyFeatureIds(dag) entry"): a body-producing node whose replay FAILED (scheduler status
   *  'failed') is excluded from the Bodies collection entirely -- not hidden, not represented by a
   *  sub-element proxy (the old volume-row-absence signal), the COMPLETE row is gone (Probe D
   *  surface 3, asserted by BodyListPanel's own `body-row-<id>` test id). The tree's own feature
   *  row keeps showing the failed node with its diagnostic (INT-6A-R1, unchanged, still closed) --
   *  this filter is scoped to the Bodies PANEL only. */
  const refreshBodiesList = useCallback((): void => {
    const client = clientRef.current
    // UI-6X (Operator B4): present only leaf body producers. Superseded ancestor
    // handles may be retained by older dress-ups for fast undo, but they are
    // history cache, not a second live body row. The hasBody gate preserves
    // INT-6A's failed-node rule: a refused child never hides its valid owner.
    const bodyIds = bodyFeatureIds(dag)
    const liveIds = liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id))
      .filter((id) => scheduler.statusOf(id) !== 'failed')
    const entries: BodyListEntry[] = projectBodyLineages(dag, bodyIds, liveIds).map(({ bodyId, lineageId }) => ({
      bodyId,
      lineageId,
      // The body's newest feature (what the Mass card already says), not the first one it was made by.
      name: featureLabel(dag, bodyId),
      visible: visibleRef.current.get(bodyId) ?? true,
    }))
    setBodies(entries)
    if (client === null) return
    for (const id of liveIds) {
      const handle = bodyHandlesRef.current.get(id)
      if (handle === undefined) continue
      client
        .measure(handle, 'volume')
        .then((r) => setBodies((prev) => prev.map((b) => (b.bodyId === id ? { ...b, volume: r.value } : b))))
        .catch(() => undefined)
    }
  }, [dag, scheduler])

  // VIEWPORT-BODY-PRESENTATION-UNIFY: Model retains theme and canvas policy,
  // while the shared viewport core owns the actual thin/fat edge technique.
  // Read the ref so async progressive paints never capture a stale theme.
  const bodyEdgeUsesFatLines = modeledBodyEdgeUsesFatLines(displayMode)
  const bodyEdgePresentationOptions = useCallback((featureId: string) => {
    const canvasEl = canvasRef.current
    const dpr = runtimeRef.current?.getPixelRatio?.() ?? rendererDpr()
    const row = findModelBodyGeometryRow(
      useCamStore.getState().project.geometry,
      featureId,
      modelItemId,
    )
    return modeledBodyEdgeOverlayOptions(DEFAULT_VIEWPORT_THEME, {
      // Hover/selection owns its separate fixed-color heavier overlay. The
      // resting edge alone follows this body's persisted paint as a uniform.
      vertexColors: false,
      ownsGeometry: false,
      resolution: {
        width: (canvasEl?.clientWidth || 1) * dpr,
        height: (canvasEl?.clientHeight || 1) * dpr,
      },
      userData: { workbenchFeatureId: featureId },
    }, displayMode, row?.color)
  }, [displayMode, modelItemId])

  const disposeBodyInteractionPresentation = useCallback((featureId: string): void => {
    const existing = bodyInteractionPresentationsRef.current.get(featureId)
    if (existing === undefined) return
    disposeInteractionOverlay(existing.object)
    bodyInteractionPresentationsRef.current.delete(featureId)
  }, [])

  /** Construct a complete body presentation without publishing it to the scene. */
  const createBodyMeshPair = useCallback((featureId: string, cachedBody: CachedBody): MeshPair => {
    cachedBody.geometry.userData[AO_OFF_THREAD_KEY] = true
    const material = createModeledBodyMaterial({ vertexColors: true })
    stylePreviewBodyMaterial(featureId, material)
    const pair = createBodyPresentationPair(
      cachedBody.geometry,
      material,
      cachedBody.edgeGeometry,
      bodyEdgePresentationOptions(featureId),
      { workbenchFeatureId: featureId },
    )
    // LATER-40: curved faces' outline from the camera in the edges-only display.
    attachBodySilhouette(pair.edgeLines, () => pair.mesh.geometry)
    setBodyPresentationVisible(pair, visibleRef.current.get(featureId) ?? true)
    return pair
  }, [bodyEdgePresentationOptions])

  // Swap an EXISTING body's topology overlay when display semantics cross the
  // native shaded <-> screen-space wireframe renderer boundary.
  // unregisterSectionable keys its stencil-cap bookkeeping by the MESH, so
  // re-registering without first unregistering would leak a duplicate cap
  // pair on every mode switch.
  // No-op if the body isn't in the scene yet (paintCachedBody's own
  // first-ingest path already builds the correct technique from the start).
  const rebuildBodyEdgeOverlay = useCallback((featureId: string, cachedBody: CachedBody): void => {
    const runtime = runtimeRef.current
    const existing = meshesRef.current.get(featureId)
    if (runtime === null || existing === undefined) return
    runtime.unregisterSectionable(existing.mesh, existing.edgeLines)
    runtime.removeObject(existing.edgeLines)
    disposeBodyEdgeOverlay(existing.edgeLines, { disposeMaterial: true })
    const edgeLines = createBodyEdgeOverlay(cachedBody.edgeGeometry, bodyEdgePresentationOptions(featureId))
    const bodyMesh = existing.mesh
    attachBodySilhouette(edgeLines, () => bodyMesh.geometry)
    edgeLines.visible = existing.mesh.visible && modeledBodyEdgesVisibleForMode(displayMode)
    meshesRef.current.set(featureId, { mesh: existing.mesh, edgeLines })
    runtime.addObject(edgeLines)
    runtime.registerSectionable(existing.mesh, edgeLines)
  }, [bodyEdgePresentationOptions, displayMode])

  // WO-3044: a body's AO bake lands from a worker after its paint; draw it again.
  useEffect(() => onBodyAoLanded(() => runtimeRef.current?.requestRender()), [])

  const ui4RepaintQueuedRef = useRef(false)
  const paintCachedBody = useCallback((featureId: string, cachedBody: CachedBody, phase?: TessPaintPhase): void => {
    const runtime = runtimeRef.current
    if (runtime === null) return
    // WO-3044: the AO bake runs in a worker, and not at all on the coarse pass (the
    // display pass that follows replaces this geometry and bakes it).
    // P2-31: the feature previews pass their phase too; they dropped it, so each coarse drag picture baked AO
    // on the page thread after its frame (one ~80-100 ms task per picture).
    cachedBody.geometry.userData[AO_OFF_THREAD_KEY] = true
    if (phase === 'coarse') cachedBody.geometry.userData[AO_SKIP_KEY] = true
    const theme = themeColorsRef.current
    attachHighlightAttributes(cachedBody, theme.body, theme.edge)
    // WO UI-13B: a fresh pristine snapshot on EVERY (re)ingest, mirroring
    // UI4Demo's own capturePristineGeometry call site exactly -- feeds the
    // VisibilityPanel's hide-face collapse (geometryVisibility.ts) via
    // repaintUi4Overlays below. Captured unconditionally (not gated on
    // whether the visibility panel is in use) since it is cheap (one
    // Float32Array copy) and must never be captured AFTER a collapse is
    // already applied (that file's own header warning).
    pristineGeometryRef.current.set(featureId, capturePristineGeometry(cachedBody))
    const existing = meshesRef.current.get(featureId)
    // UI-82 D2: frame the first body introduced into an empty viewport only.
    // Repaints, previews, and derived-feature commits must not move the camera
    // as their bounding boxes change; doing so makes the fixed face appear to
    // move even though the kernel keeps it at the same world coordinate.
    const shouldAutoFrame = existing === undefined && meshesRef.current.size === 0
    if (existing === undefined) {
      const { mesh, edgeLines } = createBodyMeshPair(featureId, cachedBody)
      // WO INT-6A-R3 (probe D surface 2, INT-6A-R2 audit major): tag both scene objects with the
      // owning featureId so hasSceneMesh below can identify them by AUTHORITATIVE scene membership
      // (runtime.scene.traverse) rather than by meshesRef presence -- the tag lives on the object
      // itself, so it can never diverge from what's actually in the scene the way a second
      // bookkeeping map could.
      meshesRef.current.set(featureId, { mesh, edgeLines })
      runtime.addObject(mesh)
      runtime.addObject(edgeLines)
      runtime.registerSectionable(mesh, edgeLines)
    } else {
      disposeBodyInteractionPresentation(featureId)
      existing.mesh.geometry = cachedBody.geometry
      syncBodyEdgeOverlayGeometry(existing.edgeLines, cachedBody.edgeGeometry)
      runtime.syncSectionGeometry(existing.mesh)
    }
    cachedBody.geometry.computeBoundingBox()
    const bb = cachedBody.geometry.boundingBox
    if (bb !== null && shouldAutoFrame) runtime.frameBox(bb.min, bb.max)
    runtime.requestRender()
    // WO UI-13B: every paint may change hover/selected/appearance/visibility
    // overlays for THIS body (its buffers were just replaced) -- trigger the
    // UI-4 repaint pass (defined below, after the measure/appearance session
    // hooks) via a tick bump rather than calling it directly (paintCachedBody
    // is defined before those hooks exist).
    // P2-31: during a handle drag only preview bodies paint, many per drag; the bump re-rendered the whole
    // Model screen per picture. Run the same repaint directly instead (once per task, after this paint).
    if (previewActivity.dragging() && ui4RepaintNowRef.current !== null) {
      if (!ui4RepaintQueuedRef.current) {
        ui4RepaintQueuedRef.current = true
        queueMicrotask(() => {
          ui4RepaintQueuedRef.current = false
          const repaint = ui4RepaintNowRef.current
          if (repaint !== null) withOneRender(runtimeRef.current, repaint)
        })
      }
      return
    }
    setUi4RepaintTick((t) => t + 1)
  }, [createBodyMeshPair, disposeBodyInteractionPresentation])

  const paintFeatureBody = useCallback(
    async (featureId: string, handle: BodyHandle): Promise<void> => {
      const client = clientRef.current
      if (client === null) return
      await progressiveTessellate(client, cacheRef.current, featureId, handle, (phase, cachedBody) => paintCachedBody(featureId, cachedBody, phase))
      // WO UI-13B: mirror this committed body into the UI-4 bridge session's
      // OWN tessellation cache too -- see this page's bridgeSessionRef doc
      // comment for why a SECOND tessellate call (rather than sharing
      // cacheRef.current) is the safe choice here. Gated to only run while a
      // UI-4 tool is actually active (activeUi4ToolRef, kept current by a
      // small effect below) so every OTHER existing dialog/toolbar flow pays
      // zero extra kernel cost -- the panels sync themselves against every
      // LIVE body the moment a tool is armed (see the activeUi4Tool effect).
      const bridge = bridgeSessionRef.current
      if (bridge !== null && activeUi4ToolRef.current !== 'none') {
        bridge.adoptBody(featureId, handle, featureId)
        await bridge.tessellateProgressive(featureId).catch(() => undefined)
      }
    },
    [paintCachedBody],
  )
  return {
    selectOffsetPlaneSource, selectOffsetPlaneSecondSource, pickOffsetPlaneSource, probeOffsetPlaneFaceSource,
    retargetOffsetPlaneToFace, pushPullPreviewHandleRef, pushPullPreviewStateRef, pushPullGenerationRef,
    pushPullAdoptionProbeRef, pushPullEndingRef, pushPullActiveGestureRef, pushPullGestureSeqRef,
    beginPushPullGestureEnd, refreshBodiesList, bodyEdgeUsesFatLines, bodyEdgePresentationOptions,
    disposeBodyInteractionPresentation, createBodyMeshPair, rebuildBodyEdgeOverlay, paintCachedBody,
    paintFeatureBody, probeOffsetPlaneFaceSourceImpl, retargetOffsetPlaneToFaceImpl,
    flipAwareOffsetPlaneDistance,
  }
}
