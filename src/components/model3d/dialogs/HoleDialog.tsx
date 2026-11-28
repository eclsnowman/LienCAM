import { useCommittedDialogSettings } from './committedSettings'
import { featureDisplayName, readableInternalIds } from '../../../lib/operatorLabels'
// WO UI-13A: hole dialog -- GEO-5's makeHole wired into the 3D modeling workspace UI,
// combined with linear/circular PLACEMENT in one dialog per the WO's own
// invitation ("ONE dialog w/ pattern options is acceptable if the backend
// models it that way"). Read the backend first (geom-service.ts's
// HoleRequest): there is no separate "pattern of holes" op -- HoleRequest
// already takes an arbitrary `points: Vec3[]` array in ONE makeHole call, so
// a linear/circular arrangement of holes is purely a UI computation that
// expands to more points, never a second backend request. GEO-5's own
// applyBodyPattern (body-level pattern) is a DIFFERENT op that repeats an
// ENTIRE body, not specifically holes, and is out of scope for this feature
// (the WO's enumeration bundles "linear/circular pattern" under Hole, not as
// an eighth feature).
//
// The face + first point are picked in-viewport (single-shot, mirrors
// handlePushPullPick's arm->pick->mount shape in SolidsWorkbenchPage.tsx);
// additional points for a linear/circular placement are computed from that
// point using an in-plane (u,v) basis derived from the face normal
// (dressUpGeometry.ts's perpBasis) -- no second pick required per point.
//
// WO UI-16 (C4): the seed origin is a typed X/Y/Z field initialized from the
// face click. Eligible points come from sketches drawn on this exact face and
// are projected to world through projectSketchPointToWorld.
//
// WO UI-67: those same candidates are now projected back into the viewport as
// hover/click targets. The Snap-to list remains a fallback and both routes
// write the same seed state. No target UI appears when the face has no sketch
// points.
//
// WO-042 (UI-107 slice 4): the dialog's live-preview seam on the delivered
// DRESS-UP template (fillet/chamfer/shell: single owner body, face ref,
// numeric params) -- NOT the extrude profile template. The preview intent is
// the EXACT payload the next Apply will commit (owner + face + ONE picked
// seed + computed pattern points + style + ONE shared depth), so the ghost is
// exactly the committed result. The page owns the FeaturePreviewSession;
// Apply routes through onApplyGuard BEFORE any history command executes.
//
// WO-3344: a Tapped hole. The solid is the PILOT hole -- a simple style at the
// pilot diameter, so the kernel request, the volume and every existing hole
// behaviour are unchanged -- and the thread rides beside it on the payload as
// `thread` (designation, tap depth, drill point). CAM reads it from there.

import { useText, textFor } from '../../../i18n'
const workbenchText = textFor('sketch-and-model-workbench')
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { useDrivenFields } from './drivenFields'
import { withoutDrivenExpressions, type DrivenExpressions } from '../../../doc'
import { unitPrefsFrom } from '../../../lib/units/format/appPrefs'
import { useUiPrefs } from '../../../store/uiPrefs'
import { NumericInput } from '../../ui/NumericInput'
import type { CommandHistory, DagNodeSnapshot, FeatureDag } from '../../../doc'
import type { HoleStyle, Vec3 } from '../../../geom/geom-service'
import type { Sketch as CamSketch } from '../../../lib/sketch/sketcher'
import { isFacePlaneDatumPayload } from '../../../sketch3d/datumPlane'
import type { PlaneFrame } from '../../../sketch3d/planeMath'
import { DialogShell } from './DialogShell'
import { createFeatureCommand } from './createFeatureCommand'
import { EditFeaturePayloadCommand } from './EditFeaturePayloadCommand'
import { nextId } from './nextId'
import type { MessageKey } from '../../../notices/types'
import { usePublishRunningCard } from '../runtime/runningCard'
import { holePatternHandleSpecs, holeSizeAnchor, linearHandleSpec } from '../inview/handleSpec'
const runtimeText = textFor('model-runtime.wo3300')
import { addScaled, camSketchPointSamples, perpBasis, projectSketchPointToWorld } from './dressUpGeometry'
// WO-3360: the tapped-thread table comes through the store seam, not a lib/cam
// import - the screen offers the CAM engine's choices, it does not reach into
// the engine (UI standard 10).
import {
  DEFAULT_DRILL_POINT_DEG,
  TAPPED_HOLE_THREADS,
  findTappedThread,
  holeThreadProblem,
  type HoleThread,
  type HoleThreadProblem,
  type TappedThreadSeries,
} from '../../../store'

export interface HoleSnapCandidate {
  id: string
  label: string
  world: Vec3
}

/** WO UI-16 (C4): every candidate snap point from a sketch drawn on the
 *  EXACT (ownerId, faceId) the hole is being placed on -- a structural
 *  match on the face-plane datum's own consumes/refs (mirrors
 *  SolidsWorkbenchPage's reattach-path match at handleCanvasClick's
 *  `payload.planeNodeId === forDatumId` loop), not a geometric
 *  coplanarity test against every plane in the document. */
export function computeHoleSnapCandidates(
  dag: FeatureDag,
  ownerId: string,
  faceId: string,
): HoleSnapCandidate[] {
  // EVERY matching datum, not just the first: each separate Sketch-on-face
  // action mints its OWN face datum, so a find() here silently dropped every
  // later sketch on the same picked face (UI-16 audit major 1).
  const datums = dag
    .nodeIds()
    .map((id) => dag.getNode(id))
    .filter(
      (n): n is DagNodeSnapshot =>
        n !== undefined && n.kind === 'datum' && n.consumes.includes(ownerId) && n.refs.some((r) => r.id === faceId),
    )
  const frames = new Map<string, PlaneFrame>()
  for (const datum of datums) {
    if (!isFacePlaneDatumPayload(datum.payload)) continue
    const frame = datum.payload.lastGoodFrame
    if (frame !== undefined) frames.set(datum.id, frame)
  }
  if (frames.size === 0) return []
  const out: HoleSnapCandidate[] = []
  for (const id of dag.nodeIds()) {
    const node = dag.getNode(id)
    if (node === undefined || node.kind !== 'sketch') continue
    const payload = node.payload as { sketch?: CamSketch; planeNodeId?: string }
    if (payload.planeNodeId === undefined || payload.sketch === undefined) continue
    const frame = frames.get(payload.planeNodeId)
    if (frame === undefined) continue
    for (const sample of camSketchPointSamples(payload.sketch)) {
      out.push({ id: `${id}:${sample.id}`, label: `${sample.label} (${featureDisplayName(id, node.payload)})`, world: projectSketchPointToWorld(frame, sample.local) })
    }
  }
  return out
}

export type HolePlacement =
  | { kind: 'single' }
  | { kind: 'linear'; count: number; spacing: number }
  | { kind: 'circular'; count: number; radius: number; startAngleDeg: number }

export interface HoleFeaturePayload {
  opType: 'hole'
  ownerId: string
  faceId: string
  points: Vec3[]
  style: HoleStyle
  depth: { kind: 'blind'; distance: number } | { kind: 'throughAll' }
  /** Added with edit-after-creation. Optional for legacy single holes. */
  seed?: Vec3
  normal?: Vec3
  placement?: HolePlacement
  /** WO-3344: present only on a Tapped hole, whose style is the simple pilot hole. */
  thread?: HoleThread
  name: string
  /** B-04: the formulas that drive its sizes, by path ('style.diameter', 'depth.distance'). */
  expressions?: DrivenExpressions
}

/** WO-3344: the dialog's style choice; 'tapped' is a simple pilot hole plus `thread`. */
export type HoleStyleChoice = HoleStyle['kind'] | 'tapped'

/** WO-3344: the stored thread when the payload is a Tapped hole (simple style + a thread object). */
export function readHoleThread(payload: Record<string, unknown> | undefined): HoleThread | undefined {
  const style = payload?.style as { kind?: unknown } | undefined
  const thread = payload?.thread
  if (style?.kind !== 'simple' || typeof thread !== 'object' || thread === null) return undefined
  const t = thread as Partial<HoleThread>
  return { designation: String(t.designation), tapDepth: Number(t.tapDepth), drillPointDeg: Number(t.drillPointDeg) }
}

const DEFAULT_THREAD_ID = 'M6x1.0'

const SERIES_ORDER: readonly TappedThreadSeries[] = ['metric-coarse', 'metric-fine', 'UNC', 'UNF', 'G', 'Rp']
const SERIES_TEXT_KEY = {
  'metric-coarse': 'HoleDialog.seriesMetricCoarse',
  'metric-fine': 'HoleDialog.seriesMetricFine',
  UNC: 'HoleDialog.seriesUNC',
  UNF: 'HoleDialog.seriesUNF',
  G: 'HoleDialog.seriesG',
  Rp: 'HoleDialog.seriesRp',
} as const satisfies Record<TappedThreadSeries, string>
const THREAD_PROBLEM_TEXT_KEY = {
  missing: 'HoleDialog.threadMissing',
  designation: 'HoleDialog.threadNotInList',
  tapDepth: 'HoleDialog.tapDepthMustBeGreaterThanZero',
  tapDeeperThanHole: 'HoleDialog.tapDepthDeeperThanHole',
  drillPoint: 'HoleDialog.drillPointMustBeBetween0And180Degrees',
} as const satisfies Record<HoleThreadProblem, string>

/** WO-3344: a thread's default tap depth -- 1.5 x major, never past a blind hole's bottom. */
function defaultTapDepth(designation: string, blindDepth: number | undefined): number {
  const major = findTappedThread(designation)?.majorDiameter ?? 6
  const wanted = Math.round(major * 1.5 * 10) / 10
  return blindDepth === undefined ? wanted : Math.min(wanted, blindDepth)
}

/** WO-3360: the dialog has one row shape -- an 80 px muted label column, then
 *  the field filling the rest -- so a row carries no inline style of its own.
 *  The DOM and the values are exactly the ones the hand-written rows had. */
function HoleRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <span style={{ width: 80, color: 'var(--text-muted)' }}>{label}</span>
      {children}
    </label>
  )
}

/** WO-3360: a HoleRow holding one number field that fills the rest of the row. */
function HoleNumberRow({
  label, testId, value, onChange, min, max, step, units,
}: {
  label: ReactNode
  testId: string
  value: number
  onChange: (value: number) => void
  min?: number
  max?: number
  step?: number
  units?: 'inch'
}) {
  return (
    <HoleRow label={label}>
      <span data-testid={testId} style={{ flex: 1 }}>
        <NumericInput value={value} onChange={onChange} min={min} max={max} step={step} units={units} style={{ width: '100%' }} />
      </span>
    </HoleRow>
  )
}

/** WO-3360: a HoleRow holding one native select, which keeps the browser's own
 *  keyboard, optgroup and change behaviour (the tests drive it that way). */
function HoleSelectRow({
  label, testId, value, onChange, children,
}: {
  label: ReactNode
  testId: string
  value: string
  onChange: (event: ChangeEvent<HTMLSelectElement>) => void
  children: ReactNode
}) {
  return (
    <HoleRow label={label}>
      <select data-testid={testId} value={value} onChange={onChange} style={{ flex: 1 }}>{children}</select>
    </HoleRow>
  )
}

/** WO-042: one preview request. The payload IS the payload the next Apply
 *  will commit (create: the full new-feature payload under the id the next
 *  Apply will mint; edit: the saved payload with the dialog's fields merged
 *  the exact way handleApply merges them). */
export interface HolePreviewIntent {
  featureId: string
  payload: HoleFeaturePayload
}

export type HolePreviewState =
  | { status: 'idle' | 'pending' | 'ready' }
  | { status: 'refused'; message: string }

interface HoleDialogCommonProps {
  dag: FeatureDag
  history: CommandHistory
  onApplied(featureId: string): void
  onClose(): void
  /** WO-042: page-owned preview session status (idle/pending/ready/refused). */
  previewState?: HolePreviewState
  /** WO-042: emitted on every geometric change; null when the current values
   *  cannot form a valid preview (invalid style/depth/pattern/seed). */
  onPreviewIntent?: (intent: HolePreviewIntent | null) => void
  /** WO-042: commit-time guard, REQUIRED semantics from day one (WO-030's
   *  audit lesson): runs BEFORE history.execute and refuses Apply unless the
   *  dialog intent IS the accepted ready intent and the session baseline
   *  fingerprint still matches the authored model. */
  onApplyGuard?: (intent: HolePreviewIntent) => Promise<string | undefined>
}

export type HoleDialogProps = HoleDialogCommonProps & (
  | {
      mode: 'create'
      ownerId: string
      faceId: string
      origin: Vec3
      normal: Vec3
      snapCandidates?: readonly HoleSnapCandidate[]
      selectedSnapId?: string
      onSeedChange?(seed: Vec3, snapId: string): void
      featureId?: never
    }
  | {
      mode: 'edit'
      featureId: string
      ownerId?: never
      faceId?: never
      origin?: never
      normal?: never
      snapCandidates?: never
      selectedSnapId?: never
      onSeedChange?: never
    }
)

export interface HolePointPickerOverlayProps {
  candidates: readonly HoleSnapCandidate[]
  selectedId: string
  /** Hover may originate from either the visible marker or the canvas's
   *  projected-point picker. Keeping one controlled value makes both routes
   *  show the same anchoring feedback. */
  hoveredId?: string | null
  onHoveredIdChange?(candidateId: string | null): void
  projectToCanvas(point: Vec3): { x: number; y: number } | null
  onPick(candidate: HoleSnapCandidate): void
}

/** A point marker is deliberately small enough to describe the exact sketch
 *  location, but its pick area must not demand pixel-perfect mouse control.
 *  This is the shared projection-space primitive used by both the marker and
 *  the workbench canvas event path. */
export const HOLE_POINT_PICK_TOLERANCE_PX = 20

export function pickProjectedHolePoint(
  candidates: readonly HoleSnapCandidate[],
  projectToCanvas: (point: Vec3) => { x: number; y: number } | null,
  pointer: { x: number; y: number },
  tolerance = HOLE_POINT_PICK_TOLERANCE_PX,
): HoleSnapCandidate | null {
  const maxDistanceSquared = tolerance * tolerance
  let closest: HoleSnapCandidate | null = null
  let closestDistanceSquared = maxDistanceSquared
  for (const candidate of candidates) {
    const projected = projectToCanvas(candidate.world)
    if (projected === null) continue
    const dx = projected.x - pointer.x
    const dy = projected.y - pointer.y
    const distanceSquared = dx * dx + dy * dy
    if (distanceSquared <= closestDistanceSquared) {
      closest = candidate
      closestDistanceSquared = distanceSquared
    }
  }
  return closest
}

/** Camera-tracking viewport targets for the same candidates used by the
 *  dialog fallback list. The overlay reuses SceneRuntime.projectToCanvas;
 *  it does not invent a B-rep vertex or a parallel geometry selection. */
export function HolePointPickerOverlay({
  candidates,
  selectedId,
  hoveredId: controlledHoveredId,
  onHoveredIdChange,
  projectToCanvas,
  onPick,
}: HolePointPickerOverlayProps) {
  const workbenchText = useText('sketch-and-model-workbench')
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>({})
  const [localHoveredId, setLocalHoveredId] = useState<string | null>(null)
  const candidatesRef = useRef(candidates)
  const projectRef = useRef(projectToCanvas)
  candidatesRef.current = candidates
  projectRef.current = projectToCanvas
  const hoveredId = controlledHoveredId ?? localHoveredId
  const setHoveredId = (candidateId: string | null): void => {
    if (onHoveredIdChange !== undefined) onHoveredIdChange(candidateId)
    else setLocalHoveredId(candidateId)
  }

  useEffect(() => {
    let frame = 0
    const tick = (): void => {
      const next: Record<string, { x: number; y: number }> = {}
      for (const candidate of candidatesRef.current) {
        const projected = projectRef.current(candidate.world)
        if (projected !== null) next[candidate.id] = projected
      }
      setPositions((previous) => {
        const previousIds = Object.keys(previous)
        const nextIds = Object.keys(next)
        if (
          previousIds.length === nextIds.length &&
          nextIds.every((id) =>
            previous[id]?.x === next[id].x && previous[id]?.y === next[id].y)
        ) {
          return previous
        }
        return next
      })
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [])

  return (
    <div
      className="hole-point-pick-layer"
      data-testid="hole-point-pick-layer"
      data-hovered-id={hoveredId ?? ''}
    >
      {candidates.map((candidate) => {
        const position = positions[candidate.id]
        if (position === undefined) return null
        const selected = candidate.id === selectedId
        const hovered = candidate.id === hoveredId
        return (
          <button
            key={candidate.id}
            type="button"
            className={[
              'hole-point-pick-target',
              selected ? 'hole-point-pick-target--selected' : '',
              hovered ? 'hole-point-pick-target--hovered' : '',
            ].filter(Boolean).join(' ')}
            style={{ left: position.x, top: position.y }}
            data-testid={`hole-point-pick-${candidate.id}`}
            data-hole-point-id={candidate.id}
            data-hovered={hovered ? 'true' : 'false'}
            aria-label={workbenchText('HoleDialog.use', { label: String(candidate.label) })}
            data-tooltip={candidate.label}
            onPointerEnter={() => setHoveredId(candidate.id)}
            onPointerLeave={() => setHoveredId(
              hoveredId === candidate.id ? null : hoveredId)}
            onClick={() => onPick(candidate)}
          />
        )
      })}
    </div>
  )
}

function computePoints(origin: Vec3, normal: Vec3, placement: HolePlacement): Vec3[] {
  if (placement.kind === 'single') return [origin]
  const { u, v } = perpBasis(normal)
  if (placement.kind === 'linear') {
    return Array.from({ length: placement.count }, (_, i) => addScaled(origin, u, i * placement.spacing, v, 0))
  }
  const startRad = (placement.startAngleDeg * Math.PI) / 180
  return Array.from({ length: placement.count }, (_, i) => {
    const theta = startRad + (i * 2 * Math.PI) / placement.count
    return addScaled(origin, u, placement.radius * Math.cos(theta), v, placement.radius * Math.sin(theta))
  })
}

function readVec3(value: unknown): Vec3 | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const candidate = value as Partial<Vec3>
  if (![candidate.x, candidate.y, candidate.z].every((component) => typeof component === 'number' && Number.isFinite(component))) return undefined
  return { x: candidate.x!, y: candidate.y!, z: candidate.z! }
}

/** WO-3344: one ring of a Tapped hole's cosmetic thread, in world mm. */
export interface CosmeticThreadRing {
  center: Vec3
  /** unit hole axis, pointing out of the material */
  normal: Vec3
  radius: number
}

/** WO-3344: the cosmetic thread a Tapped hole draws -- a thread-major ring at
 *  each hole's top and another at its tap depth. A marking only: the solid
 *  stays the pilot hole. Empty for a hole that is not Tapped. */
export function cosmeticThreadRings(payload: Record<string, unknown> | undefined): CosmeticThreadRing[] {
  const thread = readHoleThread(payload)
  const preset = thread === undefined ? undefined : findTappedThread(thread.designation)
  const points = readPoints(payload?.points)
  if (thread === undefined || preset === undefined || points === undefined) return []
  if (!(Number.isFinite(thread.tapDepth) && thread.tapDepth > 0)) return []
  const raw = readVec3(payload?.normal) ?? { x: 0, y: 0, z: 1 }
  const length = Math.hypot(raw.x, raw.y, raw.z)
  if (!(length > 1e-9)) return []
  const normal = { x: raw.x / length, y: raw.y / length, z: raw.z / length }
  const radius = preset.majorDiameter / 2
  return points.flatMap((top) => [
    { center: top, normal, radius },
    { center: addScaled(top, normal, -thread.tapDepth, normal, 0), normal, radius },
  ])
}

function readPoints(value: unknown): Vec3[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined
  const points = value.map(readVec3)
  return points.every((point): point is Vec3 => point !== undefined) ? points : undefined
}

function readPlacement(value: unknown): HolePlacement | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const candidate = value as Partial<HolePlacement> & Record<string, unknown>
  if (candidate.kind === 'single') return { kind: 'single' }
  if (
    candidate.kind === 'linear' &&
    typeof candidate.count === 'number' && Number.isFinite(candidate.count) &&
    typeof candidate.spacing === 'number' && Number.isFinite(candidate.spacing)
  ) {
    return { kind: 'linear', count: candidate.count, spacing: candidate.spacing }
  }
  if (
    candidate.kind === 'circular' &&
    typeof candidate.count === 'number' && Number.isFinite(candidate.count) &&
    typeof candidate.radius === 'number' && Number.isFinite(candidate.radius) &&
    typeof candidate.startAngleDeg === 'number' && Number.isFinite(candidate.startAngleDeg)
  ) {
    return { kind: 'circular', count: candidate.count, radius: candidate.radius, startAngleDeg: candidate.startAngleDeg }
  }
  return undefined
}

function holeStyleError(style: unknown): string | undefined {
  if (typeof style !== 'object' || style === null) return workbenchText('HoleDialog.holeStyleIsMissing')
  const value = style as Partial<HoleStyle> & Record<string, unknown>
  if (value.kind !== 'simple' && value.kind !== 'counterbore' && value.kind !== 'countersink') return workbenchText('HoleDialog.holeStyleIsInvalid')
  if (typeof value.diameter !== 'number' || !Number.isFinite(value.diameter) || value.diameter <= 0) return workbenchText('HoleDialog.holeDiameterMustBeGreaterThanZero')
  if (value.kind === 'counterbore') {
    if (typeof value.cbDiameter !== 'number' || !Number.isFinite(value.cbDiameter) || value.cbDiameter <= 0) return workbenchText('HoleDialog.counterboreDiameterMustBeGreaterThanZero')
    if (typeof value.cbDepth !== 'number' || !Number.isFinite(value.cbDepth) || value.cbDepth <= 0) return workbenchText('HoleDialog.counterboreDepthMustBeGreaterThanZero')
  }
  if (value.kind === 'countersink') {
    if (typeof value.csDiameter !== 'number' || !Number.isFinite(value.csDiameter) || value.csDiameter <= 0) return workbenchText('HoleDialog.countersinkDiameterMustBeGreaterThanZero')
    if (typeof value.csAngleDeg !== 'number' || !Number.isFinite(value.csAngleDeg) || value.csAngleDeg <= 0 || value.csAngleDeg >= 180) return workbenchText('HoleDialog.countersinkAngleMustBeBetween0And180Degrees')
  }
  return undefined
}

function holeDepthError(depth: unknown): string | undefined {
  if (typeof depth !== 'object' || depth === null) return workbenchText('HoleDialog.holeDepthIsMissing')
  const value = depth as { kind?: unknown; distance?: unknown }
  if (value.kind === 'throughAll') return undefined
  if (value.kind !== 'blind') return workbenchText('HoleDialog.holeDepthTypeIsInvalid')
  if (typeof value.distance !== 'number' || !Number.isFinite(value.distance) || value.distance <= 0) return workbenchText('HoleDialog.blindDepthMustBeGreaterThanZero')
  return undefined
}

function placementError(placement: HolePlacement, hasNormal: boolean): string | undefined {
  if (placement.kind === 'single') return undefined
  if (!hasNormal) return workbenchText('HoleDialog.patternEditRefusedTheOriginalHoleHasNoStored')
  if (!Number.isInteger(placement.count) || placement.count < 2) return workbenchText('HoleDialog.holePatternCountMustBeAtLeast2')
  if (placement.kind === 'linear' && (!Number.isFinite(placement.spacing) || placement.spacing <= 0)) return workbenchText('HoleDialog.holePatternSpacingMustBeGreaterThanZero')
  if (placement.kind === 'circular' && (!Number.isFinite(placement.radius) || placement.radius <= 0)) return workbenchText('HoleDialog.holePatternRadiusMustBeGreaterThanZero')
  if (placement.kind === 'circular' && !Number.isFinite(placement.startAngleDeg)) return workbenchText('HoleDialog.holePatternStartAngleMustBeFinite')
  return undefined
}

function editReferenceError(dag: FeatureDag, featureId: string): string | undefined {
  const node = dag.getNode(featureId)
  if (node === undefined || node.kind !== 'feature' || node.payload.opType !== 'hole') {
    return workbenchText('HoleDialog.holeEditRefusedIsNotAHoleFeature', { featureId: String(featureId) })
  }
  const ownerId = node.payload.ownerId
  if (typeof ownerId !== 'string' || ownerId.length === 0 || dag.getNode(ownerId) === undefined) {
    return workbenchText('HoleDialog.holeEditRefusedOwnerIsNotAvailable', { value1: String(String(ownerId)) })
  }
  if (!node.consumes.includes(ownerId)) {
    return workbenchText('HoleDialog.holeEditRefusedOwnerIsMissingFromTheFeature', { ownerId: String(ownerId) })
  }
  const order = dag.featureOrder()
  if (order.indexOf(ownerId) < 0 || order.indexOf(ownerId) >= order.indexOf(featureId)) {
    return workbenchText('HoleDialog.holeEditRefusedOwnerIsNotAnUpstreamBody', { ownerId: String(ownerId) })
  }
  if (typeof node.payload.faceId !== 'string' || node.payload.faceId.length === 0) {
    return workbenchText('HoleDialog.holeEditRefusedHasNoValidFaceReference', { featureId: String(featureId) })
  }
  const points = readPoints(node.payload.points)
  if (points === undefined) return workbenchText('HoleDialog.holeEditRefusedHasNoValidPlacementPoints', { featureId: String(featureId) })
  const styleError = holeStyleError(node.payload.style)
  if (styleError !== undefined) return workbenchText('HoleDialog.holeEditRefused', { styleError: String(styleError) })
  const depthError = holeDepthError(node.payload.depth)
  if (depthError !== undefined) return workbenchText('HoleDialog.holeEditRefused2', { depthError: String(depthError) })

  if (node.payload.placement === undefined) {
    if (points.length > 1) return workbenchText('HoleDialog.holeEditRefusedIsALegacyPatternWithNo', { featureId: String(featureId) })
    return undefined
  }
  const placement = readPlacement(node.payload.placement)
  if (placement === undefined || readVec3(node.payload.seed) === undefined) {
    return workbenchText('HoleDialog.holeEditRefusedHasInvalidPlacementMetadata', { featureId: String(featureId) })
  }
  const normal = readVec3(node.payload.normal)
  const patternError = placementError(placement, normal !== undefined)
  return patternError === undefined ? undefined : workbenchText('HoleDialog.holeEditRefused3', { patternError: String(patternError) })
}

export function HoleDialog(props: HoleDialogProps) {
  const workbenchText = useText('sketch-and-model-workbench')
  const { dag, history, onApplied, onClose } = props
  const language = useUiPrefs(s => s.language)
  const editing = props.mode === 'edit'
  const { initial, remember } = useCommittedDialogSettings(dag, 'hole', editing)
  const existing = editing ? dag.getNode(props.featureId) : undefined
  const existingPayload = existing?.payload
  // B-04: a formula may drive any size of the hole
  const driven = useDrivenFields(initial('driven', existingPayload), dag)
  const existingPoints = readPoints(existingPayload?.points)
  const existingPlacement = readPlacement(existingPayload?.placement)
  const existingNormal = readVec3(existingPayload?.normal)
  const ownerId = editing && typeof existingPayload?.ownerId === 'string' ? existingPayload.ownerId : props.mode === 'create' ? props.ownerId : ''
  const faceId = editing && typeof existingPayload?.faceId === 'string' ? existingPayload.faceId : props.mode === 'create' ? props.faceId : ''
  const origin = editing
    ? readVec3(existingPayload?.seed) ?? existingPoints?.[0] ?? { x: 0, y: 0, z: 0 }
    : props.origin
  const normal = editing ? existingNormal ?? { x: 0, y: 0, z: 1 } : props.normal
  const suppliedSnapCandidates = props.mode === 'create' ? props.snapCandidates : undefined
  const suppliedSelectedSnapId = props.mode === 'create' ? props.selectedSnapId : undefined
  const onSeedChange = props.mode === 'create' ? props.onSeedChange : undefined

  // WO UI-16 (C4): the typed seed origin -- initialized from the face-click point (`origin`), then
  // user-editable (typed X/Y/Z, or a snap-list selection). computePoints below reads THIS, never the
  // raw `origin` prop directly, so an untouched dialog reproduces today's exact seed unchanged.
  const [localSeed, setLocalSeed] = useState<Vec3>(origin)
  const [localSelectedSnapId, setLocalSelectedSnapId] = useState<string>('')
  const computedSnapCandidates = useMemo(
    () => computeHoleSnapCandidates(dag, ownerId, faceId),
    // eslint-disable-next-line react-hooks/preserve-manual-memoization -- advisory: no React Compiler runs in this build; the manual memo is intentional
    [dag, ownerId, faceId],
  )
  const snapCandidates = suppliedSnapCandidates ?? computedSnapCandidates
  const seed = onSeedChange === undefined ? localSeed : origin
  const selectedSnapId = suppliedSelectedSnapId ?? localSelectedSnapId
  const updateSeed = (next: Vec3, snapId: string): void => {
    if (onSeedChange !== undefined) {
      onSeedChange(next, snapId)
      return
    }
    setLocalSeed(next)
    setLocalSelectedSnapId(snapId)
  }
  const existingStyle = typeof existingPayload?.style === 'object' && existingPayload.style !== null
    ? existingPayload.style as Partial<HoleStyle> & Record<string, unknown>
    : undefined
  const existingThread = readHoleThread(existingPayload as Record<string, unknown> | undefined)
  const initialStyleKind: HoleStyleChoice =
    existingStyle?.kind === 'counterbore' || existingStyle?.kind === 'countersink' ? existingStyle.kind : existingThread !== undefined ? 'tapped' : 'simple'
  const existingDepth = typeof existingPayload?.depth === 'object' && existingPayload.depth !== null
    ? existingPayload.depth as { kind?: unknown; distance?: unknown }
    : undefined
  const initialPlacement = existingPlacement ?? ({ kind: 'single' } as const)
  const [styleKind, setStyleKind] = useState<HoleStyleChoice>(initial('styleKind', initialStyleKind))
  const [diameter, setDiameter] = useState<number>(initial('diameter', typeof existingStyle?.diameter === 'number' ? existingStyle.diameter : 6))
  const [cbDiameter, setCbDiameter] = useState<number>(initial('cbDiameter', typeof existingStyle?.cbDiameter === 'number' ? existingStyle.cbDiameter : 9))
  const [cbDepth, setCbDepth] = useState<number>(initial('cbDepth', typeof existingStyle?.cbDepth === 'number' ? existingStyle.cbDepth : 2))
  const [csDiameter, setCsDiameter] = useState<number>(initial('csDiameter', typeof existingStyle?.csDiameter === 'number' ? existingStyle.csDiameter : 9))
  const [csAngleDeg, setCsAngleDeg] = useState<number>(initial('csAngleDeg', typeof existingStyle?.csAngleDeg === 'number' ? existingStyle.csAngleDeg : 90))
  const [depthKind, setDepthKind] = useState<'blind' | 'throughAll'>(initial('depthKind', existingDepth?.kind === 'throughAll' ? 'throughAll' : 'blind'))
  const [blindDistance, setBlindDistance] = useState<number>(initial('blindDistance', typeof existingDepth?.distance === 'number' ? existingDepth.distance : 5))
  const [placementKind, setPlacementKind] = useState<HolePlacement['kind']>(initial('placementKind', initialPlacement.kind))
  const [count, setCount] = useState<number>(initial('count', initialPlacement.kind === 'single' ? 3 : initialPlacement.count))
  const [spacing, setSpacing] = useState<number>(initial('spacing', initialPlacement.kind === 'linear' ? initialPlacement.spacing : 10))
  const [radius, setRadius] = useState<number>(initial('radius', initialPlacement.kind === 'circular' ? initialPlacement.radius : 10))
  const [startAngleDeg, setStartAngleDeg] = useState<number>(initial('startAngleDeg', initialPlacement.kind === 'circular' ? initialPlacement.startAngleDeg : 0))
  const [threadId, setThreadId] = useState<string>(initial('threadId', existingThread?.designation ?? DEFAULT_THREAD_ID))
  const [tapDepth, setTapDepth] = useState<number>(initial('tapDepth', existingThread?.tapDepth ?? defaultTapDepth(DEFAULT_THREAD_ID, undefined)))
  const [drillPointDeg, setDrillPointDeg] = useState<number>(initial('drillPointDeg', existingThread?.drillPointDeg ?? DEFAULT_DRILL_POINT_DEG))
  const [applyError, setApplyError] = useState<string | undefined>(undefined)
  // WO-3344: picking Tapped or a thread sets the pilot and a tap depth that fits
  // the hole; both stay editable.
  const chooseThread = (id: string): void => {
    setThreadId(id)
    const t = findTappedThread(id)
    if (t !== undefined) setDiameter(t.pilotDiameter)
    setTapDepth(defaultTapDepth(id, depthKind === 'blind' ? blindDistance : undefined))
  }
  const chooseStyle = (kind: HoleStyleChoice): void => {
    setStyleKind(kind)
    if (kind === 'tapped' && styleKind !== 'tapped') chooseThread(threadId)
  }

  const placement: HolePlacement =
    placementKind === 'single'
      ? { kind: 'single' }
      : placementKind === 'linear'
        ? { kind: 'linear', count, spacing }
        : { kind: 'circular', count, radius, startAngleDeg }

  const style: HoleStyle =
    styleKind === 'simple' || styleKind === 'tapped'
      ? { kind: 'simple', diameter }
      : styleKind === 'counterbore'
        ? { kind: 'counterbore', diameter, cbDiameter, cbDepth }
        : { kind: 'countersink', diameter, csDiameter, csAngleDeg }

  const depth = depthKind === 'throughAll' ? ({ kind: 'throughAll' } as const) : ({ kind: 'blind', distance: blindDistance } as const)
  // B-04: the sizes a formula may drive, by card field, and whether the hole uses each one now
  const drivenPath: Readonly<Record<string, string>> = {
    diameter: 'style.diameter', cbDiameter: 'style.cbDiameter', cbDepth: 'style.cbDepth',
    csDiameter: 'style.csDiameter', csAngle: 'style.csAngleDeg', depth: 'depth.distance',
  }
  const usesPath = (path: string): boolean =>
    path === 'style.diameter'
    || (path.startsWith('style.cb') && styleKind === 'counterbore')
    || (path.startsWith('style.cs') && styleKind === 'countersink')
    || (path === 'depth.distance' && depthKind === 'blind')
  const expressionsKey = JSON.stringify(driven.patch(usesPath))
  const expressionsPatch = useMemo(() => JSON.parse(expressionsKey) as { expressions?: DrivenExpressions }, [expressionsKey])
  const thread: HoleThread | undefined = styleKind === 'tapped' ? { designation: threadId, tapDepth, drillPointDeg } : undefined
  const threadProblem = thread === undefined ? undefined : holeThreadProblem(thread, depthKind === 'blind' ? blindDistance : undefined)

  const referenceError = editing ? editReferenceError(dag, props.featureId) : undefined
  const configurationError =
    readVec3(seed) === undefined
      ? workbenchText('HoleDialog.holeSeedPointMustContainFiniteCoordinates')
      : holeStyleError(style) ?? holeDepthError(depth)
        ?? (threadProblem === undefined ? undefined : workbenchText(THREAD_PROBLEM_TEXT_KEY[threadProblem]))
        ?? placementError(placement, !editing || existingNormal !== undefined)
  const invalid = referenceError !== undefined || configurationError !== undefined

  const previewControlled = props.onPreviewIntent !== undefined
  // WO-042: the id the next create Apply will mint against this same
  // (fingerprinted) dag -- ShellDialog's exact shape.
  const previewFeatureId = editing ? props.featureId : nextId(dag, 'F')
  const hasExistingNormal = existingNormal !== undefined
  // Serialized so the memo below keys on CONTENT: dag.getNode may hand back a
  // fresh snapshot object every render, and an identity dep would re-emit an
  // identical intent each render (an infinite request loop through the page's
  // pending-state re-render).
  const existingPayloadKey = editing ? JSON.stringify(existingPayload ?? null) : ''
  const previewIntent = useMemo<HolePreviewIntent | null>(() => {
    if (invalid) return null
    const intentSeed: Vec3 = { x: seed.x, y: seed.y, z: seed.z }
    const intentNormal: Vec3 = { x: normal.x, y: normal.y, z: normal.z }
    const intentPlacement: HolePlacement =
      placementKind === 'single'
        ? { kind: 'single' }
        : placementKind === 'linear'
          ? { kind: 'linear', count, spacing }
          : { kind: 'circular', count, radius, startAngleDeg }
    const intentStyle: HoleStyle =
      styleKind === 'simple' || styleKind === 'tapped'
        ? { kind: 'simple', diameter }
        : styleKind === 'counterbore'
          ? { kind: 'counterbore', diameter, cbDiameter, cbDepth }
          : { kind: 'countersink', diameter, csDiameter, csAngleDeg }
    const intentDepth = depthKind === 'throughAll' ? ({ kind: 'throughAll' } as const) : ({ kind: 'blind', distance: blindDistance } as const)
    const intentThread: HoleThread | undefined = styleKind === 'tapped' ? { designation: threadId, tapDepth, drillPointDeg } : undefined
    const points = computePoints(intentSeed, intentNormal, intentPlacement)
    if (editing) {
      const base = JSON.parse(existingPayloadKey) as Record<string, unknown> | null
      if (base === null) return null
      const nextPayload: Record<string, unknown> = {
        ...withoutDrivenExpressions(base),
        ...expressionsPatch,
        points,
        style: intentStyle,
        depth: intentDepth,
        seed: intentSeed,
        placement: intentPlacement,
      }
      if (hasExistingNormal) nextPayload.normal = intentNormal
      else delete nextPayload.normal
      if (intentThread !== undefined) nextPayload.thread = intentThread
      else delete nextPayload.thread
      return { featureId: previewFeatureId, payload: nextPayload as unknown as HoleFeaturePayload }
    }
    return {
      featureId: previewFeatureId,
      payload: {
        opType: 'hole',
        ownerId,
        faceId,
        points,
        style: intentStyle,
        depth: intentDepth,
        seed: intentSeed,
        normal: intentNormal,
        placement: intentPlacement,
        ...(intentThread === undefined ? {} : { thread: intentThread }),
        ...expressionsPatch,
        name: workbenchText('HoleDialog.hole', { previewFeatureId: String(previewFeatureId) }),
      },
    }
  }, [expressionsPatch, blindDistance, cbDepth, cbDiameter, count, csAngleDeg, csDiameter, depthKind, diameter, editing, existingPayloadKey, faceId, hasExistingNormal, invalid, normal.x, normal.y, normal.z, ownerId, placementKind, previewFeatureId, radius, seed.x, seed.y, seed.z, spacing, startAngleDeg, styleKind, tapDepth, threadId, drillPointDeg])

  const onPreviewIntent = props.onPreviewIntent
  useEffect(() => {
    onPreviewIntent?.(previewIntent)
  }, [onPreviewIntent, previewIntent])

  const onApplyGuard = props.onApplyGuard
  const handleApply = async (): Promise<void> => {
    if (invalid) return
    setApplyError(undefined)
    // WO-042: commit-time guard BEFORE any history command (WO-030's audit
    // lesson, REQUIRED from day one). A refusal never reaches execute.
    if (onApplyGuard !== undefined) {
      if (previewIntent === null) {
        setApplyError(workbenchText('HoleDialog.holeApplyRefusedTheAcceptedPreviewIsNoLonger'))
        return
      }
      const refusal = await onApplyGuard(previewIntent)
      if (refusal !== undefined) {
        setApplyError(refusal)
        return
      }
    }
    const points = computePoints(seed, normal, placement)
    if (editing) {
      const live = dag.getNode(props.featureId)
      const liveReferenceError = editReferenceError(dag, props.featureId)
      if (live === undefined || liveReferenceError !== undefined) {
        setApplyError(liveReferenceError ?? workbenchText('HoleDialog.holeEditRefusedIsNoLongerAvailable', { featureId: String(props.featureId) }))
        return
      }
      const nextPayload: Record<string, unknown> = {
        ...withoutDrivenExpressions(live.payload),
        ...expressionsPatch,
        points,
        style,
        depth,
        seed,
        placement,
      }
      if (existingNormal === undefined) delete nextPayload.normal
      else nextPayload.normal = normal
      if (thread !== undefined) nextPayload.thread = thread
      else delete nextPayload.thread
      try {
        history.execute(new EditFeaturePayloadCommand(props.featureId, nextPayload, live.consumes))
      } catch (err) {
        setApplyError(err instanceof Error ? err.message : String(err))
        return
      }
      remember({ styleKind, diameter, cbDiameter, cbDepth, csDiameter, csAngleDeg, depthKind, blindDistance, placementKind, count, spacing, radius, startAngleDeg, threadId, tapDepth, drillPointDeg, driven: driven.patch() })
      onApplied(props.featureId)
      onClose()
      return
    }

    const id = nextId(dag, 'F')
    const payload = { opType: 'hole', ownerId, faceId, points, style, depth, seed, normal, placement, ...(thread === undefined ? {} : { thread }), ...expressionsPatch, name: workbenchText('HoleDialog.hole2', { id: String(id) }) }
    try {
      history.execute(createFeatureCommand(dag, { id, kind: 'feature', consumes: [ownerId], payload }))
    } catch (err) {
      setApplyError(err instanceof Error ? err.message : String(err))
      return
    }
    remember({ styleKind, diameter, cbDiameter, cbDepth, csDiameter, csAngleDeg, depthKind, blindDistance, placementKind, count, spacing, radius, startAngleDeg, threadId, tapDepth, drillPointDeg, driven: driven.patch() })
    onApplied(id)
    onClose()
  }

  const series = styleKind === 'tapped' ? findTappedThread(threadId)?.series : undefined
  const inchPilot = series === 'UNC' || series === 'UNF'
  const pilotPrefs = inchPilot ? unitPrefsFrom('inch', language) : undefined

  // In-view handles (B4b): the same values and edits for the New UI's feature card (this dialog stays
  // their owner), and a blind hole's depth as an arrow from the seed point into the face
  const refused = previewControlled && props.previewState?.status === 'refused'
  const n = Math.hypot(normal.x, normal.y, normal.z)
  const wbKey = (key: string): MessageKey => `sketch-and-model-workbench:HoleDialog.${key}`
  const num = (id: string, label: string, value: number, quantity: 'length' | 'angle' | 'count' = 'length') =>
    ({ kind: 'number' as const, id, label, ...(id === 'diameter' && inchPilot ? { unitPrefs: pilotPrefs, precision: 4 } : {}), value: Number.isFinite(value) ? value : null, quantity,
      ...(drivenPath[id] === undefined ? {} : { drivable: true, expression: driven.of(drivenPath[id]) }) })
  // In-view handles: the depth as an arrow into the face (B4b); the diameter (B4e) as an arrow
  // across the face from the seed to the rim, and a counterbore's or countersink's diameter the same
  // way along the face's other direction, so the grips never sit on each other
  const holeHandles = () => {
    const { u, v } = perpBasis(normal)
    const uT = [u.x, u.y, u.z] as const, vT = [v.x, v.y, v.z] as const
    const seedT = [seed.x, seed.y, seed.z] as const
    const placementNow = placementKind === 'linear' ? { kind: 'linear' as const, count, spacing }
      : placementKind === 'circular' ? { kind: 'circular' as const, count, radius, startAngleDeg } : { kind: 'single' as const }
    // B8: the size handles sit on a real hole (a bolt circle's first one), and a row's diameter points
    // back along -u so its grip never lies on the spacing arrow
    const anchor = holeSizeAnchor({ seed: seedT, u: uT, v: vT, placement: placementNow })
    const diaDir = placementKind === 'linear' ? [-u.x, -u.y, -u.z] as const : uT
    const out = [linearHandleSpec({ fieldId: 'diameter', label: workbenchText(styleKind === 'tapped' ? 'HoleDialog.pilotDiameter' : 'HoleDialog.diameter'),
      value: diameter, anchor, dir: diaDir, scale: 0.5 })]
    if (styleKind === 'counterbore') out.push(linearHandleSpec({ fieldId: 'cbDiameter', label: workbenchText('HoleDialog.cbDiameter'), value: cbDiameter, anchor, dir: vT, scale: 0.5 }))
    if (styleKind === 'countersink') out.push(linearHandleSpec({ fieldId: 'csDiameter', label: workbenchText('HoleDialog.csDiameter'), value: csDiameter, anchor, dir: vT, scale: 0.5 }))
    if (depthKind === 'blind') out.push(linearHandleSpec({ fieldId: 'depth', label: workbenchText('HoleDialog.depth'), value: blindDistance,
      anchor, dir: [-normal.x / n, -normal.y / n, -normal.z / n] }))
    out.push(...holePatternHandleSpecs({ seed: seedT, normal: [normal.x / n, normal.y / n, normal.z / n], u: uT, v: vT, placement: placementNow,
      labels: { spacing: workbenchText('HoleDialog.spacing'), radius: workbenchText('HoleDialog.boltRadius'), startAngle: workbenchText('HoleDialog.startAngle') } }))
    return out.map(handle => handle.fieldId === 'diameter' && inchPilot
      ? { ...handle, unitPrefs: pilotPrefs, precision: 4 } : handle)
  }
  const drivenSetter: Readonly<Record<string, (value: number) => void>> = {
    diameter: setDiameter, cbDiameter: setCbDiameter, cbDepth: setCbDepth,
    csDiameter: setCsDiameter, csAngle: setCsAngleDeg, depth: setBlindDistance,
  }
  usePublishRunningCard({
    kind: 'hole',
    ...(n > 1e-12 && readVec3(seed) !== undefined ? { handles: holeHandles() } : {}),
    applyBlocked: previewControlled && props.previewState?.status === 'pending' ? wbKey('updatingPreview') : undefined,
    ...(!editing && snapCandidates.length > 0 ? { prompt: workbenchText('HoleDialog.pickAHighlightedSketchPointInTheViewportOr') } : {}),
    // a reason the card cannot carry (a refusal, a bad value) keeps the dialog in view
    needsDialog: invalid || refused || applyError !== undefined,
    sections: [
      { id: 'input', caption: runtimeText('card.input'), fields: [
        num('seedX', 'X', seed.x), num('seedY', 'Y', seed.y), num('seedZ', 'Z', seed.z),
        ...(snapCandidates.length > 0 ? [{ kind: 'select' as const, id: 'snap', label: workbenchText('HoleDialog.snapTo'), value: selectedSnapId, options: [
          { value: '', label: workbenchText('HoleDialog.pickASketchPoint') },
          ...snapCandidates.map((c) => ({ value: c.id, label: c.label })),
        ] }] : []),
      ] },
      { id: 'size', caption: runtimeText('card.size'), fields: [
        { kind: 'select', id: 'style', label: workbenchText('HoleDialog.style'), value: styleKind, options: [
          { value: 'simple', label: workbenchText('HoleDialog.simple') },
          { value: 'counterbore', label: workbenchText('HoleDialog.counterbore') },
          { value: 'countersink', label: workbenchText('HoleDialog.countersink') },
          { value: 'tapped', label: workbenchText('HoleDialog.tapped') },
        ] },
        ...(styleKind === 'tapped' ? [{ kind: 'select' as const, id: 'thread', label: workbenchText('HoleDialog.thread'), value: threadId,
          options: TAPPED_HOLE_THREADS.map((t) => ({ value: t.id, label: t.label })) }] : []),
        num('diameter', workbenchText(styleKind === 'tapped' ? 'HoleDialog.pilotDiameter' : 'HoleDialog.diameter'), diameter),
        ...(styleKind === 'counterbore' ? [num('cbDiameter', workbenchText('HoleDialog.cbDiameter'), cbDiameter), num('cbDepth', workbenchText('HoleDialog.cbDepth'), cbDepth)] : []),
        ...(styleKind === 'tapped' ? [num('tapDepth', workbenchText('HoleDialog.tapDepth'), tapDepth), num('drillPoint', workbenchText('HoleDialog.drillPoint'), drillPointDeg, 'angle')] : []),
        ...(styleKind === 'countersink' ? [num('csDiameter', workbenchText('HoleDialog.csDiameter'), csDiameter), num('csAngle', workbenchText('HoleDialog.csAngle'), csAngleDeg, 'angle')] : []),
      ] },
      { id: 'extent', caption: runtimeText('card.extent'), fields: [
        { kind: 'select', id: 'depthKind', label: workbenchText('HoleDialog.depth'), value: depthKind, options: [
          { value: 'blind', label: workbenchText('HoleDialog.blind') },
          { value: 'throughAll', label: workbenchText('HoleDialog.throughAll') },
        ] },
        ...(depthKind === 'blind' ? [num('depth', workbenchText('HoleDialog.depthMm'), blindDistance)] : []),
      ] },
      { id: 'options', caption: runtimeText('card.options'), fields: [
        { kind: 'select', id: 'placement', label: workbenchText('HoleDialog.pattern'), value: placementKind, options: [
          { value: 'single', label: workbenchText('HoleDialog.single') },
          { value: 'linear', label: workbenchText('HoleDialog.linear') },
          { value: 'circular', label: workbenchText('HoleDialog.circular') },
        ] },
        ...(placementKind === 'single' ? [] : [num('count', workbenchText('HoleDialog.count'), count, 'count')]),
        ...(placementKind === 'linear' ? [num('spacing', workbenchText('HoleDialog.spacing'), spacing)] : []),
        ...(placementKind === 'circular' ? [num('radius', workbenchText('HoleDialog.boltRadius'), radius), num('startAngle', workbenchText('HoleDialog.startAngle'), startAngleDeg, 'angle')] : []),
      ] },
    ],
    setFieldFormula: (id, text) => {
      const path = drivenPath[id]
      const setter = drivenSetter[id]
      return path === undefined || setter === undefined ? null : driven.bind(path, text, setter)
    },
    setField: (id, value) => {
      if (typeof value === 'number') {
        // a plain number typed or dragged in replaces the formula
        if (drivenPath[id] !== undefined) driven.setRaw(drivenPath[id], '')
        if (id === 'seedX') updateSeed({ ...seed, x: value }, '')
        else if (id === 'seedY') updateSeed({ ...seed, y: value }, '')
        else if (id === 'seedZ') updateSeed({ ...seed, z: value }, '')
        else if (id === 'diameter') setDiameter(value)
        else if (id === 'cbDiameter') setCbDiameter(value)
        else if (id === 'cbDepth') setCbDepth(value)
        else if (id === 'csDiameter') setCsDiameter(value)
        else if (id === 'csAngle') setCsAngleDeg(value)
        else if (id === 'tapDepth') setTapDepth(value)
        else if (id === 'drillPoint') setDrillPointDeg(value)
        else if (id === 'depth') setBlindDistance(value)
        else if (id === 'count') setCount(Math.round(value))
        else if (id === 'spacing') setSpacing(value)
        else if (id === 'radius') setRadius(value)
        else if (id === 'startAngle') setStartAngleDeg(value)
        return
      }
      if (typeof value !== 'string') return
      if (id === 'style') chooseStyle(value as HoleStyleChoice)
      else if (id === 'thread') chooseThread(value)
      else if (id === 'depthKind') setDepthKind(value === 'throughAll' ? 'throughAll' : 'blind')
      else if (id === 'placement') setPlacementKind(value as HolePlacement['kind'])
      else if (id === 'snap') {
        const candidate = snapCandidates.find((c) => c.id === value)
        if (candidate !== undefined) updateSeed(candidate.world, value)
        else updateSeed(seed, '')
      }
    },
    apply: () => { if (!invalid && !refused) void handleApply() },
    cancel: onClose,
  })

  return (
    <DialogShell
      title={editing ? workbenchText('HoleDialog.editHole') : workbenchText('HoleDialog.hole3')}
      onApply={() => { void handleApply() }}
      onCancel={onClose}
      applyDisabled={invalid || (previewControlled && props.previewState?.status === 'refused')}
      allowViewportInteraction={!editing && snapCandidates.length > 0}
      // WO-042: the extrude/revolve UI-107 presentation -- a centered dimming
      // modal would hide the live ghost the shared preview session exists to
      // show. The palette keeps the viewport visible and interactive.
      floatingPalette
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ borderTop: '1px solid var(--border-subtle, #2a3540)', paddingBottom: 8, color: 'var(--text-muted)' }}>{workbenchText('HoleDialog.seedPoint')}</div>
        {!editing && snapCandidates.length > 0 && (
          <div
            data-testid="hole-viewport-point-hint"
            style={{ color: 'var(--text-secondary)', fontSize: 'var(--font-size-sm)' }}
          >
            {workbenchText('HoleDialog.pickAHighlightedSketchPointInTheViewportOr')}</div>
        )}
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ width: 12, color: 'var(--text-muted)' }}>X</span>
          <span data-testid="hole-seed-x" style={{ flex: 1, minWidth: 0 }}>
            <NumericInput value={seed.x} onChange={(v) => updateSeed({ ...seed, x: v }, '')} style={{ width: '100%' }} />
          </span>
          <span style={{ width: 12, color: 'var(--text-muted)' }}>Y</span>
          <span data-testid="hole-seed-y" style={{ flex: 1, minWidth: 0 }}>
            <NumericInput value={seed.y} onChange={(v) => updateSeed({ ...seed, y: v }, '')} style={{ width: '100%' }} />
          </span>
          <span style={{ width: 12, color: 'var(--text-muted)' }}>Z</span>
          <span data-testid="hole-seed-z" style={{ flex: 1, minWidth: 0 }}>
            <NumericInput value={seed.z} onChange={(v) => updateSeed({ ...seed, z: v }, '')} style={{ width: '100%' }} />
          </span>
        </label>
        {snapCandidates.length > 0 && (
          <HoleSelectRow
            label={workbenchText('HoleDialog.snapTo')}
            testId="hole-snap-select"
            value={selectedSnapId}
            onChange={(e) => {
              const id = e.target.value
              const candidate = snapCandidates.find((c) => c.id === id)
              if (candidate !== undefined) updateSeed(candidate.world, id)
              else updateSeed(seed, '')
            }}
          >
            <option value="">{workbenchText('HoleDialog.pickASketchPoint')}</option>
            {snapCandidates.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </HoleSelectRow>
        )}
        <HoleSelectRow
          label={workbenchText('HoleDialog.style')} testId="hole-style-select" value={styleKind}
          onChange={(e) => chooseStyle(e.target.value as HoleStyleChoice)}
        >
          <option value="simple">{workbenchText('HoleDialog.simple')}</option>
          <option value="counterbore">{workbenchText('HoleDialog.counterbore')}</option>
          <option value="countersink">{workbenchText('HoleDialog.countersink')}</option>
          <option value="tapped">{workbenchText('HoleDialog.tapped')}</option>
        </HoleSelectRow>
        {styleKind === 'tapped' && (
          <HoleSelectRow
            label={workbenchText('HoleDialog.thread')} testId="hole-thread-select" value={threadId}
            onChange={(e) => chooseThread(e.target.value)}
          >
            {SERIES_ORDER.map((series) => (
              <optgroup key={series} label={workbenchText(SERIES_TEXT_KEY[series])}>
                {TAPPED_HOLE_THREADS.filter((t) => t.series === series).map((t) => (
                  <option key={t.id} value={t.id}>{t.label}</option>
                ))}
              </optgroup>
            ))}
          </HoleSelectRow>
        )}
        <HoleNumberRow
          label={`${workbenchText(styleKind === 'tapped' ? 'HoleDialog.pilotDiameter' : 'HoleDialog.diameter')}${inchPilot ? ' (in)' : ''}`}
          testId="hole-diameter" value={diameter} onChange={setDiameter} min={0.1} units={inchPilot ? 'inch' : undefined}
        />
        {styleKind === 'counterbore' && (
          <>
            <HoleNumberRow label={workbenchText('HoleDialog.cbDiameter')} testId="hole-cb-diameter" value={cbDiameter} onChange={setCbDiameter} min={0.1} />
            <HoleNumberRow label={workbenchText('HoleDialog.cbDepth')} testId="hole-cb-depth" value={cbDepth} onChange={setCbDepth} min={0.1} />
          </>
        )}
        {styleKind === 'tapped' && (
          <>
            <HoleNumberRow label={workbenchText('HoleDialog.tapDepth')} testId="hole-tap-depth" value={tapDepth} onChange={setTapDepth} min={0.1} />
            <HoleNumberRow label={workbenchText('HoleDialog.drillPoint')} testId="hole-drill-point" value={drillPointDeg} onChange={setDrillPointDeg} min={1} max={179} />
          </>
        )}
        {styleKind === 'countersink' && (
          <>
            <HoleNumberRow label={workbenchText('HoleDialog.csDiameter')} testId="hole-cs-diameter" value={csDiameter} onChange={setCsDiameter} min={0.1} />
            <HoleNumberRow label={workbenchText('HoleDialog.csAngle')} testId="hole-cs-angle" value={csAngleDeg} onChange={setCsAngleDeg} min={1} max={179} />
          </>
        )}
        <HoleSelectRow
          label={workbenchText('HoleDialog.depth')} testId="hole-depth-select" value={depthKind}
          onChange={(e) => setDepthKind(e.target.value as 'blind' | 'throughAll')}
        >
          <option value="blind">{workbenchText('HoleDialog.blind')}</option>
          <option value="throughAll">{workbenchText('HoleDialog.throughAll')}</option>
        </HoleSelectRow>
        {depthKind === 'blind' && (
          <HoleNumberRow label={workbenchText('HoleDialog.depthMm')} testId="hole-blind-distance" value={blindDistance} onChange={setBlindDistance} min={0.1} />
        )}
        <div style={{ borderTop: '1px solid var(--border-subtle, #2a3540)', paddingTop: 8, color: 'var(--text-muted)' }}>{workbenchText('HoleDialog.placement')}</div>
        <HoleSelectRow
          label={workbenchText('HoleDialog.pattern')} testId="hole-placement-select" value={placementKind}
          onChange={(e) => setPlacementKind(e.target.value as HolePlacement['kind'])}
        >
          <option value="single">{workbenchText('HoleDialog.single')}</option>
          <option value="linear">{workbenchText('HoleDialog.linear')}</option>
          <option value="circular">{workbenchText('HoleDialog.circular')}</option>
        </HoleSelectRow>
        {placementKind !== 'single' && (
          <HoleNumberRow label={workbenchText('HoleDialog.count')} testId="hole-pattern-count" value={count} onChange={(v) => setCount(Math.round(v))} min={2} step={1} />
        )}
        {placementKind === 'linear' && (
          <HoleNumberRow label={workbenchText('HoleDialog.spacing')} testId="hole-pattern-spacing" value={spacing} onChange={setSpacing} min={0.1} />
        )}
        {placementKind === 'circular' && (
          <>
            <HoleNumberRow label={workbenchText('HoleDialog.boltRadius')} testId="hole-pattern-radius" value={radius} onChange={setRadius} min={0.1} />
            <HoleNumberRow label={workbenchText('HoleDialog.startAngle')} testId="hole-pattern-start-angle" value={startAngleDeg} onChange={setStartAngleDeg} />
          </>
        )}
        {previewControlled && (
          <div
            data-testid="hole-preview-status"
            data-status={props.previewState?.status ?? 'idle'}
            aria-live="polite"
            style={{
              color: props.previewState?.status === 'refused' ? 'var(--text-danger)' : 'var(--text-muted)',
              fontSize: 'var(--font-size-sm)',
            }}
          >
            {props.previewState?.status === 'refused'
              ? props.previewState.message
              : props.previewState?.status === 'pending'
                ? workbenchText('HoleDialog.updatingPreview')
                : props.previewState?.status === 'ready'
                  ? workbenchText('HoleDialog.livePreviewReady')
                  : ''}
          </div>
        )}
        {referenceError !== undefined && (
          <div data-testid="hole-reference-error" style={{ color: 'var(--text-danger)', fontSize: 'var(--font-size-sm)' }}>
            {readableInternalIds(referenceError)}
          </div>
        )}
        {configurationError !== undefined && (
          <div data-testid="hole-validation-error" style={{ color: 'var(--text-danger)', fontSize: 'var(--font-size-sm)' }}>
            {configurationError}
          </div>
        )}
        {applyError !== undefined && (
          <div data-testid="hole-apply-error" style={{ color: 'var(--text-danger)', fontSize: 'var(--font-size-sm)' }}>
            {readableInternalIds(applyError)}
          </div>
        )}
      </div>
    </DialogShell>
  )
}
