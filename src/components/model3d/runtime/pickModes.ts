// WO-3300 (UI M2 W2-7a): pick modes (profile, dress-up, resize hole) and their kernel requests.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.
import { FeatureDag, type RollbackMarker } from '../../../doc'
import type { ProfileRegion, StableId, Vec3, BodyHandle, FaceEditRequest, OpResult, FeatureVerdict } from '../../../geom/geom-service'
import type { HoleStepDiameterEditRequest, HoleDepthEditRequest, ReliefEditRequest } from '../../../geom/worker/geom-engine'
import type { BooleanBodyParameters } from '../../../mesh/edit'
import { stepFromMesh } from '../../../mesh/stepFromMesh'
import { importStl } from '../../../mesh/stl'
import type { ReliefKernelFields } from '../../../relief/reliefFeature'
import { localToWorld } from '../../../sketch3d'
import { featureLabel } from '../bodyLineage'
import type { DraftFaceFrame } from '../dialogs/dressUpGeometry'
import { parseHoleMove } from '../dialogs/MoveHoleEntry'
import { type ResizeHoleFeaturePayload, validateHoleDepth, validateResizeDiameter } from '../dialogs/ResizeHoleDialog'
import type { WorkbenchViewName } from '../sceneRuntime'
import type { ProfilePickRequest, ProfilePickResult } from '../workbench/profileRegionPicker'
import type { StlToolSession } from '../workbench/useStlToolSession'
import type { DialogState, PushPullMode } from './previewTypes'
import { PROFILE_PICK_RENDER_ORDER } from './sketchOutlinePaint'
import { workbenchText, mirrorText, featurePatternText, bodyCopiesText } from './workbenchBasics'
import { isNewUiOn } from '../../../ui2/newUiSwitch'
import { resolveMessage } from '../../../notices'
import * as THREE from 'three'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'

export type ProfilePickMode = {
  request: ProfilePickRequest
  selected: ProfilePickResult[]
  hoveredKey: string | null
}

export function profileRegionOutlinePoints(profile: ProfileRegion): THREE.Vector3[] {
  const points: THREE.Vector3[] = []
  const world = (point: readonly [number, number]): THREE.Vector3 => {
    const mapped = localToWorld(profile.plane, { x: point[0], y: point[1] })
    return new THREE.Vector3(mapped.x, mapped.y, mapped.z)
  }
  const emit = (a: readonly [number, number], b: readonly [number, number]): void => {
    points.push(world(a), world(b))
  }

  for (const loop of profile.loops) {
    for (const segment of loop) {
      if (segment.kind === 'line') {
        emit(segment.a, segment.b)
        continue
      }
      let span = segment.ccw ? segment.a1 - segment.a0 : segment.a0 - segment.a1
      while (span <= 0) span += Math.PI * 2
      while (span > Math.PI * 2 + 1e-9) span -= Math.PI * 2
      const steps = Math.max(12, Math.ceil(span / (Math.PI / 32)))
      let previous: readonly [number, number] = [
        segment.c[0] + Math.cos(segment.a0) * segment.r,
        segment.c[1] + Math.sin(segment.a0) * segment.r,
      ]
      for (let step = 1; step <= steps; step++) {
        const angle = segment.ccw
          ? segment.a0 + span * (step / steps)
          : segment.a0 - span * (step / steps)
        const next: readonly [number, number] = [
          segment.c[0] + Math.cos(angle) * segment.r,
          segment.c[1] + Math.sin(angle) * segment.r,
        ]
        emit(previous, next)
        previous = next
      }
    }
  }
  return points
}

export function makeProfileRegionPickOutline(profile: ProfileRegion, color: number, width: number): LineSegments2 | null {
  const points = profileRegionOutlinePoints(profile)
  if (points.length < 2) return null
  const geometry = new LineSegmentsGeometry()
  geometry.setPositions(points.flatMap((point) => [point.x, point.y, point.z]))
  const material = new LineMaterial({
    color,
    linewidth: width,
    worldUnits: false,
    toneMapped: false,
    transparent: true,
    opacity: 1,
    depthTest: false,
    depthWrite: false,
  })
  material.resolution.set(
    Math.max(1, typeof window === 'undefined' ? 1 : window.innerWidth),
    Math.max(1, typeof window === 'undefined' ? 1 : window.innerHeight),
  )
  const outline = new LineSegments2(geometry, material)
  outline.computeLineDistances()
  outline.renderOrder = PROFILE_PICK_RENDER_ORDER
  outline.frustumCulled = false
  return outline
}

export function disposeProfileRegionPickOutline(outline: THREE.Object3D): void {
  outline.traverse((object) => {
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
}

/** WO UI-13A (INT-5 gate-premise catch): the dress-up/hole toolbar toggles'
 *  own in-viewport pick-accumulate state, parallel to PushPullMode above --
 *  reuses the SAME PickEngine/pickAcrossBodies primitives push-pull's
 *  single-shot pick already established (handlePushPullPick), generalized
 *  from "one pick, mount" to "accumulate picks until Done" for fillet/
 *  chamfer (edges) and shell/draft (faces); 'hole' stays single-shot (one
 *  face + one point is enough to open its dialog, which computes any
 *  further linear/circular points itself -- see HoleDialog.tsx). */
export type DressUpFeature = 'fillet' | 'chamfer' | 'shell' | 'draft' | 'hole'
export type DressUpPickMode =
  | { kind: 'none' }
  /** P1-91: `note` is the tool's line when the selection made before it did not fit (says why). */
  | { kind: 'arm'; feature: DressUpFeature; draftStep?: 'neutral'; note?: string }
  | {
      kind: 'armed'
      feature: DressUpFeature
      ownerId: string
      ids: string[]
      /** UI-91: Draft alone is a two-role picker. Other dress-up tools keep
       * their unchanged one-stage accumulated selection. */
      draftStep?: 'neutral' | 'faces'
      /** GEO-18: real world-space frames captured for selected Draft faces. */
      draftFaceFrames?: Record<string, DraftFaceFrame>
      /** UI-107: present only while reselecting the owner-body edges of an
       * existing Fillet. The picker remains locked to ownerId, while the
       * rendered live leaf named here is hidden only for this edit session. */
      editFeatureId?: string
      presentationSourceId?: string
      /** P1-91: the line when picks of the wrong kind were left out of the selection it started with. */
      note?: string
    }

/** WO UI-58 (Operator verdict, T-UI5-PUSHPULL-RESIZE step 3): the resize-hole
 *  armed pick mode -- modeled on DressUpPickMode's {kind:'none'|'arm'|
 *  'armed'} SHAPE only, its own distinct mode name ('resize-hole', since the
 *  literal 'hole' is taken by add-hole above, P8). Deliberately NOT modeled
 *  on dressUp's owner-locking transition: per the WO's P5, resize-hole stays
 *  open to EVERY live body on every hover/click, so 'armed' carries the
 *  CURRENTLY SELECTED hole (driving the anchored value entry), not a locked
 *  candidate-body restriction -- handlePickHover's own resize-hole branch
 *  below never narrows its candidate list by this mode's ownerId the way
 *  dress-up's own branch narrows by dressUpPickMode.ownerId. */
export type ResizeHolePickMode =
  | { kind: 'none' }
  | { kind: 'arm'; field?: 'depth' | 'move' }
  | {
      kind: 'armed'
      ownerId: string
      featureKey: string
      faceIds: StableId[]
      currentDiameter: number
      /** WO-2091: 'depth' = the entry edits the hole's depth, not its diameter. */
      field?: 'depth' | 'move'
      /** WO-2762: the counterbore wall was picked - the entry edits that step
       *  alone; currentDiameter/currentDepth are the counterbore's. */
      step?: 'counterbore'
      /** WO-2091: the recognized depth (mm, from the entry opening) and whether
       *  the hole is through -- carried so the Depth/Diameter switch is instant. */
      currentDepth?: number
      currentThrough?: boolean
      /** WO-2091: the STORED depth draft of a depth node being edited. */
      editInitialDepth?: string
      anchorPoint: Vec3
      draft: string
      preview: ResizeHolePreviewState
      /** BK-174: set only when this armed selection was reached via
       *  FeatureTree Edit on an EXISTING resizeHole node -- Apply then
       *  rewrites that SAME node (EditFeaturePayloadCommand) instead of
       *  inserting a new one. See handleEditResizeHole's own doc comment. */
      editFeatureId?: string
      /** BK-174: the STORED newDiameter from the node being edited --
       *  prefills the anchored entry's draft with what was last typed,
       *  instead of the live currentDiameter (which requires a different
       *  value to be valid, per validateResizeDiameter). */
      editInitialMove?: string
      editInitialDiameter?: number
    }

export type ResizeHolePreviewState =
  | { readonly status: 'idle'; readonly message: string }
  | { readonly status: 'pending'; readonly message: string }
  | { readonly status: 'ready'; readonly message: string }
  | { readonly status: 'refused'; readonly message: string }
  | { readonly status: 'applying'; readonly message: string }

export interface ResizeHolePreviewIntent {
  readonly featureId: string
  readonly payload: ResizeHoleFeaturePayload
}

/** WO-2091: Hole depth rides the Resize hole pick, preview and history node.
 *  A depth node's payload carries these beside its (unchanged) diameter;
 *  `currentDepth` is the OWNER's recognized depth, like `currentDiameter`. */
export interface HoleDepthPayloadFields {
  holeEdit: 'depth'
  currentDepth: number
  currentThrough: boolean
  newDepth: number | 'through'
}

export interface HoleEditValues {
  newDiameter: number
  delta: number
  depth?: HoleDepthPayloadFields
  move?: { holeEdit: 'move'; translation: [number,number,number] }
}

export function holeDepthFields(payload: ResizeHoleFeaturePayload): HoleDepthPayloadFields | undefined {
  if (payload.holeEdit !== 'depth') return undefined
  const { currentDepth, currentThrough, newDepth } = payload
  if (typeof currentDepth !== 'number' || (newDepth !== 'through' && typeof newDepth !== 'number')) return undefined
  return { holeEdit: 'depth', currentDepth, currentThrough: currentThrough === true, newDepth }
}

/** The one kernel request for a resizeHole node: a diameter delta, or (WO-2091)
 *  a depth change from the owner's recognized depth / a cut through. */
export function resizeHoleKernelRequest(featureId: string, body: BodyHandle, payload: ResizeHoleFeaturePayload): FaceEditRequest {
  if (payload.holeEdit === 'move') return { featureId, body, featureKey: payload.featureKey, delta: 0, kind: 'holeMove', translation: payload.translation as [number,number,number] }
  const depth = holeDepthFields(payload)
  // WO-2762: a counterbore-step node edits that step alone.
  const step = payload.holeStep === 'counterbore' ? { step: 'counterbore' as const } : {}
  if (depth === undefined) {
    if (step.step === undefined) return { featureId, body, featureKey: payload.featureKey, delta: payload.delta, kind: 'holeDiameter' }
    const stepReq: HoleStepDiameterEditRequest = { featureId, body, featureKey: payload.featureKey, delta: payload.delta, kind: 'holeDiameter', step: step.step }
    return stepReq as unknown as FaceEditRequest
  }
  const req: HoleDepthEditRequest = depth.newDepth === 'through'
    ? { featureId, body, featureKey: payload.featureKey, delta: 0, kind: 'holeDepth', through: true, ...step }
    : { featureId, body, featureKey: payload.featureKey, delta: depth.newDepth - depth.currentDepth, kind: 'holeDepth', ...step }
  // The engine's editFeature takes HoleDepthEditRequest beside the service's FaceEditRequest.
  return req as unknown as FaceEditRequest
}

/** WO-2171: the one kernel request for a relief node - the engine's
 *  ReliefEditRequest rides editFeature beside the service's FaceEditRequest,
 *  the way HoleDepthEditRequest does. */
export function reliefKernelRequest(featureId: string, body: BodyHandle, faceId: string, fields: ReliefKernelFields): FaceEditRequest {
  const { frame, poles, detail } = fields
  const req: ReliefEditRequest = {
    featureId, body, featureKey: faceId, delta: 0, kind: 'relief',
    relief: {
      origin: frame.origin, xDir: frame.xDir, yDir: frame.yDir, normal: frame.normal, widthMm: frame.widthMm, heightMm: frame.heightMm, n: poles.n, heights: poles.heights,
      // WO-2200: a mesh relief's face is meshed from its working grid at full detail
      ...(detail !== undefined ? { detail: { cols: detail.cols, rows: detail.rows, heights: detail.heights } } : {}),
    },
  }
  return req as unknown as FaceEditRequest
}

/** WO-2762: what the kernel's re-cut did beyond the step it names (a
 *  counterbore that became the whole bore, a countersink a bore took in),
 *  as the tail of the applied line; '' when nothing more happened. */
export function resizeHoleKernelNote(result: OpResult): string {
  const notes = result.diagnostics.find((d) => d.code === 'OK' && d.params !== undefined)?.params ?? {}
  const parts: string[] = []
  if (notes.oneBoreDiameter !== undefined) {
    parts.push(notes.oneBoreDepth === 'through'
      ? workbenchText('SolidsWorkbenchPage.holeNowOneBoreThrough', { diameter: String(notes.oneBoreDiameter) })
      : workbenchText('SolidsWorkbenchPage.holeNowOneBoreDeep', { diameter: String(notes.oneBoreDiameter), depth: String(notes.oneBoreDepth) }))
  }
  if (notes.narrowerThanPilot !== undefined) parts.push(workbenchText('SolidsWorkbenchPage.counterboreNarrowerThanPilot', { pilot: String(notes.narrowerThanPilot) }))
  if (notes.countersinkTakenIn !== undefined) parts.push(workbenchText('SolidsWorkbenchPage.boreTakesInCountersink', { top: String(notes.countersinkTakenIn) }))
  return parts.map((part) => `; ${part}`).join('')
}

export function resizeHoleAppliedText(payload: ResizeHoleFeaturePayload): string {
  if (payload.holeEdit === 'move') return workbenchText('MoveHoleEntry.applied', { translation: (payload.translation as number[]).join(', ') })
  const depth = holeDepthFields(payload)
  if (depth === undefined && payload.holeStep === 'counterbore') return workbenchText('SolidsWorkbenchPage.counterboreMmMm', { currentDiameter: String(payload.currentDiameter), newDiameter: String(payload.newDiameter) })
  if (depth === undefined) return workbenchText('SolidsWorkbenchPage.mmMm', { currentDiameter: String(payload.currentDiameter), newDiameter: String(payload.newDiameter) })
  const was = depth.currentThrough ? 'through' : workbenchText('SolidsWorkbenchPage.mmDeep', { currentDepth: String(depth.currentDepth) })
  return `${was} -> ${depth.newDepth === 'through' ? 'through' : workbenchText('SolidsWorkbenchPage.mmDeep2', { newDepth: String(depth.newDepth) })}`
}

/** WO-2865: the Hole feature that cut the picked hole, read from its face ids
 *  (`<featureId>:HOL:i<point>:<role>`, sweep-lineage.ts) - the owner is only
 *  the body's latest feature, which named "Hole F5" when Hole F2 changed. A
 *  hole made any other way (an import, an extrude cut) has no Hole feature, so
 *  the line names the body as before. */
export function resizedHoleLabel(dag: FeatureDag, faceIds: readonly StableId[]): string | undefined {
  for (const faceId of faceIds) {
    for (const match of faceId.matchAll(/(?:^|[(:∧,\s])([^\s:()∧,]+):HOL:i(\d+):/g)) {
      const node = dag.getNode(match[1])
      if (node?.kind !== 'feature' || node.payload.opType !== 'hole') continue
      const points = Array.isArray(node.payload.points) ? node.payload.points.length : 1
      const label = featureLabel(dag, match[1])
      return points > 1
        ? workbenchText('SolidsWorkbenchPage.holeOfPattern', { label, index: String(Number(match[2]) + 1), total: String(points) })
        : label
    }
  }
  return undefined
}

/** The preview lifecycle's short value: "8 mm" (diameter, as before), "8 mm depth", "through". */
export function holeEditShortText(payload: ResizeHoleFeaturePayload): string {
  if (payload.holeEdit === 'move') return resizeHoleAppliedText(payload)
  return holeDepthFields(payload) === undefined ? workbenchText('SolidsWorkbenchPage.mm', { value1: String(payload.newDiameter) }) : holeEditValueText(payload)
}

export function holeEditValueText(payload: ResizeHoleFeaturePayload): string {
  if (payload.holeEdit === 'move') return resizeHoleAppliedText(payload)
  const depth = holeDepthFields(payload)
  if (depth === undefined) return workbenchText('SolidsWorkbenchPage.mmDiameter', { newDiameter: String(payload.newDiameter) })
  return depth.newDepth === 'through' ? 'through' : workbenchText('SolidsWorkbenchPage.mmDepth', { newDepth: String(depth.newDepth) })
}

/** The armed entry's draft, read for whichever field it edits. */
export function validateArmedHoleDraft(
  armed: Extract<ResizeHolePickMode, { kind: 'armed' }>,
  draft: string,
): { ok: true; values: HoleEditValues } | { ok: false; reason: string } {
  if (armed.field === 'move') {
    const v = parseHoleMove(draft)
    return v.ok ? { ok: true, values: { newDiameter: armed.currentDiameter, delta: 0, move: { holeEdit: 'move', translation: v.translation } } } : v
  }
  if (armed.field === 'depth' && armed.currentDepth !== undefined) {
    const currentThrough = armed.currentThrough === true
    const v = validateHoleDepth(draft, armed.currentDepth, currentThrough)
    if (!v.ok) return v
    return { ok: true, values: { newDiameter: armed.currentDiameter, delta: 0, depth: { holeEdit: 'depth', currentDepth: armed.currentDepth, currentThrough, newDepth: v.newDepth } } }
  }
  const v = validateResizeDiameter(draft, armed.currentDiameter)
  return v.ok ? { ok: true, values: { newDiameter: v.newDiameter, delta: v.delta } } : v
}

/** A picked hole's depth facts for the armed entry. WO-2762: on the
 *  counterbore step, the counterbore's own depth (it never runs through). */
export function holeDepthSelection(verdict: FeatureVerdict, field: 'depth' | 'move' | undefined, step?: 'counterbore'): { field?: 'depth' | 'move'; currentDepth?: number; currentThrough?: boolean } {
  const depth = step === 'counterbore' ? verdict.params.counterboreDepth : verdict.params.depth
  if (typeof depth !== 'number' || !Number.isFinite(depth) || depth <= 0) return field === 'move' ? { field } : {}
  return { ...(field !== undefined ? { field } : {}), currentDepth: depth, currentThrough: step !== 'counterbore' && Number(verdict.params.openings) >= 2 }
}

/** WO-2762: the hole step a face pick lands on - the counterbore when the
 *  picked face is its wall - and that step's diameter. Undefined step = the
 *  hole's pilot (`params.diameter`), as every pick read before. */
export function pickedHoleStep(verdict: FeatureVerdict, faceId: StableId): { step?: 'counterbore'; diameter: unknown } {
  const counterbore = verdict.params.counterboreDiameter
  if (verdict.counterboreFaceIds?.includes(faceId) === true && typeof counterbore === 'number') return { step: 'counterbore', diameter: counterbore }
  return { diameter: verdict.params.diameter }
}

export interface ResizeHolePreviewBaseline {
  readonly mode: 'create' | 'edit'
  readonly dag: string
  readonly featureOrder: string[]
  readonly rollbackMarker: RollbackMarker
  readonly elementMapDeltas: NonNullable<OpResult['elementMap']>[]
  readonly ownerId: string
  readonly featureId: string
  readonly presentationSourceId: string
  readonly directDownstreamIds: string[]
}

export interface ResizeHolePreviewCandidate {
  readonly featureId: string
  readonly payload: ResizeHoleFeaturePayload
  readonly body: BodyHandle
  /** Edit rollback needs the consumed true owner long enough to replay the
   *  original feature and its downstream closure. Never published. */
  readonly recoveryOwnerBody?: BodyHandle
  readonly result: OpResult
}

/** Audit A1/A2 (11-03): the panels a dress-up pick works under. Hole arms with no panel (its pick
 *  opens one); the others open their own panel as they arm. Any other panel means another tool took
 *  over, and the pick it replaced must end. */
export function dressUpOwnsDialog(feature: DressUpFeature, dialogKind: DialogState['kind']): boolean {
  return dialogKind === 'none' || dialogKind === feature || dialogKind === `stl-${feature}`
}

export function dressUpEntityKind(feature: DressUpFeature): 'edge' | 'face' {
  return feature === 'fillet' || feature === 'chamfer' ? 'edge' : 'face'
}

export const TOOL_IN_USE_LABEL: Record<Exclude<DialogState['kind'], 'none'>, string> = {
  get 'reference-image'() { return workbenchText('SolidsWorkbenchPage.referenceImage') },
  get 'offset-plane'() { return workbenchText('SolidsWorkbenchPage.offsetPlane') }, get axis() { return workbenchText('SolidsWorkbenchPage.axis') }, get 'picked-plane'() { return workbenchText('SolidsWorkbenchPage.plane') }, get 'point-datum'() { return workbenchText('SolidsWorkbenchPage.point') }, get extrude() { return workbenchText('SolidsWorkbenchPage.extrude') }, get revolve() { return workbenchText('SolidsWorkbenchPage.revolve') }, get boolean() { return workbenchText('SolidsWorkbenchPage.boolean') },
  get 'body-copies'() { return bodyCopiesText('title') },
  get mirror() { return mirrorText('railLabel') },
  get 'feature-pattern'() { return featurePatternText('railLabel') },
  get fillet() { return workbenchText('SolidsWorkbenchPage.fillet') }, get defeature() { return workbenchText('SolidsWorkbenchPage.defeature') }, get chamfer() { return workbenchText('SolidsWorkbenchPage.chamfer') }, get shell() { return workbenchText('SolidsWorkbenchPage.shell') }, get draft() { return workbenchText('SolidsWorkbenchPage.draft') },
  get sweep() { return workbenchText('SolidsWorkbenchPage.sweep') }, get loft() { return workbenchText('SolidsWorkbenchPage.loft') }, get hole() { return workbenchText('SolidsWorkbenchPage.hole') }, get 'resize-hole'() { return workbenchText('SolidsWorkbenchPage.resizeHole') },
  get 'stl-hole'() { return workbenchText('SolidsWorkbenchPage.hole') }, get 'stl-chamfer'() { return workbenchText('SolidsWorkbenchPage.chamfer') }, get 'stl-fillet'() { return workbenchText('SolidsWorkbenchPage.fillet') }, get 'stl-shell'() { return workbenchText('SolidsWorkbenchPage.shell') }, get 'stl-draft'() { return workbenchText('SolidsWorkbenchPage.draft') },
}

export const DRESS_UP_PICK_LINE: Record<DressUpFeature, string> = {
  get fillet() { return workbenchText('SolidsWorkbenchPage.filletSelectEdgesInTheViewport') },
  get chamfer() { return workbenchText('SolidsWorkbenchPage.chamferSelectEdgesInTheViewport') },
  get shell() { return workbenchText('SolidsWorkbenchPage.shellSelectFacesToOpenInTheViewport') },
  get draft() { return workbenchText('SolidsWorkbenchPage.draftClickANeutralFaceInTheViewportTo') },
  // part editor audit (11-04): in the New UI the status line is the in-view bar's own sentence
  get hole() { return isNewUiOn() ? `${workbenchText('SolidsWorkbenchPage.holeClickAFace')}.` : workbenchText('SolidsWorkbenchPage.holeClickAFaceOnTheBodyToPlace') },
}

/** WO-2090: an STL Shell or Draft shape, or null when a picked face is no
 *  longer on the part (it was rebuilt under the open dialog) - that previews
 *  nothing until the face is picked again. */
/** WO-2823: STL bytes (or a mesh) as the STEP file of the solid it bounds;
 *  throws the converter's own sentence when the mesh bounds none. */
export function stlBytesAsStep(bytes: ArrayBuffer, name: string): ArrayBuffer {
  return meshAsStep(importStl(bytes).mesh, name)
}
export function meshAsStep(mesh: Parameters<typeof stepFromMesh>[0], name: string): ArrayBuffer {
  const converted = stepFromMesh(mesh, name)
  if (!converted.ok) throw new Error(converted.message)
  return new TextEncoder().encode(converted.step).buffer as ArrayBuffer
}

export function stlShapeOrNull(make: () => BooleanBodyParameters): BooleanBodyParameters | null {
  try {
    return make()
  } catch {
    return null
  }
}

/** WO-2092: the Model tool in use and the console line that names it. The
 *  console strip shows the LATEST event, so a tool that says nothing when it
 *  starts leaves the previous tool's text on the strip (Defeature's "Pick
 *  faces to delete..." stayed up through Fillet, Shell and Draft). `key`
 *  names the tool, not its step: moving between a tool's own steps (arm ->
 *  dialog, kernel pick -> STL pick) keeps the key and says nothing new.
 *  A pick mode outranks an open dialog: Draft arms without closing the
 *  Defeature dialog, and Draft is the tool the operator just pressed.
 *  `line` null = the tool writes its own start lines (kernel Defeature, the
 *  STL tools). */
/** "Extrude: set it in ..., then ...": in the New UI the card's button reads OK, so the line says OK. */
function setItLine(label: string): string {
  return isNewUiOn() ? resolveMessage('ui2-model.wo3310:pillSetThenOk', { label }) : workbenchText('SolidsWorkbenchPage.setItInThePanelThenApply', { label })
}

export function toolInUseLine(
  stlToolKind: StlToolSession['kind'],
  dialog: DialogState,
  resizeHolePickMode: ResizeHolePickMode,
  pushPullMode: PushPullMode,
  dressUpPickMode: DressUpPickMode,
): { key: string; line: string | null } | null {
  switch (stlToolKind) {
    case 'none': break
    // useStlToolSession.start writes these tools' own lines ("Pick features
    // to remove on ...", "Selected ... on ...").
    case 'move-hole': case 'defeature': case 'resize-hole': case 'push-pull': case 'fillet': case 'chamfer': return { key: stlToolKind, line: null }
    // WO-2089: STL Hole and Chamfer preview through the Boolean session; the
    // tool in use is still Hole or Chamfer (their dialog branch below).
    // WO-2090: so do STL Shell and Draft.
    case 'boolean':
      if (dialog.kind === 'stl-hole' || dialog.kind === 'stl-chamfer' || dialog.kind === 'stl-fillet' || dialog.kind === 'stl-shell' || dialog.kind === 'stl-draft') break
      return { key: 'boolean', line: isNewUiOn() ? resolveMessage('ui2-model.wo3310:pillBooleanSetThenOk') : workbenchText('SolidsWorkbenchPage.booleanSetItInThePanelThenApply') }
  }
  if (resizeHolePickMode.kind !== 'none') {
    if (resizeHolePickMode.field === 'move') return { key: 'move-hole', line: workbenchText('MoveHoleEntry.pick') }
    return resizeHolePickMode.field === 'depth'
      ? { key: 'hole-depth', line: workbenchText('SolidsWorkbenchPage.holeDepthClickAHoleInTheViewportTo') }
      : { key: 'resize-hole', line: workbenchText('SolidsWorkbenchPage.resizeHoleClickAHoleInTheViewportTo') }
  }
  // P1-91: a tool opened on a selection that did not fit says why in its line (`note`)
  if (pushPullMode.kind !== 'none') return { key: 'push-pull', line: (pushPullMode.kind === 'arm' ? pushPullMode.note : undefined) ?? workbenchText('SolidsWorkbenchPage.pushPullClickAPlanarFaceToPushOr') }
  if (dressUpPickMode.kind !== 'none') return { key: dressUpPickMode.feature, line: dressUpPickMode.note ?? DRESS_UP_PICK_LINE[dressUpPickMode.feature] }
  if (dialog.kind === 'none') return null
  // Reference image values commit immediately; this palette has no Apply action.
  if (dialog.kind === 'reference-image') return { key: `reference-image:edit:${dialog.featureId}`, line: null }
  if (dialog.kind === 'defeature') return { key: 'defeature', line: null }
  // WO-2089: the STL Hole/Chamfer pick writes its own line ("Hole on ... at
  // ...", "Selected a ... mm edge on ..."), and keeps the armed pick's key.
  if (dialog.kind === 'stl-hole') return { key: 'hole', line: null }
  if (dialog.kind === 'stl-chamfer') return { key: 'chamfer', line: null }
  if (dialog.kind === 'stl-fillet') return { key: 'fillet', line: null }
  if (dialog.kind === 'stl-shell') return { key: 'shell', line: null }
  if (dialog.kind === 'stl-draft') return { key: 'draft', line: null }
  const label = dialog.kind === 'offset-plane' && dialog.planeType !== undefined && dialog.planeType !== 'offset'
    ? (dialog.planeType === 'midplane' ? workbenchText('SolidsWorkbenchPage.midplane') : workbenchText('SolidsWorkbenchPage.planeAtAngle'))
    : TOOL_IN_USE_LABEL[dialog.kind]
  if (dialog.kind === 'resize-hole') return { key: 'resize-hole', line: workbenchText('SolidsWorkbenchPage.resizeHolePickAHoleFromTheList') }
  if ('mode' in dialog && dialog.mode === 'edit' && 'featureId' in dialog) {
    return { key: `${dialog.kind}:edit:${dialog.featureId ?? ''}`, line: isNewUiOn() ? resolveMessage('ui2-model.wo3310:pillEditThenOk', { value1: String(label.toLowerCase()) }) : workbenchText('SolidsWorkbenchPage.editChangeItInThePanelThenApply', { value1: String(label.toLowerCase()) }) }
  }
  if (dialog.kind === 'fillet' && dialog.mode === 'imported-edit') {
    return { key: `fillet:imported-edit:${dialog.featureKey}`, line: workbenchText('SolidsWorkbenchPage.filletTypeTheNewRadius') }
  }
  if (dialog.kind === 'chamfer' && dialog.mode === 'imported-edit') {
    return { key: `chamfer:imported-edit:${dialog.featureKey}`, line: workbenchText('SolidsWorkbenchPage.chamferTypeTheNewDistance') }
  }
  return { key: dialog.kind === 'offset-plane' && dialog.mode === 'create' ? `offset-plane:${dialog.planeType ?? 'offset'}` : dialog.kind, line: setItLine(String(label)) }
}

/** GEO-23-R1 C1: the render-matrix DEV probe shape. This is NOT a production
 *  interface member and is NOT exported -- it types a window object installed only
 *  under import.meta.env.DEV for the headed-Playwright render matrix. Every method
 *  forwards to a SceneRuntime method that already exists on main, so the probe adds
 *  no runtime capability (pure test plumbing). */
export interface Geo23MatrixProbe {
  setCameraView(view: WorkbenchViewName): void
  setCameraPose(pose: { position: { x: number; y: number; z: number }; target: { x: number; y: number; z: number } }): void
  getCameraPose(): { position: { x: number; y: number; z: number }; target: { x: number; y: number; z: number } } | null
  frameCount(): number
  projectToCanvas(point: { x: number; y: number; z: number }): { x: number; y: number } | null
  requestRender(): void
}
