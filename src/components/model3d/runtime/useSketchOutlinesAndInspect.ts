// WO-3300 (UI M2 W2-7a): sketch outlines, measure, appearance, section, mass properties.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { FeatureDag, type DagNodeSnapshot } from '../../../doc'
import type { GeometrySnapshot } from '../../../geom'
import type { Diag, StableId } from '../../../geom/geom-service'
import { tessellateEllipse, tessellateEllipticalArc } from '../../../lib/sketch/ellipse'
import type { Sketch as CamSketch } from '../../../lib/sketch/sketcher'
import { type PlaneFrame, isDatumPlanePayload, type DatumPlanePayload, sketch3dIdFromNodeId, type Sketch3dNodePayload, type Sketch3dVec2, localToWorld } from '../../../sketch3d'
import { useCamStore } from '../../../store'
import { type CachedBody, type SelectionFilterMode, type RayLike, type PickThresholds, screenSpaceEdgePickThresholds, pickAcrossBodies, DEFAULT_PICK_THRESHOLDS } from '../../../viewport3d'
import { usePickHiddenEdges } from '../../../store/pickHiddenEdges'
import { sampleArcPoints } from '../../sketch3d-shared'
import { type RGB, useAppearanceSession } from '../appearance'
import { liveBodyFeatureIds, featureLabel } from '../bodyLineage'
import { BUILTIN_MATERIALS, type MassProperties, CUSTOM_MATERIAL_ID, materialById, computeMassProperties } from '../massProperties'
import { type SnapshotSource, useMeasureSession } from '../measure'
import { useSectionState } from '../section'
import { rectangleWorldCorners } from '../workbench/profileGeometry'
import { extractSketchProfile } from '../workbench/sketchProfile'
import { resolveSketchNodeParameters } from '../workbench/sketchParameters'
import { sketchSessionStore } from '../workbench/sketchSessionStore'
import { sweepPathCandidatesForSketch } from '../workbench/sweepPathPicker'
import { findModelBodyGeometryRow } from './camModelLink'
import type { WorkbenchScope4, WorkbenchLate } from './scope'
import { profileRecomputeGate, segmentOnWorldAxis, makeFinishedSketchOutline, FINISHED_SKETCH_COLOR, FINISHED_SKETCH_RENDER_ORDER, addFinishedSketchContrastUnderlay } from './sketchOutlinePaint'
import { isFinitePlaneFrame, framesEqual, bodyColorToHex } from './workbenchBasics'
import { useCallback, useMemo, useState, useRef, useEffect } from 'react'
import * as THREE from 'three'

export function useSketchOutlinesAndInspect(scope: Pick<WorkbenchScope4, 'appearanceStoreRef' | 'bodyHandlesRef' | 'booleanBodyPickRequestRef' | 'bridgeSession' | 'bumpUi4Repaint' | 'cacheRef' | 'canvasRef' | 'clientRef' | 'dag' | 'dagVersion' | 'extrudeTargetHoverAnnouncedRef' | 'extrudeTargetPickRequestRef' | 'meshesRef' | 'modelItemId' | 'pickEngineRef' | 'planeFrameOf' | 'runtimeRef' | 'runtimeState' | 'selectedId' | 'setBooleanBodyHoverId' | 'setBooleanBodyPickRole' | 'setExtrudeTargetHoverId' | 'setExtrudeTargetPickArmed' | 'sketchLinesRef' | 'snapshotsCacheRef' | 'workbenchText'>, late: WorkbenchLate) {
  const {
    appearanceStoreRef, bodyHandlesRef, booleanBodyPickRequestRef, bridgeSession, bumpUi4Repaint, cacheRef,
    canvasRef, clientRef, dag, dagVersion, extrudeTargetHoverAnnouncedRef, extrudeTargetPickRequestRef,
    meshesRef, modelItemId, pickEngineRef, planeFrameOf, runtimeRef, runtimeState, selectedId,
    setBooleanBodyHoverId, setBooleanBodyPickRole, setExtrudeTargetHoverId, setExtrudeTargetPickArmed,
    sketchLinesRef, snapshotsCacheRef, workbenchText
  } = scope
  /**
   * WO SKC-15C: THE ONE WRITER of a package sketch's `payload.regions`.
   *
   * `profile` is a pure function of (the sketch's local 2D entities, the plane's CURRENT frame). Both
   * inputs move: the user draws, and -- for a face sketch -- the plane itself follows the face it was
   * built on when a parent feature is edited (WO SKC-5 AC #3, "sketch plane follows the moved face").
   *
   * THE DEFECT THIS FIXES. SKC-15B wrote the profile exactly once, at Finish, from the frame the
   * session happened to open with, and reasoned that no regen changes were needed because "the regen
   * executor already skips a 'sketch' node whose payload has no `document`". That is true, and it is
   * the bug: the executor skipped the node, so nothing ever recomputed `profile.plane`. A base plane
   * never moves, so free-sketch could not see it. Routing sketch-on-face through the same payload
   * (the SKC-15C severing) turned SolidsWorkbenchPage.downstreamRegen.test.tsx red immediately -- the
   * downstream extrude stayed at the OLD plane after its parent face moved 15mm.
   *
   * Called from exactly two places -- the regen executor's 'sketch' branch and `finishPackageSketch`
   * -- so there is ONE definition of what a profile is and when it is valid, never two.
   *
   * REFUSALS ARE NOT FAILURES. An open or empty sketch is an ordinary, expected state (the user has
   * drawn three sides of a rectangle). The node stays `ok` and simply loses its profile; the
   * downstream extrude is then the thing that refuses BY NAME ("missing profile 'sketch3d:SK2'"). A
   * degraded plane (no resolved `lastGoodFrame`) is the same story with a different reason. Both
   * return a warning-severity diagnostic so the tree row can say so, and neither invents geometry.
   *
   * A STALE PROFILE IS WORSE THAN NO PROFILE: on any refusal the existing `profile` is DELETED, never
   * left behind. A profile computed against a frame the plane has since left would extrude a real
   * body in the wrong place, with nothing red anywhere.
   */
  const recomputeSketchProfileInDag = useCallback(
    async (targetDag: FeatureDag, nodeId: string, useTestGate: boolean): Promise<Diag[]> => {
      const frameOf = (planeNodeId: string | undefined): PlaneFrame | undefined => {
        if (planeNodeId === undefined) return undefined
        const planeNode = targetDag.getNode(planeNodeId)
        if (planeNode === undefined || !isDatumPlanePayload(planeNode.payload)) return undefined
        return (planeNode.payload as DatumPlanePayload).lastGoodFrame
      }
      const initial = targetDag.getNode(nodeId)
      if (initial === undefined) return []
      const initialPayload = initial.payload as { sketch?: CamSketch; planeNodeId?: string }
      if (initialPayload.sketch === undefined) return []

      // B-04 slice 2: named dimensions follow their parameters before the profile is read -- the ONE
      // re-solve the headless replay runs too. A sketch with no named dimension returns at once. The
      // sketch open in the editor is left alone: its session owns its document until Finish.
      const paramFrame = frameOf(initialPayload.planeNodeId)
      const paramDiagnostics: Diag[] = []
      if (isFinitePlaneFrame(paramFrame) && sketchSessionStore.getState().sketchNodeId !== nodeId) {
        const params = resolveSketchNodeParameters(targetDag, nodeId, paramFrame, late.gcsWrapperRef?.current ?? null)
        if (!params.ok) return params.diagnostics
        paramDiagnostics.push(...params.diagnostics)
      }
      const node = targetDag.getNode(nodeId) ?? initial
      const payload = node.payload as { sketch?: CamSketch; planeNodeId?: string }
      const sketch = payload.sketch
      if (sketch === undefined) return []

      const dropProfile = (): void => {
        const current = targetDag.getNode(nodeId)
        if (current === undefined || current.payload.regions === undefined) return
        const next = { ...current.payload }
        delete next.regions
        targetDag.setPayload(nodeId, next)
      }

      const frame = frameOf(payload.planeNodeId)
      if (!isFinitePlaneFrame(frame)) {
        dropProfile()
        return [{ code: 'REFERENCE_UNRESOLVED', severity: 'warning', params: { sketch: nodeId, reason: workbenchText('SolidsWorkbenchPage.theSketchPlaneHasNoResolvedFrame') } }]
      }

      // WO SKC-15C-R1 (M3): the test seam that lets a committed interleave open the stale window below.
      if (useTestGate && profileRecomputeGate !== null) await profileRecomputeGate()

      const rawId = sketch3dIdFromNodeId(nodeId) ?? nodeId
      const result = await extractSketchProfile(sketch, frame, rawId)

      // WO SKC-15C-R1 (M3): THE STALE-RESULT GUARD. `extractSketchProfile` awaits, and this ONE writer
      // is shared by Finish and regen -- so between the snapshot of `sketch`/`frame` above and this
      // write, a NEW session can reopen the same node and commit a different sketch (finish S0 -> reopen
      // -> commit S1), or a regen pass can move the plane. `result` was computed from the PRE-await
      // inputs; publishing it now would write profile(S0) onto sketch S1 (a real body in the wrong
      // shape/place, nothing red anywhere -- the M3 defect). The camera-pose owner fixed one symptom of
      // this race; this closes the shared DAG accept point. Identity-pin BOTH inputs across the await and
      // REFUSE BY NAME on any change: the fresh recompute the new session/regen will run owns the
      // profile. A refusal here is NOT a drop -- the current profile may already be S1's, and clobbering
      // it (even with delete) would be the same stale-write bug in reverse.
      const current = targetDag.getNode(nodeId)
      if (current === undefined) return []
      const currentFrame = frameOf((current.payload as { planeNodeId?: string }).planeNodeId)
      const inputChanged =
        current.payload.sketch !== sketch ||
        currentFrame === undefined ||
        !framesEqual(currentFrame, frame)
      if (inputChanged) {
        // REFUSE BY NAME (charter bar 2). `CANCELLED` is the existing DiagCode for "this computation
        // was superseded" (src/geom's DiagCode union is frozen; this is the member that fits). The
        // fresh recompute that the new session/regen pass will run owns the profile.
        return [{ code: 'CANCELLED', severity: 'info', params: { sketch: nodeId, reason: "sketch-or-plane-changed-under-extract" } }]
      }
      if (!result.ok) {
        dropProfile()
        // WO-3230: a sketch that encloses nothing but draws an open line/arc chain is a valid sweep
        // PATH. It still has no profile (regions stay absent, nothing pretends otherwise); it is
        // simply not a problem, so no warning. Read after the stale-result guard above, from the
        // same pinned sketch and frame, through the one path authority.
        const enclosesNothing = result.refusal.code === 'open-loop' || result.refusal.code === 'no-geometry'
        if (enclosesNothing && sweepPathCandidatesForSketch(nodeId, (id) => targetDag.getNode(id)).candidates.length > 0) return []
        return [{ code: 'OPEN_PROFILE', severity: 'warning', params: { sketch: nodeId, refusal: result.refusal.code, message: result.refusal.message } }]
      }
      targetDag.setPayload(nodeId, {
        ...current.payload,
        regions: result.regions,
      })
      return paramDiagnostics
    },
    [late],
  )

  const recomputeSketchProfile = useCallback(
    (nodeId: string): Promise<Diag[]> => recomputeSketchProfileInDag(dag, nodeId, true),
    [dag, recomputeSketchProfileInDag],
  )

  const drawSketch3dOutline = useCallback((node: DagNodeSnapshot): void => {
    const runtime = runtimeRef.current
    if (runtime === null) return
    const payload = node.payload as Sketch3dNodePayload
    const frame = planeFrameOf(payload.planeNodeId)
    if (frame === undefined) return
    const normalPoints: THREE.Vector3[] = []
    const constructionPoints: THREE.Vector3[] = []
    const axisAlignedPoints: THREE.Vector3[] = []
    let isConstruction = false
    // Q-77: a real (non-construction) segment on a world axis routes to the tinted on-axis group.
    const emitSegment = (a: THREE.Vector3, b: THREE.Vector3): void => {
      if (isConstruction) constructionPoints.push(a, b)
      else if (segmentOnWorldAxis(a, b)) axisAlignedPoints.push(a, b)
      else normalPoints.push(a, b)
    }
    const appendChain = (local: Sketch3dVec2[], closed: boolean): void => {
      for (let i = 0; i < local.length - 1; i++) {
        const a = localToWorld(frame, local[i])
        const b = localToWorld(frame, local[i + 1])
        emitSegment(new THREE.Vector3(a.x, a.y, a.z), new THREE.Vector3(b.x, b.y, b.z))
      }
      if (closed && local.length > 1) {
        const a = localToWorld(frame, local[local.length - 1])
        const b = localToWorld(frame, local[0])
        emitSegment(new THREE.Vector3(a.x, a.y, a.z), new THREE.Vector3(b.x, b.y, b.z))
      }
    }
    for (const entity of payload.document.entities) {
      isConstruction = entity.construction === true
      if (entity.kind === 'line') {
        const a = localToWorld(frame, entity.start)
        const b = localToWorld(frame, entity.end)
        emitSegment(new THREE.Vector3(a.x, a.y, a.z), new THREE.Vector3(b.x, b.y, b.z))
      } else if (entity.kind === 'circle') {
        appendChain(sampleArcPoints({ center: entity.center, radius: entity.radius, startAngle: 0, endAngle: Math.PI * 2 }), true)
      } else if (entity.kind === 'arc') {
        appendChain(sampleArcPoints(entity), false)
      }
      // No ellipse / elliptical-arc branch here (SKC-51 premise correction): `Sketch3dEntity`
      // (sketch3d/types.ts) has never had those variants and nothing anywhere constructs one -- CAM's
      // `Sketch` is the documented SUPERSET (workbenchSketchDocumentPort.ts:16-18: "round-tripping
      // would silently drop ... ellipses and elliptical arcs"), and every workbench-created sketch node
      // has carried `payload.sketch` (drawCamSketchOutline, below) since SKC-15C. This `payload.document`
      // path is the pre-severing legacy shape, kept only so an old persisted archive still renders.
    }
    const line = makeFinishedSketchOutline(normalPoints, constructionPoints, frame.origin, axisAlignedPoints)
    if (line === null) return
    // UI-81B: stamp the source node id, mirroring buildGenesisGlyph's own userData tag -- the
    // ownership-rule regression tests below assert the LIVE scene graph (which outline node ids are
    // actually present), not merely sketchLinesRef's bookkeeping, so a divergence between the two
    // (the exact shape of this WO's bug) is visible to a test instead of hidden behind the ref map.
    line.userData.workbenchSketchNodeId = node.id
    sketchLinesRef.current.set(node.id, line)
    runtime.addObject(line)
  }, [planeFrameOf])

  /**
   * WO SKC-15C: the outline of a PACKAGE sketch (`payload.sketch`, a CAM `Sketch`) drawn in the 3D
   * view once the session has ended -- the analogue of drawSketch3dOutline above for the model the
   * package actually edits. Inside a session the package's own `sketchLayer` renders the geometry;
   * this is what the user sees afterwards, and what makes a finished sketch a visible tree item
   * rather than an invisible payload.
   *
   * CONSTRUCTION GEOMETRY IS DRAWN, and dimmer. Explicit Project / Use normally creates real fixed
   * profile geometry, but the user can deliberately project while Construction is enabled.
   */
  const drawCamSketchOutline = useCallback(
    (node: DagNodeSnapshot): void => {
      const runtime = runtimeRef.current
      if (runtime === null) return
      const payload = node.payload as { sketch?: CamSketch; planeNodeId?: string }
      const sketch = payload.sketch
      if (sketch === undefined) return
      const frame = planeFrameOf(payload.planeNodeId)
      if (frame === undefined) return

      const normalPoints: THREE.Vector3[] = []
      const constructionPoints: THREE.Vector3[] = []
      const axisAlignedPoints: THREE.Vector3[] = []
      const projectedPoints: THREE.Vector3[] = []
      const projectedConstructionPoints: THREE.Vector3[] = []
      let isConstruction = false
      let isProjected = false
      // Q-77: a real (non-construction) segment lying on a world axis routes to the tinted on-axis
      // group; everything else stays normal/construction exactly as before.
      const emitSegment = (a: THREE.Vector3, b: THREE.Vector3): void => {
        if (isProjected && isConstruction) projectedConstructionPoints.push(a, b)
        else if (isProjected) projectedPoints.push(a, b)
        else if (isConstruction) constructionPoints.push(a, b)
        else if (segmentOnWorldAxis(a, b)) axisAlignedPoints.push(a, b)
        else normalPoints.push(a, b)
      }
      const push = (local: Sketch3dVec2[], closed: boolean): void => {
        for (let i = 0; i < local.length - 1; i++) {
          const a = localToWorld(frame, local[i])
          const b = localToWorld(frame, local[i + 1])
          emitSegment(new THREE.Vector3(a.x, a.y, a.z), new THREE.Vector3(b.x, b.y, b.z))
        }
        if (closed && local.length > 1) {
          const a = localToWorld(frame, local[local.length - 1])
          const b = localToWorld(frame, local[0])
          emitSegment(new THREE.Vector3(a.x, a.y, a.z), new THREE.Vector3(b.x, b.y, b.z))
        }
      }

      for (const entity of sketch.entities) {
        // Charter item 3: a NaN coordinate compares false against every `> tol` guard in BOTH
        // directions. A NaN vertex here would poison the BufferGeometry's bounding sphere and make
        // three.js silently drop the whole outline (and every later frustum cull against it).
        // Skip the entity, never the whole outline, and never emit the NaN.
        isConstruction = entity.construction === true
        isProjected = entity.provenance === 'projected'
        if (entity.kind === 'line') {
          if (!Number.isFinite(entity.start.x + entity.start.y + entity.end.x + entity.end.y)) continue
          push([entity.start, entity.end], false)
        } else if (entity.kind === 'circle') {
          if (!Number.isFinite(entity.center.x + entity.center.y + entity.radius) || entity.radius <= 0) continue
          push(sampleArcPoints({ center: entity.center, radius: entity.radius, startAngle: 0, endAngle: Math.PI * 2 }), true)
        } else if (entity.kind === 'arc') {
          if (!Number.isFinite(entity.center.x + entity.center.y + entity.radius + entity.startAngle + entity.endAngle) || entity.radius <= 0) continue
          push(sampleArcPoints(entity), false)
        } else if (entity.kind === 'ellipse') {
          if (
            !Number.isFinite(entity.center.x + entity.center.y + entity.majorRadius + entity.minorRadius + entity.rotation) ||
            entity.majorRadius <= 0 || entity.minorRadius <= 0
          ) continue
          // tessellateEllipse closes the ring with a DUPLICATE final point (== the first); drop it and
          // let `push(..., true)` re-close via the identical start vertex, exactly like the profile
          // builder's tessellatedLineEntities (workbench/sketchProfile.ts) does for the same sampler.
          const ring = tessellateEllipse(entity)
          ring.pop()
          push(ring, true)
        } else if (entity.kind === 'elliptical-arc') {
          if (
            !Number.isFinite(
              entity.center.x + entity.center.y + entity.majorRadius + entity.minorRadius +
              entity.rotation + entity.startParam + entity.endParam,
            ) || entity.majorRadius <= 0 || entity.minorRadius <= 0
          ) continue
          // Open chain: both true arc endpoints are kept, no fabricated closing segment.
          push(tessellateEllipticalArc(entity, entity.startParam, entity.endParam), false)
        }
        // point / spline / text: no outline contribution (they never bake to a loop).
      }
      const line = makeFinishedSketchOutline(
        normalPoints,
        constructionPoints,
        frame.origin,
        axisAlignedPoints,
        projectedPoints,
        projectedConstructionPoints,
      )
      if (line === null) return
      // UI-81B: see drawSketch3dOutline's identical tag for why.
      line.userData.workbenchSketchNodeId = node.id
      sketchLinesRef.current.set(node.id, line)
      runtime.addObject(line)
    },
    [planeFrameOf],
  )

  /**
   * Dispatch on the sketch node's PAYLOAD SHAPE. Three shapes exist and each has exactly one
   * renderer; there is no fall-through.
   *
   *   `payload.sketch`    a CAM `Sketch` -- every sketch this page creates since WO SKC-15C.
   *   `payload.document`  a `Sketch3dDocument` -- the sketch3d model. No workbench path creates one
   *                       any more (the severing); this branch survives because the model, its
   *                       regen executor and its lab page do, and a document node arriving from a
   *                       persisted archive must render rather than crash.
   *   rectangle fields    the 'New sketch' rectangle dialog's own node shape.
   *
   * WO SKC-15C, a defect fixed in passing: before this dispatch, a `payload.sketch` node fell
   * through to the rectangle branch, which read `payload.plane/width/height/offset` as `undefined`
   * and handed `NaN` corners to `rectangleWorldCorners` -> a NaN-filled BufferGeometry added to the
   * live scene on every resync. The rectangle branch now VALIDATES its own fields and refuses by
   * name instead of emitting NaN, so a fourth payload shape appearing later fails loudly in the
   * console rather than quietly poisoning the scene graph.
   */
  const drawSketchOutline = useCallback(
    (node: DagNodeSnapshot): void => {
      const runtime = runtimeRef.current
      if (runtime === null) return
      if (typeof node.payload.sketch === 'object' && node.payload.sketch !== null) {
        drawCamSketchOutline(node)
        return
      }
      if (typeof node.payload.document === 'object' && node.payload.document !== null) {
        drawSketch3dOutline(node)
        return
      }
      const plane = node.payload.plane as 'xy' | 'xz' | undefined
      const width = node.payload.width as number | undefined
      const height = node.payload.height as number | undefined
      const offset = node.payload.offset as number | undefined
      if (
        (plane !== 'xy' && plane !== 'xz') ||
        !Number.isFinite(width) || !Number.isFinite(height) || !Number.isFinite(offset)
      ) {
        console.error(
          workbenchText('SolidsWorkbenchPage.solidsworkbenchpageDrawSketchOutlineSketchNodeHasNoRenderablePayload', { id: String(node.id) }) +
            workbenchText('SolidsWorkbenchPage.noSketchNoDocumentAndNoValidRectangleFields'),
        )
        return
      }
      const corners = rectangleWorldCorners({ sketchId: node.id, plane, width: width as number, height: height as number, offset: offset as number })
      const points = corners.map((c) => new THREE.Vector3(c.x, c.y, c.z))
      const geometry = new THREE.BufferGeometry().setFromPoints(points)
      const material = new THREE.LineBasicMaterial({
        color: FINISHED_SKETCH_COLOR,
        toneMapped: false,
        transparent: true,
        opacity: 1,
      })
      // Q-77: same on-top treatment as makeFinishedSketchOutline so a legacy rectangle sketch on the
      // axes stays visible too.
      material.depthTest = false
      material.depthWrite = false
      const line = new THREE.Line(geometry, material)
      line.renderOrder = FINISHED_SKETCH_RENDER_ORDER
      line.frustumCulled = false
      const pairedPoints: THREE.Vector3[] = []
      for (let index = 0; index < points.length - 1; index += 1) {
        pairedPoints.push(points[index], points[index + 1])
      }
      addFinishedSketchContrastUnderlay(line, pairedPoints)
      sketchLinesRef.current.set(node.id, line)
      runtime.addObject(line)
    },
    [drawSketch3dOutline, drawCamSketchOutline],
  )

  // WO SKC-15C (THE SEVERING): `updateSketchHoverHighlight` -- this page's own hovered-entity
  // highlight, a SECOND sketch feedback painter -- is deleted. THE Sketcher package's
  // `sketchLayer.setHover()` paints hover feedback, from inside the module that decides what is
  // hovered. Two painters over one hover state is the exact "A-1 divergence vector" the sketch
  // critic named, and the one src/tests/sketch/oneSketchPointerOwner.test.ts rule (c) exists to
  // forbid inside the CAM ecosystem; the workbench now honours it too.

  // ---------------------------------------------------------------------
  // WO UI-13B: UI-4 panel suite (measure / appearance / visibility /
  // section / mass properties) -- wired against this page's REAL bodies
  // per UI4Demo.tsx's own pattern (see bridgeSessionRef's doc comment above
  // for the two-cache rationale).
  // ---------------------------------------------------------------------

  // WO UI-51A-R2 (CLASS CLOSURE): this is a REAL pick-candidate list -- both
  // useMeasureSession and useAppearanceSession feed it straight into
  // session.pick() (pickAcrossBodies), which raycasts by geometry-cache
  // membership only and does NOT consult mesh.visible (multiBodyPick.ts's own
  // header comment: "Bodies not present in the cache... are silently
  // skipped", nothing about visibility). A superseded body's mesh stays
  // .visible=false but its geometry stays cached for fast undo, so the RAW
  // bodyFeatureIds(dag) superset let a click land on an invisible, already-
  // consumed body's stale geometry instead of its live descendant -- a
  // "ghost pick" version of the same raw-vs-live gap the Boolean bypass
  // audit found. liveBodyFeatureIds is the SAME liveness source every other
  // pick-candidate call site in this file already uses.
  const liveBodyIds = useCallback((): string[] => liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id)), [dag])

  // WO-2077: cached history and owner-locked candidates are NOT the rendered
  // occluders. Read presentation at each pick, after preview/edit/isolate repaint.
  // Preview bodies live in this cache too, even though they have no DAG node.
  // Unshaded draws every edge on top and Translucent shows edges through the
  // fill, so in those modes no face hides an edge (WO-2077 audit 5). The mode is
  // read through its ref: GeomBridgeSession keeps this function from mount.
  const renderedPickBodies = useCallback((): CachedBody[] => {
    const mode = late.displayModeRef.current
    if (mode === 'unshaded' || mode === 'translucent') return []
    return [...meshesRef.current].flatMap(([id, pair]) => {
      const body = cacheRef.current.get(id)
      return pair.mesh.visible && body !== undefined ? [body] : []
    })
  }, [])

  const snapshotSource: SnapshotSource = useMemo(
    () => ({
      async snapshotsFor(bodyId: string, body: CachedBody): Promise<Record<StableId, GeometrySnapshot>> {
        const cacheKey = `${bodyId}@${body.version}`
        const cached = snapshotsCacheRef.current.get(cacheKey)
        if (cached !== undefined) return cached
        const client = clientRef.current
        const handle = bodyHandlesRef.current.get(bodyId)
        if (client === null || handle === undefined) return {}
        const snaps = await client.snapshotsFor(handle)
        snapshotsCacheRef.current.set(cacheKey, snaps)
        return snaps
      },
    }),
    [],
  )

  const [measureFilterMode, setMeasureFilterMode] = useState<SelectionFilterMode>('face')
  const workbenchPickThresholds = useCallback(
    (ray: RayLike, filter: SelectionFilterMode): PickThresholds | undefined => {
      if (filter !== 'edge') return undefined
      // P10-13: the view toolbar's "pick hidden edges" filter, read at each pick
      const throughFaces = usePickHiddenEdges.getState().on
      const fallback = throughFaces ? { ...DEFAULT_PICK_THRESHOLDS, edgeThroughFaces: true } : undefined
      const runtime = runtimeRef.current
      const canvas = canvasRef.current
      if (runtime === null || canvas === null) return fallback
      const cssHeight = canvas.getBoundingClientRect().height || canvas.clientHeight
      // A pre-layout/jsdom canvas has no usable pixel scale. Keep the
      // historical fixed-world lower-level default until a real viewport
      // height exists; production pointer events only arrive after layout.
      if (!Number.isFinite(cssHeight) || cssHeight <= 0) return fallback
      const screen = screenSpaceEdgePickThresholds(runtime.camera, cssHeight, ray)
      return throughFaces ? { ...screen, edgeThroughFaces: true } : screen
    },
    [],
  )
  const measure = useMeasureSession({
    session: bridgeSession,
    snapshotSource,
    liveBodyIds,
    filterMode: measureFilterMode,
    pickThresholds: workbenchPickThresholds,
    onChanged: bumpUi4Repaint,
  })
  const persistBodyColor = useCallback((bodyId: string, color: RGB | undefined): void => {
    const store = useCamStore.getState()
    const row = findModelBodyGeometryRow(store.project.geometry, bodyId, modelItemId)
    if (row === undefined) return
    store.updateGeometryColor(row.id, color === undefined ? undefined : bodyColorToHex(color))
  }, [modelItemId])
  const appearance = useAppearanceSession({
    session: bridgeSession,
    appearance: appearanceStoreRef.current,
    liveBodyIds,
    onChanged: bumpUi4Repaint,
    onBodyColorChanged: persistBodyColor,
  })
  const section = useSectionState({ runtime: runtimeState })

  // WO UI-13B (mass properties, mirrors UI4Demo's own effect): defaults to
  // whichever body-feature is currently tree-selected, falling back to the
  // first live body -- `massBodySelectId` lets the docked panel's own
  // <select> override that default explicitly.
  const [massBodySelectId, setMassBodySelectId] = useState<string | null>(null)
  const massBodyCandidateIds = liveBodyIds()
  const massBodyId =
    massBodySelectId !== null && massBodyCandidateIds.includes(massBodySelectId)
      ? massBodySelectId
      : (selectedId !== null && massBodyCandidateIds.includes(selectedId) ? selectedId : (massBodyCandidateIds[0] ?? null))
  // Design tree (11-01): mass properties start with the document's material, and follow it when
  // the Document group changes it (a pick in the panel holds until then)
  const docMaterialId = useCamStore((s) => s.project.designSettings?.materialId) ?? BUILTIN_MATERIALS[0].id
  const [materialId, setMaterialId] = useState<string>(docMaterialId)
  const [lastDocMaterialId, setLastDocMaterialId] = useState(docMaterialId)
  if (lastDocMaterialId !== docMaterialId) { setLastDocMaterialId(docMaterialId); setMaterialId(docMaterialId) }
  const [customDensity, setCustomDensity] = useState(2.7)
  const [massProps, setMassProps] = useState<MassProperties | null>(null)
  const [massBusy, setMassBusy] = useState(false)
  // WO-1455: measure('volume') refuses BY NAME (geom-engine.ts) when the body
  // is an open shell rather than a closed solid. The panel shows no numbers
  // and no replacement text for it (console rule) -- the refusal is named
  // once on the console instead (see the catch block below). Tracks the last
  // body id a refusal was already posted for, so a re-run of this effect for
  // an UNRELATED dependency change (materialId/customDensity) while the same
  // body stays refused does not re-post the same line.
  const lastRefusalNotifiedBodyIdRef = useRef<string | null>(null)

  useEffect(() => {
    const client = clientRef.current
    const handle = massBodyId !== null ? bodyHandlesRef.current.get(massBodyId) : undefined
    if (client === null || massBodyId === null || handle === undefined) {
      setMassProps(null)
      setMassBusy(false)
      return
    }
    let cancelled = false
    const handleIsCurrent = (): boolean =>
      !cancelled && bodyHandlesRef.current.get(massBodyId) === handle
    setMassBusy(true)
    void (async () => {
      try {
        const density = materialId === CUSTOM_MATERIAL_ID ? customDensity : (materialById(materialId)?.densityGPerCm3 ?? customDensity)
        const volumeResult = await client.measure(handle, 'volume')
        if (!handleIsCurrent()) return
        const cached = cacheRef.current.get(massBodyId)
        if (cached === undefined) {
          setMassBusy(false)
          return
        }
        const snaps = await client.snapshotsFor(handle)
        if (!handleIsCurrent()) return
        const hasCurvedFaces = Object.values(snaps).some((s) => s.type !== 'plane')
        const props = computeMassProperties(cached, volumeResult.value, density, hasCurvedFaces)
        setMassProps(props)
        lastRefusalNotifiedBodyIdRef.current = null
        setMassBusy(false)
      } catch (err) {
        // Regeneration can dispose and replace a body handle between the two
        // awaited kernel calls. The new dagVersion effect owns the replacement;
        // the stale request must retire without an unhandled rejection.
        if (!handleIsCurrent()) return
        setMassProps(null)
        const message = err instanceof Error ? err.message : String(err)
        // WO-1455: the panel shows no numbers and no replacement text for a
        // refused body (console rule) -- name it on the console instead, once
        // per body rather than once per effect re-run.
        if (message.includes('is not a closed solid') && lastRefusalNotifiedBodyIdRef.current !== massBodyId) {
          lastRefusalNotifiedBodyIdRef.current = massBodyId
          useCamStore.getState().addConsoleEvent({
            severity: 'warning',
            source: 'model',
            message: workbenchText('SolidsWorkbenchPage.massPropertiesRefusedForTheBodyIsNotA', { value1: String(featureLabel(dag, massBodyId)) }),
          })
        }
        setMassBusy(false)
      }
    })()
    return () => {
      cancelled = true
    }
    // dagVersion: a regen may replace massBodyId's handle/geometry under the
    // same feature id -- re-read on every regen, same reasoning as UI4Demo's
    // own bodyVersion dep.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [massBodyId, materialId, customDensity, dagVersion])

  /** Screen-space -> world ray, reusing runtimeRef/canvasRef exactly like
   *  handlePushPullPick/handleDressUpPick's own inline math above -- shared
   *  here since the measure/appearance canvas handlers below need the same
   *  computation and there are now three call sites of it. */
  const computeUi4Ray = useCallback((clientX: number, clientY: number): RayLike | null => {
    const canvas = canvasRef.current
    const runtime = runtimeRef.current
    if (canvas === null || runtime === null) return null
    const rect = canvas.getBoundingClientRect()
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1
    const ndcY = -(((clientY - rect.top) / rect.height) * 2 - 1)
    return runtime.screenToRay(ndcX, ndcY)
  }, [])

  const handleBooleanBodyPickHover = useCallback(
    (event: { clientX: number; clientY: number }): void => {
      const request = booleanBodyPickRequestRef.current
      const pickEngine = pickEngineRef.current
      const ray = computeUi4Ray(event.clientX, event.clientY)
      if (request === null || pickEngine === null || ray === null) {
        setBooleanBodyHoverId(null)
        return
      }
      const excluded = new Set(request.excludedIds)
      const candidateIds = liveBodyFeatureIds(
        dag,
        (id) => bodyHandlesRef.current.has(id) && !excluded.has(id),
      )
      const hit = pickAcrossBodies(cacheRef.current, pickEngine, candidateIds, ray, 'body')
      setBooleanBodyHoverId(hit?.kind === 'body' ? hit.bodyId : null)
    },
    [computeUi4Ray, dag],
  )

  const handleBooleanBodyPick = useCallback(
    (event: { clientX: number; clientY: number }): void => {
      const request = booleanBodyPickRequestRef.current
      const pickEngine = pickEngineRef.current
      const ray = computeUi4Ray(event.clientX, event.clientY)
      if (request === null || pickEngine === null || ray === null) return
      const excluded = new Set(request.excludedIds)
      const candidateIds = liveBodyFeatureIds(
        dag,
        (id) => bodyHandlesRef.current.has(id) && !excluded.has(id),
      )
      const hit = pickAcrossBodies(cacheRef.current, pickEngine, candidateIds, ray, 'body')
      if (hit === null || hit.kind !== 'body') return

      booleanBodyPickRequestRef.current = null
      setBooleanBodyPickRole(null)
      setBooleanBodyHoverId(null)
      request.onPicked(hit.bodyId)
    },
    [computeUi4Ray, dag],
  )

  // MW-PICKS-1: hover/click handlers ported from handleBooleanBodyPickHover/
  // handleBooleanBodyPick just above -- identical ray/candidate resolution,
  // single role. The hover branch adds the contextual-feedback console line
  // (dedup'd to hover-CHANGE via extrudeTargetHoverAnnouncedRef, not every
  // pointermove frame) that Boolean's own hover handler does not post --
  // Boolean's visual feedback (status readout + body highlight) predates the
  // 2026-07-25 console rule; this ports the callback pattern AND adds the
  // rule's console line, it does not retrofit Boolean.
  const handleExtrudeTargetPickHover = useCallback(
    (event: { clientX: number; clientY: number }): void => {
      const request = extrudeTargetPickRequestRef.current
      const pickEngine = pickEngineRef.current
      const ray = computeUi4Ray(event.clientX, event.clientY)
      if (request === null || pickEngine === null || ray === null) {
        setExtrudeTargetHoverId(null)
        return
      }
      const excluded = new Set(request.excludedIds)
      const candidateIds = liveBodyFeatureIds(
        dag,
        (id) => bodyHandlesRef.current.has(id) && !excluded.has(id),
      )
      const hit = pickAcrossBodies(cacheRef.current, pickEngine, candidateIds, ray, 'body')
      const hoveredId = hit?.kind === 'body' ? hit.bodyId : null
      setExtrudeTargetHoverId(hoveredId)
      if (hoveredId !== extrudeTargetHoverAnnouncedRef.current) {
        extrudeTargetHoverAnnouncedRef.current = hoveredId
        if (hoveredId !== null) {
          useCamStore.getState().addConsoleEvent({
            severity: 'info', source: 'workbench',
            message: workbenchText('SolidsWorkbenchPage.pickABodyForTheExtrudeToCombineInto2', { value1: String(featureLabel(dag, hoveredId)) }),
          })
        }
      }
    },
    [computeUi4Ray, dag],
  )

  const handleExtrudeTargetPick = useCallback(
    (event: { clientX: number; clientY: number }): void => {
      const request = extrudeTargetPickRequestRef.current
      const pickEngine = pickEngineRef.current
      const ray = computeUi4Ray(event.clientX, event.clientY)
      if (request === null || pickEngine === null || ray === null) return
      const excluded = new Set(request.excludedIds)
      const candidateIds = liveBodyFeatureIds(
        dag,
        (id) => bodyHandlesRef.current.has(id) && !excluded.has(id),
      )
      const hit = pickAcrossBodies(cacheRef.current, pickEngine, candidateIds, ray, 'body')
      if (hit === null || hit.kind !== 'body') return

      extrudeTargetPickRequestRef.current = null
      setExtrudeTargetPickArmed(false)
      setExtrudeTargetHoverId(null)
      extrudeTargetHoverAnnouncedRef.current = null
      useCamStore.getState().addConsoleEvent({
        severity: 'success', source: 'workbench',
        message: workbenchText('SolidsWorkbenchPage.extrudeTargetSetTo', { value1: String(featureLabel(dag, hit.bodyId)) }),
      })
      request.onPicked(hit.bodyId)
    },
    [computeUi4Ray, dag],
  )
  return {
    recomputeSketchProfileInDag, recomputeSketchProfile, drawSketch3dOutline, drawCamSketchOutline,
    drawSketchOutline, liveBodyIds, renderedPickBodies, snapshotSource, measureFilterMode,
    setMeasureFilterMode, workbenchPickThresholds, measure, persistBodyColor, appearance, section,
    massBodySelectId, setMassBodySelectId, massBodyCandidateIds, massBodyId, materialId, setMaterialId,
    customDensity, setCustomDensity, massProps, setMassProps, massBusy, setMassBusy,
    lastRefusalNotifiedBodyIdRef, computeUi4Ray, handleBooleanBodyPickHover, handleBooleanBodyPick,
    handleExtrudeTargetPickHover, handleExtrudeTargetPick,
  }
}
