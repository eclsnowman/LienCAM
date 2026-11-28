import { useCommittedDialogSettings } from './committedSettings'
import { Button } from '../../kit'
import { readableInternalIds } from '../../../lib/operatorLabels'
// WO INT-4A: revolve dialog -- same create/edit split as ExtrudeDialog.tsx
// (see its header). Axis is fixed to the world Z axis through the origin:
// the workbench only ever creates 'xz'-plane sketch profiles offset from
// that axis (workbench/profileGeometry.ts), so a free-form axis picker would
// be UI surface with nothing behind it -- out of scope per the WO's "no new
// UX inventions" instruction.
//
// WO INT-4A-R1 (R1.1): angleDeg is DRIVING, same optional bound-expression
// seam as ExtrudeDialog.tsx's distance -- see that file's header and
// workbench/featureDimension.ts for the shared contract.
//
// WO-039 (UI-107 slice 3): the dialog's live-preview seam on ExtrudeDialog's
// WO-035 shape -- the extrude PROFILE-CONSUMING intent template plus the AXIS
// reference the census names (fixed world-Z here; a tagged reference so the
// guard's intent equality covers it and a future axis picker extends the
// union instead of reshaping the intent). The page owns the
// FeaturePreviewSession; Apply routes through onApplyGuard BEFORE any history
// command executes. Edit mode also emits the saved profile for highlighting
// and the page highlights the axis reference in the viewport.
//
// WO-2222: the axis picker arrived -- Axis offers world Z or any axis datum (Construct: Axis) upstream
// of this revolve. The payload names the datum (`axisDatumId`) and the node consumes it, so moving the
// axis re-revolves.

import { useText, textFor } from '../../../i18n'
const workbenchText = textFor('sketch-and-model-workbench')
import { useEffect, useMemo, useRef, useState } from 'react'
import { NumericInput } from '../../ui/NumericInput'
import type { CommandHistory, FeatureDag } from '../../../doc'
import { DialogShell } from './DialogShell'
import { EditFeaturePayloadCommand } from './EditFeaturePayloadCommand'
import { createFeatureCommand } from './createFeatureCommand'
import { nextId } from './nextId'
import { validateFeatureExpression } from '../workbench/featureDimension'
import { useDrivenFields } from './drivenFields'
import type { DrivenExpressions } from '../../../doc'
import type { ProfilePickResult, StartProfilePick } from '../workbench/profileRegionPicker'
import { resolveProfileSelector, type ProfileSelector } from '../workbench/regionSelector'
import type { ProfileRegion, Vec3 } from '../../../geom/geom-service'
import { useCamStore } from '../../../store'
import { isAxisDatumPayload, revolveAxisLine, revolveAxisConsumes, sketchLinesOf, type RevolveAxisFields, type RevolveAxisRef } from '../../../sketch3d'
import type { MessageKey } from '../../../notices/types'
import { usePublishRunningCard } from '../runtime/runningCard'
import { angleHandleSpec, profilesCentre } from '../inview/handleSpec'
const runtimeText = textFor('model-runtime.wo3300')

export interface RevolveFeaturePayload {
  opType: 'revolve'
  sketchId: string
  /** Missing means legacy first closed region; explicit picks remain stable across region reorder. */
  profileSelector?: ProfileSelector
  angleDeg: number
  /** B-04: the formulas that drive its sizes ('angleDeg': '180+extra'); see doc/params/driven.ts. */
  expressions?: DrivenExpressions
  name: string
  /** WO-2222: the axis datum node revolved about; absent means world Z through the origin. */
  axisDatumId?: string
  /** B-08: world X or Y, or a line of the sketch, revolved about; wins over axisDatumId. Absent
   *  (with no axisDatumId) means world Z through the origin, as every revolve saved before it. */
  axisRef?: RevolveAxisRef
}

/** WO-039: the revolve axis reference. The workbench only ever creates
 *  profiles revolved about the world Z axis through the origin (see this
 *  file's header), so 'world-z' is the only member today; carrying it in the
 *  preview intent makes the commit-time guard's intent equality cover the
 *  axis and gives a future axis picker a union to extend. */
export type RevolveAxisReference =
  | { kind: 'world-z' }
  | { kind: 'datum'; id: string }
  // B-08: world X or Y, or a line of the profile's sketch
  | { kind: 'world'; axis: 'x' | 'y' }
  | { kind: 'sketch-line'; sketchId: string; lineId: string }

/** B-08: the payload fields one axis reference saves (none for world Z, as before). */
export function revolveAxisFieldsOf(axis: RevolveAxisReference): RevolveAxisFields {
  if (axis.kind === 'datum') return { axisDatumId: axis.id }
  if (axis.kind === 'world') return { axisRef: { kind: 'world', axis: axis.axis } }
  if (axis.kind === 'sketch-line') return { axisRef: { kind: 'sketch-line', sketchId: axis.sketchId, lineId: axis.lineId } }
  return {}
}

/** B-08: the dialog's Axis list value for an axis reference, and back: world:x|y|z, line:<id>, or
 *  an axis datum's node id (as the list held before). */
export function revolveAxisKey(axis: RevolveAxisReference): string {
  if (axis.kind === 'datum') return axis.id
  if (axis.kind === 'world') return `world:${axis.axis}`
  if (axis.kind === 'sketch-line') return `line:${axis.lineId}`
  return 'world:z'
}

function axisOfKey(key: string, sketchId: string): RevolveAxisReference {
  if (key === 'world:x' || key === 'world:y') return { kind: 'world', axis: key === 'world:x' ? 'x' : 'y' }
  if (key.startsWith('line:')) return { kind: 'sketch-line', sketchId, lineId: key.slice('line:'.length) }
  if (key === 'world:z' || key === '') return { kind: 'world-z' }
  // an axis datum, by its node id
  return { kind: 'datum', id: key }
}

function savedAxis(payload: RevolveFeaturePayload | undefined): RevolveAxisReference | undefined {
  if (payload === undefined) return undefined
  const ref = payload.axisRef
  if (ref?.kind === 'world') return { kind: 'world', axis: ref.axis }
  if (ref?.kind === 'sketch-line') return { kind: 'sketch-line', sketchId: ref.sketchId, lineId: ref.lineId }
  if (payload.axisDatumId !== undefined) return { kind: 'datum', id: payload.axisDatumId }
  return { kind: 'world-z' }
}

// WO-039 (UI-107 slice 3): one preview request. Geometric fields only (the
// feature name never rides here) -- ExtrudePreviewIntent's template minus the
// newBody/add-or-cut target (revolve authors newBody only today) plus the
// axis reference.
export interface RevolvePreviewIntent {
  mode: 'create' | 'edit'
  /** edit mode only */
  featureId?: string
  sketchId: string
  profileSelector?: ProfileSelector
  /** Degrees in (0, 360], already clamped by the dialog's numeric field. */
  angleDeg: number
  axis: RevolveAxisReference
  /** B-04: the formulas that drive its sizes; the scratch replay works them out. */
  expressions?: DrivenExpressions
}

export type RevolvePreviewState =
  | { status: 'idle' | 'pending' | 'ready' }
  | { status: 'refused'; message: string }

export interface RevolveDialogProps {
  dag: FeatureDag
  history: CommandHistory
  mode: 'create' | 'edit'
  featureId?: string
  sketchOptions?: Array<{ id: string; label: string }>
  treeSketchPick?: { sketchId: string; nonce: number }
  onTreePickConsumed?: (nonce: number) => void
  onStartProfilePick?: StartProfilePick
  /** Keeps the chosen-region outline synchronized with secondary selection controls. */
  onProfileSelectionChange?: (selection: ProfilePickResult | null) => void
  onApplied(featureId: string): void
  onClose(): void
  /** WO-039: page-owned preview session status (idle/pending/ready/refused). */
  previewState?: RevolvePreviewState
  /** WO-039: emitted on every geometric change; null when the current values
   *  cannot form a valid preview (missing profile, out-of-range angle, bad
   *  expression). */
  onPreviewIntent?: (intent: RevolvePreviewIntent | null) => void
  /** WO-039: commit-time guard, REQUIRED semantics from day one (WO-030's
   *  audit lesson): runs BEFORE history.execute and refuses Apply unless the
   *  dialog intent IS the accepted ready intent and the session baseline
   *  fingerprint still matches the authored model. */
  onApplyGuard?: (intent: RevolvePreviewIntent) => Promise<string | undefined>
}

// WO-2865: a full turn. 270 came over with the clean-slate import with no
// recorded reason (sweep 3, H8); a revolve is a full turn unless asked.
const DEFAULT_ANGLE = 360

// WO-1474: a profile whose plane normal is the revolve axis lies perpendicular
// to it, so revolving it sweeps no volume -- the kernel cannot build that solid.
// The refusal stays; the operator gets the reason on the app console instead of
// a silently disabled Apply. WO-2222: the axis is world Z or the chosen axis datum.
const AXIS_PARALLEL_EPS = 1e-6
const axisIncompatibleMessage = (axisWords: string): string =>
  workbenchText('RevolveDialog.revolveRefusedTheSelectedProfileLiesInAPlane', { axisWords: String(axisWords) })

/** True only when the selected profile's plane normal can be read and is
 *  (anti)parallel to the axis direction. Anything unreadable answers false, so the
 *  dialog behaves as it did before this check existed. */
function profileNormalIsRevolveAxis(regions: unknown, selector: ProfileSelector | undefined, axisDir: Vec3): boolean {
  if (!Array.isArray(regions)) return false
  try {
    const resolution = resolveProfileSelector(regions as ProfileRegion[], selector)
    if (!resolution.ok) return false
    const normal = resolution.profiles[0]?.plane?.normal
    if (normal === undefined || ![normal.x, normal.y, normal.z].every(Number.isFinite)) return false
    const n = Math.hypot(normal.x, normal.y, normal.z)
    const a = Math.hypot(axisDir.x, axisDir.y, axisDir.z)
    if (!(n > AXIS_PARALLEL_EPS) || !(a > AXIS_PARALLEL_EPS)) return false
    const cx = normal.y * axisDir.z - normal.z * axisDir.y
    const cy = normal.z * axisDir.x - normal.x * axisDir.z
    const cz = normal.x * axisDir.y - normal.y * axisDir.x
    return Math.hypot(cx, cy, cz) / (n * a) < AXIS_PARALLEL_EPS
  } catch {
    return false
  }
}

/** WO-2222: the axis datums this revolve may turn about (in edit, only those upstream of it). */
function revolveAxisOptions(dag: FeatureDag, featureId: string | undefined, editing: boolean): Array<{ id: string; label: string }> {
  return dag.nodeIds()
    .filter((id) => {
      const node = dag.getNode(id)
      return node !== undefined && node.kind === 'datum' && isAxisDatumPayload(node.payload) && (!editing || isUpstreamProducer(dag, featureId, id))
    })
    .map((id) => ({ id, label: String(dag.getNode(id)?.payload.name ?? id) }))
}

function isUpstreamProducer(dag: FeatureDag, featureId: string | undefined, producerId: string): boolean {
  if (featureId === undefined || producerId === featureId) return false
  const order = dag.featureOrder()
  const featureIndex = order.indexOf(featureId)
  const producerIndex = order.indexOf(producerId)
  if (featureIndex === -1 || producerIndex === -1 || producerIndex >= featureIndex) return false

  const pending = [producerId]
  const visited = new Set<string>()
  while (pending.length > 0) {
    const id = pending.pop()!
    if (id === featureId) return false
    if (visited.has(id)) continue
    visited.add(id)
    pending.push(...(dag.getNode(id)?.consumes ?? []))
  }
  return true
}

export function RevolveDialog({ dag, history, mode, featureId, sketchOptions, treeSketchPick, onTreePickConsumed, onStartProfilePick, onProfileSelectionChange, onApplied, onClose, previewState, onPreviewIntent, onApplyGuard }: RevolveDialogProps) {
  const workbenchText = useText('sketch-and-model-workbench')
  const editing = mode === 'edit'
  const { initial, remember } = useCommittedDialogSettings(dag, 'revolve', editing)
  const existing = editing && featureId !== undefined ? (dag.getNode(featureId)?.payload as unknown as RevolveFeaturePayload | undefined) : undefined
  const suppliedSketches = sketchOptions ?? dag.nodeIds()
    .filter((id) => dag.getNode(id)?.kind === 'sketch')
    .map((id) => ({ id, label: String(dag.getNode(id)?.payload.name ?? id) }))
  const sketches = suppliedSketches.filter((option) => !editing || isUpstreamProducer(dag, featureId, option.id))
  const [sketchId, setSketchId] = useState<string>(existing?.sketchId ?? sketches[0]?.id ?? '')
  const [profileSelector, setProfileSelector] = useState<ProfileSelector | undefined>(existing?.profileSelector)
  const [treeSelectionActive, setTreeSelectionActive] = useState(false)
  const [isPickingProfile, setIsPickingProfile] = useState(false)
  const stopProfilePickRef = useRef<(() => void) | undefined>(undefined)
  const handledTreeSketchPickNonceRef = useRef(0)
  const [angleDeg, setAngleDeg] = useState<number>(initial('angleDeg', existing?.angleDeg ?? DEFAULT_ANGLE))
  const datumOptions = revolveAxisOptions(dag, featureId, editing)
  // B-08: the chosen axis, as its Axis list value; null until the operator picks one, when the first
  // axis the profile can turn about is used (world Z, then Y, then X)
  const saved = savedAxis(existing)
  const [chosenAxisKey, setAxisKey] = useState<string | null>(initial('worldAxisKey', saved === undefined ? null : revolveAxisKey(saved)))
  // B-04: the angle a formula drives, kept as the payload's one map
  const driven = useDrivenFields(initial('driven', existing as Readonly<Record<string, unknown>> | undefined), dag)
  const expression = driven.of('angleDeg') ?? ''
  const setExpression = (text: string): void => driven.setRaw('angleDeg', text)
  const [expressionError, setExpressionError] = useState<string | undefined>(undefined)
  const [applyError, setApplyError] = useState<string | undefined>(undefined)
  const profileAvailable = sketches.some((option) => option.id === sketchId)
  const treeSketchPickAvailable = treeSketchPick !== undefined && sketches.some((option) => option.id === treeSketchPick.sketchId)
  // WO-1474: computed inline each render -- `dag` keeps its identity while a
  // sketch's regions regenerate, so a memo keyed on it would go stale.
  const regionsOfSketch = dag.getNode(sketchId)?.payload.regions
  const sketchLines = sketchLinesOf(dag, sketchId)
  const axisOptions = [
    { value: 'world:x', label: workbenchText('RevolveDialog.axisWorldX') },
    { value: 'world:y', label: workbenchText('RevolveDialog.axisWorldY') },
    { value: 'world:z', label: workbenchText('RevolveDialog.axisWorldZ') },
    ...sketchLines.map((line, i) => ({ value: `line:${line.id}`, label: workbenchText(line.construction ? 'RevolveDialog.sketchCentreline' : 'RevolveDialog.sketchLine', { n: String(i + 1) }) })),
    ...datumOptions.map((option) => ({ value: option.id, label: option.label })),
  ]
  const dirOfKey = (key: string): Vec3 | undefined => {
    const resolved = revolveAxisLine(dag, revolveAxisFieldsOf(axisOfKey(key, sketchId)))
    return resolved.ok ? resolved.axis.dir : undefined
  }
  const turnsAbout = (key: string): boolean => {
    const dir = dirOfKey(key)
    return dir !== undefined && !profileNormalIsRevolveAxis(regionsOfSketch, profileSelector, dir)
  }
  const autoAxisKey = ['world:z', 'world:y', 'world:x'].find(turnsAbout) ?? 'world:z'
  const axisKey = chosenAxisKey !== null && (!chosenAxisKey.startsWith('line:') || sketchLines.some((l) => `line:${l.id}` === chosenAxisKey)) ? chosenAxisKey : autoAxisKey
  const axis = axisOfKey(axisKey, sketchId)
  const axisFields = revolveAxisFieldsOf(axis)
  const axisDir = dirOfKey(axisKey)
  // world Z keeps the words the model.revolve command refuses with (one sentence for both)
  const axisWords = axisKey === 'world:z' ? workbenchText('RevolveDialog.worldZ') : (axisOptions.find((option) => option.value === axisKey)?.label ?? axisKey)
  const profileAxisIncompatible = profileAvailable && axisDir !== undefined && profileNormalIsRevolveAxis(regionsOfSketch, profileSelector, axisDir)
  const axisWarnedRef = useRef(false)

  useEffect(() => {
    // One app console warning per change INTO the incompatible state.
    if (!profileAxisIncompatible) {
      axisWarnedRef.current = false
      return
    }
    if (axisWarnedRef.current) return
    axisWarnedRef.current = true
    useCamStore.getState().addConsoleEvent({ severity: 'warning', source: 'model', message: axisIncompatibleMessage(axisWords) })
  }, [profileAxisIncompatible, axisWords])

  useEffect(() => {
    if (treeSketchPick === undefined || treeSketchPick.nonce <= handledTreeSketchPickNonceRef.current) return
    handledTreeSketchPickNonceRef.current = treeSketchPick.nonce
    if (isPickingProfile || !treeSketchPickAvailable) {
      console.info(workbenchText('RevolveDialog.treePickIgnored', { value1: String(isPickingProfile ? workbenchText('RevolveDialog.profilePickSessionIsActive') : workbenchText('RevolveDialog.sketchIsNotAvailable')) }))
      onTreePickConsumed?.(treeSketchPick.nonce)
      return
    }
    setSketchId(treeSketchPick.sketchId)
    setProfileSelector({ kind: 'whole-sketch' })
    setTreeSelectionActive(true)
    onTreePickConsumed?.(treeSketchPick.nonce)
  }, [treeSketchPick, treeSketchPickAvailable, isPickingProfile, onTreePickConsumed])

  useEffect(() => {
    // WO-039 (per WO-035's extrude template): edit mode restores + visibly
    // highlights the SAVED profile even when it is a whole-sketch/legacy
    // selector (the region case already highlighted); create keeps its prior
    // region-only behavior.
    onProfileSelectionChange?.(
      profileSelector?.kind === 'region'
        ? { sketchId, profileSelector }
        : editing && profileAvailable
          ? { sketchId, profileSelector: { kind: 'whole-sketch' } }
          : null,
    )
    return () => onProfileSelectionChange?.(null)
  }, [sketchId, profileSelector, onProfileSelectionChange, editing, profileAvailable])

  const previewControlled = onPreviewIntent !== undefined
  // A pending preview does NOT disable Apply: the page's onApplyGuard awaits
  // the in-flight evaluation and commits only its accepted candidate. Only an
  // explicit refusal (bad geometry, drifted model) blocks the button.
  // WO-1474: an axis-normal profile is refused here, preview session or not --
  // the kernel does not refuse it (it returns a zero-volume body), so nothing
  // downstream would.
  const revolvableProfile = profileAvailable && !profileAxisIncompatible
  const applyDisabled = !revolvableProfile ||
    (previewControlled && previewState?.status === 'refused')

  // WO-039: the live preview request. Null (which cancels any session) when
  // the current values cannot evaluate: no resolvable profile, an angle
  // outside (0, 360], or an expression that fails validation. The numeric
  // field clamps to [1, 360], so out-of-range angles are only reachable
  // through a stale initial payload.
  const boundExpression = expression.trim()
  const expressionsKey = JSON.stringify(driven.patch())
  const expressionsPatch = useMemo(() => JSON.parse(expressionsKey) as { expressions?: DrivenExpressions }, [expressionsKey])
  const previewIntent = useMemo<RevolvePreviewIntent | null>(() => {
    if (!revolvableProfile) return null
    if (!Number.isFinite(angleDeg) || angleDeg <= 0 || angleDeg > 360) return null
    if (boundExpression !== '' && !validateFeatureExpression(boundExpression).ok) return null
    return {
      mode,
      ...(editing && featureId !== undefined ? { featureId } : {}),
      sketchId,
      ...(profileSelector !== undefined ? { profileSelector } : {}),
      angleDeg,
      axis,
      ...expressionsPatch,
    }
  // the axis is read from its key
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revolvableProfile, angleDeg, boundExpression, expressionsPatch, mode, editing, featureId, sketchId, profileSelector, axisKey])

  useEffect(() => {
    onPreviewIntent?.(previewIntent)
  }, [onPreviewIntent, previewIntent])

  const beginProfilePick = (): void => {
    if (onStartProfilePick === undefined) return
    setIsPickingProfile(true)
    const stop = onStartProfilePick({
      allowedIds: sketches.map((option) => option.id),
      prompt: workbenchText('RevolveDialog.clickAClosedSketchRegionForTheRevolveProfile'),
      maxPicks: 1,
      onDone: ([result]) => {
        if (result !== undefined) {
          setSketchId(result.sketchId)
          setProfileSelector(result.profileSelector)
          setTreeSelectionActive(false)
        }
        stopProfilePickRef.current = undefined
        setIsPickingProfile(false)
      },
      onCancel: () => {
        stopProfilePickRef.current = undefined
        setIsPickingProfile(false)
      },
    })
    stopProfilePickRef.current = typeof stop === 'function' ? stop : undefined
  }

  const cancelProfilePick = (): void => {
    const stop = stopProfilePickRef.current
    stopProfilePickRef.current = undefined
    if (stop !== undefined) stop()
    else setIsPickingProfile(false)
  }

  const handleApply = async (): Promise<void> => {
    const bound = expression.trim()
    if (bound !== '') {
      const validation = validateFeatureExpression(bound)
      if (!validation.ok) {
        setExpressionError(`${validation.diag?.code}: ${JSON.stringify(validation.diag?.params)}`)
        return
      }
    }
    setExpressionError(undefined)
    setApplyError(undefined)
    // WO-039: commit-time guard BEFORE any history command. The page verifies
    // the current dialog intent IS the accepted ready intent and the session
    // baseline fingerprint still matches; a refusal never reaches execute.
    if (onApplyGuard !== undefined) {
      if (previewIntent === null) {
        setApplyError(workbenchText('RevolveDialog.revolveApplyRefusedTheAcceptedPreviewIsNoLonger'))
        return
      }
      const refusal = await onApplyGuard(previewIntent)
      if (refusal !== undefined) {
        setApplyError(refusal)
        return
      }
    }
    const paramConsumes = driven.consumes()

    if (editing && featureId !== undefined) {
      const node = dag.getNode(featureId)
      const { expressions: _priorExpressions, profileSelector: _priorProfileSelector, axisDatumId: _priorAxis, axisRef: _priorAxisRef, ...restPayload } = node?.payload ?? {}
      const payload = {
        ...restPayload,
        sketchId,
        ...(profileSelector !== undefined ? { profileSelector } : {}),
        angleDeg,
        ...driven.patch(),
        ...axisFields,
      }
      const nonProfileConsumes = (node?.consumes ?? []).filter((c) => c !== existing?.sketchId && c !== existing?.axisDatumId && !c.startsWith('param:'))
      const axisConsumes = revolveAxisConsumes(axisFields)
      try {
        history.execute(new EditFeaturePayloadCommand(featureId, payload, [...new Set([sketchId, ...nonProfileConsumes, ...axisConsumes, ...paramConsumes])]))
      } catch (err) {
        setApplyError(err instanceof Error ? err.message : String(err))
        return
      }
      remember({ angleDeg, worldAxisKey: axisKey.startsWith('world:') ? axisKey : null, driven: driven.patch() })
      onApplied(featureId)
    } else {
      const id = nextId(dag, 'F')
      const payload = {
        opType: 'revolve',
        sketchId,
        ...(profileSelector !== undefined ? { profileSelector } : {}),
        angleDeg,
        ...driven.patch(),
        ...axisFields,
        name: workbenchText('RevolveDialog.revolve', { id: String(id) }),
      }
      try {
        history.execute(createFeatureCommand(dag, { id, kind: 'feature', consumes: [...new Set([sketchId, ...revolveAxisConsumes(axisFields), ...paramConsumes])], payload }))
      } catch (err) {
        setApplyError(err instanceof Error ? err.message : String(err))
        return
      }
      remember({ angleDeg, worldAxisKey: axisKey.startsWith('world:') ? axisKey : null, driven: driven.patch() })
      onApplied(id)
    }
    onClose()
  }

  // In-view handles (B4c): the same values and edits for the New UI's feature card (this dialog stays
  // their owner), and the angle as an arc about the axis from the profile's middle. A driving
  // expression owns the angle: no handle then, and the dialog stays in view to show it.
  const axisResolved = revolveAxisLine(dag, axisFields)
  const axisLine = axisResolved.ok ? axisResolved.axis : undefined
  const handleProfileKey = JSON.stringify([sketchId, profileSelector ?? null])
  const angleHandles = useMemo(() => {
    if (isPickingProfile || expression.trim() !== '' || axisLine === undefined) return []
    const regions = dag.getNode(sketchId)?.payload.regions
    if (!Array.isArray(regions)) return []
    const resolution = resolveProfileSelector(regions as ProfileRegion[], profileSelector)
    const centre = resolution.ok ? profilesCentre(resolution.profiles) : null
    if (centre === null) return []
    const t = (v: Vec3) => [v.x, v.y, v.z] as const
    return angleHandleSpec({ fieldId: 'angle', label: workbenchText('RevolveDialog.angle'), value: angleDeg,
      axisOrigin: t(axisLine.origin), axisDir: t(axisLine.dir), from: centre, min: 1, max: 360 })
  // the profile is read from its key; the axis from its id
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handleProfileKey, axisKey, angleDeg, expression, isPickingProfile])
  // A5: the Sketch row below names the sketch, so Profile says which regions.
  const sketchRegionCount = Array.isArray(regionsOfSketch) ? regionsOfSketch.length : 0
  const profileLabel = sketchRegionCount > 0
    ? profileSelector?.kind === 'region'
      ? workbenchText('ExtrudeDialog.ofRegions', { selectedCount: '1', totalCount: String(sketchRegionCount) })
      : workbenchText('ExtrudeDialog.wholeSketch')
    : sketches.find((option) => option.id === sketchId)?.label ?? (sketchId || null)
  usePublishRunningCard({
    kind: 'revolve',
    handles: angleHandles,
    applyBlocked: !profileAvailable ? 'sketch-and-model-workbench:RevolveDialog.selectAnAvailableUpstreamSketchProfile' as MessageKey
      // B-08: the card says why, instead of the floating dialog with its own OK/Cancel
      : profileAxisIncompatible ? 'sketch-and-model-workbench:RevolveDialog.axisLiesAcrossProfile' as MessageKey
      : previewControlled && previewState?.status === 'pending' ? 'sketch-and-model-workbench:RevolveDialog.updatingPreview' as MessageKey : undefined,
    ...(isPickingProfile ? { prompt: workbenchText('RevolveDialog.clickAClosedSketchProfileInTheViewportHover') } : {}),
    // what the card cannot carry keeps the dialog in view: a refusal or an error (B-04: the card
    // shows a formula itself now)
    needsDialog: applyError !== undefined || expressionError !== undefined
      || (previewControlled && previewState?.status === 'refused'),
    sections: [
      { id: 'input', caption: runtimeText('card.input'), fields: [
        { kind: 'reference', id: 'profile', label: workbenchText('RevolveDialog.profile'), value: profileLabel, placeholder: workbenchText('RevolveDialog.pickProfileInViewport'), active: isPickingProfile },
        { kind: 'select', id: 'sketch', label: workbenchText('RevolveDialog.sketch').replace(/[:\s]+$/, ''), value: sketchId, options: sketches.map((option) => ({ value: option.id, label: option.label })) },
        { kind: 'select', id: 'axis', label: workbenchText('RevolveDialog.axis'), value: axisKey, options: axisOptions },
      ] },
      { id: 'extent', caption: runtimeText('card.extent'), fields: [
        { kind: 'number', id: 'angle', label: workbenchText('RevolveDialog.angle'), value: Number.isFinite(angleDeg) ? angleDeg : null, quantity: 'angle', drivable: true, expression: driven.of('angleDeg') },
      ] },
    ],
    setField: (id, value) => {
      if (id === 'sketch' && typeof value === 'string') { setSketchId(value); setProfileSelector({ kind: 'whole-sketch' }); setTreeSelectionActive(false) }
      else if (id === 'axis' && typeof value === 'string') setAxisKey(value)
      else if (id === 'angle' && typeof value === 'number') { driven.setRaw('angleDeg', ''); setAngleDeg(Math.min(360, Math.max(1, value))) }
    },
    setFieldFormula: (id, text) => (id === 'angle' ? driven.bind('angleDeg', text, setAngleDeg) : null),
    activateField: (id) => {
      if (id === 'profile') { if (isPickingProfile) cancelProfilePick(); else beginProfilePick() }
    },
    apply: () => { if (!applyDisabled && !isPickingProfile) void handleApply() },
    cancel: isPickingProfile ? cancelProfilePick : onClose,
  })

  return (
    <DialogShell
      title={editing ? workbenchText('RevolveDialog.editRevolve') : workbenchText('RevolveDialog.revolve2')}
      onApply={() => { void handleApply() }}
      onCancel={isPickingProfile ? cancelProfilePick : onClose}
      cancelLabel={isPickingProfile ? workbenchText('RevolveDialog.stopPicking') : workbenchText('RevolveDialog.cancel')}
      applyDisabled={applyDisabled || isPickingProfile}
      floatingPalette
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <button
          type="button"
          className="op-pick-btn"
          data-testid="revolve-pick-profile"
          disabled={onStartProfilePick === undefined}
          aria-pressed={isPickingProfile}
          onClick={isPickingProfile ? cancelProfilePick : beginProfilePick}
        >
          {isPickingProfile ? workbenchText('RevolveDialog.cancelProfilePick') : workbenchText('RevolveDialog.pickProfileInViewport')}
          <span className="op-pick-count">
            {(sketches.find((option) => option.id === sketchId)?.label ?? sketchId) || workbenchText('RevolveDialog.none')}
            {profileSelector?.kind === 'region' ? workbenchText('RevolveDialog.chosenRegion') : ''}
          </span>
        </button>
        {treeSelectionActive && (
          <div data-testid="revolve-tree-sketch-status" style={{ color: 'var(--text-accent)', fontSize: 'var(--font-size-sm)' }}>
            {workbenchText('RevolveDialog.sketch')}{sketches.find((option) => option.id === sketchId)?.label ?? sketchId}{workbenchText('RevolveDialog.fromTheDesignTreeWholeSketch')}</div>
        )}
        {isPickingProfile && (
          <div data-testid="revolve-profile-pick-guidance" style={{ color: 'var(--text-accent)', fontSize: 'var(--font-size-sm)' }}>
            {workbenchText('RevolveDialog.clickAClosedSketchProfileInTheViewportHover')}</div>
        )}
        {profileSelector?.kind === 'region' && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span data-testid="revolve-selected-profile-region" style={{ color: 'var(--text-accent)', fontSize: 'var(--font-size-sm)' }}>
              {workbenchText('RevolveDialog.chosenOneClosedRegion')}</span>
            <Button native
              type="button"
              emphasis="secondary"
              data-testid="revolve-use-whole-sketch"
              onClick={() => {
                setProfileSelector({ kind: 'whole-sketch' })
                setTreeSelectionActive(false)
              }}
            >
              {workbenchText('RevolveDialog.useWholeSketch')}</Button>
          </div>
        )}
        <details>
          <summary style={{ color: 'var(--text-muted)', cursor: 'pointer' }}>{workbenchText('RevolveDialog.chooseProfileByNameFallback')}</summary>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
            <span style={{ width: 70, color: 'var(--text-muted)' }}>{workbenchText('RevolveDialog.profile')}</span>
            <select
              data-testid="revolve-profile-select"
              value={sketchId}
              onChange={(e) => {
                setSketchId(e.target.value)
                setProfileSelector({ kind: 'whole-sketch' })
                setTreeSelectionActive(false)
              }}
              style={{ flex: 1 }}
            >
              {!profileAvailable && sketchId !== '' && <option value={sketchId}>{workbenchText('RevolveDialog.unavailable')}{sketchId}{workbenchText('RevolveDialog.value')}</option>}
              {sketches.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </details>
        {!profileAvailable && (
          <div data-testid="revolve-profile-error" style={{ color: 'var(--text-danger)', fontSize: 'var(--font-size-sm)' }}>
            {workbenchText('RevolveDialog.selectAnAvailableUpstreamSketchProfile')}</div>
        )}
        <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ width: 70, color: 'var(--text-muted)' }}>{workbenchText('RevolveDialog.axis')}</span>
          <select data-testid="revolve-axis" value={axisKey} onChange={(e) => setAxisKey(e.target.value)} style={{ flex: 1 }}>
            {!axisOptions.some((option) => option.value === axisKey) && <option value={axisKey}>{workbenchText('RevolveDialog.unavailable')}{axisKey}{workbenchText('RevolveDialog.value')}</option>}
            {axisOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>

        <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ width: 70, color: 'var(--text-muted)' }}>{workbenchText('RevolveDialog.angle')}</span>
          <span data-testid="revolve-angle" style={{ flex: 1 }}>
            <NumericInput value={angleDeg} onChange={setAngleDeg} min={1} max={360} disabled={expression.trim() !== ''} style={{ width: '100%' }} />
          </span>
          <span style={{ color: 'var(--text-muted)', fontSize: 'var(--font-size-sm)' }}>{workbenchText('RevolveDialog.deg')}</span>
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ width: 70, color: 'var(--text-muted)' }}>{workbenchText('RevolveDialog.fx')}</span>
          <input
            data-testid="revolve-angle-expression"
            type="text"
            placeholder={workbenchText('RevolveDialog.optionalDrivingExpressionEG180Extra')}
            value={expression}
            onChange={(e) => setExpression(e.target.value)}
            style={{ flex: 1 }}
          />
        </label>
        {expressionError !== undefined && (
          <div data-testid="revolve-angle-expression-error" style={{ color: 'var(--text-danger)', fontSize: 'var(--font-size-sm)' }}>
            {readableInternalIds(expressionError)}
          </div>
        )}
        {previewControlled && (
          <div
            data-testid="revolve-preview-status"
            data-status={previewState?.status ?? 'idle'}
            aria-live="polite"
            style={{
              color: previewState?.status === 'refused' ? 'var(--text-danger)' : 'var(--text-muted)',
              fontSize: 'var(--font-size-sm)',
            }}
          >
            {previewState?.status === 'refused'
              ? previewState.message
              : previewState?.status === 'pending'
                ? workbenchText('RevolveDialog.updatingPreview')
                : previewState?.status === 'ready'
                  ? workbenchText('RevolveDialog.livePreviewReady')
                  : ''}
          </div>
        )}
        {profileAxisIncompatible && (
          <div data-testid="revolve-apply-blocked-reason" role="status" style={{ color: 'var(--text-danger)', fontSize: 'var(--font-size-sm)' }}>
            {axisIncompatibleMessage(axisWords)}
          </div>
        )}
        {applyError !== undefined && (
          <div data-testid="revolve-apply-error" style={{ color: 'var(--text-danger)', fontSize: 'var(--font-size-sm)' }}>
            {readableInternalIds(applyError)}
          </div>
        )}
      </div>
    </DialogShell>
  )
}
