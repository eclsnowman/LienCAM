import { useCommittedDialogSettings } from './committedSettings'
import { setProfileTargetConsumer } from '../runtime/profileTarget'
import { Button } from '../../kit'
import { readableInternalIds } from '../../../lib/operatorLabels'
import { Toggle } from '../../kit'
// WO INT-4A: extrude dialog on the BoxSizeDialog pattern -- 'create' mode
// picks a sketch profile + a DRIVING distance and inserts a new 'feature'
// DAG node (InsertNodeCommand, undo removes it); 'edit' mode reuses the
// EditFeaturePayloadCommand seam BoxSizeDialog itself proves. The actual
// makeExtrude kernel call lives in the page's regen executor (never in this
// dialog), mirroring BoxSizeDialog/ChassisDemo's own dialog-vs-page split.
//
// WO INT-4A-R1 (R1.1): distance is DRIVING per the WO mission -- an optional
// bound expression (workbench/featureDimension.ts, the SAME DOC-4 parser/
// evaluator src/sketch3d/dimensionBinding.ts reuses) makes it expression-
// capable, re-evaluated on every regen pass through the page's executor.
// While bound, the numeric field shows the last-good evaluated value and is
// read-only; clearing the expression un-binds it, keeping that last-good
// value as a plain literal (mirrors unbindDimensionExpression).
//
// WO UI-51A: the dialog now surfaces the extrude parameter model wired through
// this stage -- DIRECTION (up / down / symmetric-midplane) and BOOLEAN MODE
// (new body / add / remove / intersect). The direction/boolMode->kernel
// mapping is NOT duplicated here; it lives once in workbench/extrudeParams.ts
// (shared with the page's executor). Edit mode exposes the same profile,
// boolean mode, and target controls as create. Applying those topology edits
// rewrites payload + consumes in the same EditFeaturePayloadCommand step.
// draftAngleDeg is an accepted-and-ignored kernel trap field and is
// deliberately NOT exposed (see extrudeParams.ts header).
//
// WO-3234: Thin. A toggle with wall thickness and side (Inside / Outside /
// Center) writes wallMode 'thin' + wallThickness + wallSide; with Thin off the
// payload is the ordinary solid's and a left-over thickness is never checked.
// WO-3235: Thin runs on every end condition. On Up to next / part one line
// says each wall stops on its own section, the hollow centre not counting.
// WO-3237: with Thin on, "Wall along" can name one open chain of the sketch
// (the Sweep path list, the WO-3236 selector). Its side is Left / Right /
// Center of the chain's persisted direction; Reverse flips that direction and
// the viewport arrow shows it. An open chain is never built solid: with Thin
// off it says so in one line and Apply stays off.
// WO-3239: Output - Solid (absent, as before) or Surface. Surface sweeps the
// chosen open chain, or the chosen regions' boundaries, into an uncapped sheet
// written as output 'surface'. It is a new body only: Result is fixed to New
// body and one line says why; Thin is not offered (a sheet has no wall).
//
// WO-035 (UI-107 slice 2): the dialog's live-preview seam, following the
// OffsetPlaneDialog shape. The intent is geometric only; the page owns the
// FeaturePreviewSession and hands preview status back down. Apply routes
// through onApplyGuard BEFORE any history command executes, so a stale or
// mismatched preview refuses the commit rather than committing blind.

import { useText, textFor } from '../../../i18n'
const workbenchText = textFor('sketch-and-model-workbench')
/** Rule 11: why a region box cannot change (a sketch with one profile; the last region left). */
const EXTRUDE_WHOLE_SKETCH_ONLY = { ready: false, reason: 'sketch-and-model-workbench:ExtrudeDialog.wholeSketchOnly' } as const
const EXTRUDE_KEEP_ONE_REGION = { ready: false, reason: 'sketch-and-model-workbench:ExtrudeDialog.keepOneRegion' } as const
const thinText = textFor('thin-extrude.wo3234')
const thinEndsText = textFor('thin-extrude-ends.wo3235')
const thinOpenText = textFor('thin-open-extrude.wo3237')
const runtimeText = textFor('model-runtime.wo3300')
const surfaceText = textFor('surface-extrude.wo3239')
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { NumericInput } from '../../ui/NumericInput'
import type { CommandHistory, FeatureDag } from '../../../doc'
import type { ExtrudeEndTargetIdentity, ExtrudeOutput, ProfileRegion, ThinExtrudeSide, ThinOpenSide } from '../../../geom/geom-service'
import { reverseSweepPathSelector } from '../../../geom/sweep-path'
import { sweepPathKey } from '../workbench/sweepPathPicker'
import { DialogShell } from './DialogShell'
import { RowSelect } from './RowSelect'
import { usePublishRunningCard } from '../runtime/runningCard'
import { extrudeHandleSpecs } from '../inview/handleSpec'
import type { MessageKey } from '../../../notices/types'
import { EditFeaturePayloadCommand } from './EditFeaturePayloadCommand'
import { createFeatureCommand } from './createFeatureCommand'
import { nextId } from './nextId'
import { validateFeatureExpression } from '../workbench/featureDimension'
import { useDrivenFields } from './drivenFields'
import type { DrivenExpressions } from '../../../doc'
import {
  DEFAULT_EXTRUDE_BOOL_MODE,
  DEFAULT_EXTRUDE_DIRECTION,
  DEFAULT_EXTRUDE_END_CONDITION,
  DEFAULT_THIN_OPEN_WALL_SIDE,
  DEFAULT_THIN_WALL_SIDE,
  DEFAULT_THIN_WALL_THICKNESS,
  EXTRUDE_BOOL_MODES,
  EXTRUDE_BOOL_MODE_LABELS,
  EXTRUDE_DIRECTIONS,
  EXTRUDE_DIRECTION_LABELS,
  EXTRUDE_END_CONDITIONS,
  EXTRUDE_END_CONDITION_LABELS,
  EXTRUDE_OUTPUTS,
  EXTRUDE_OUTPUT_LABELS,
  THIN_OPEN_WALL_SIDES,
  THIN_OPEN_WALL_SIDE_LABELS,
  THIN_WALL_SIDES,
  THIN_WALL_SIDE_LABELS,
  isExtrudeBoolMode,
  isExtrudeDirection,
  isExtrudeEndCondition,
  isExtrudeOutput,
  isThinOpenWallSide,
  isThinWallSide,
  type ExtrudeBoolMode,
  type ExtrudeDirection,
  type ExtrudeEndCondition,
} from '../workbench/extrudeParams'
import {
  profilePickCandidatesForSketch,
  profilePickKey,
  type ProfilePickResult,
  type ProfilePickStopper,
  type StartProfilePick,
} from '../workbench/profileRegionPicker'
import { openChainCandidatesForSketch, type ProfileSelector, type RegionSignature } from '../workbench/regionSelector'
import { isNoProfile, profileHeld, toggleProfile, type HeldProfile } from '../workbench/profileToggle'

export interface ExtrudeFeaturePayload {
  opType: 'extrude'
  sketchId: string
  /** Missing means legacy first closed region; explicit picks remain stable across region reorder. */
  profileSelector?: ProfileSelector
  /** POSITIVE magnitude -- direction (not sign) says up/down (extrudeParams.ts). */
  distance: number
  direction: ExtrudeDirection
  endCondition: ExtrudeEndCondition
  /** Signed distance from the picked/automatic terminal back toward or past it. */
  terminalOffset?: number
  /** Durable same-item target for selected face/plane, body, or vertex modes. */
  endTarget?: ExtrudeEndTargetIdentity
  /** Exact kernel-resolved target set retained for automatic terminal modes. */
  resolvedEndTargets?: ExtrudeEndTargetIdentity[]
  boolMode: ExtrudeBoolMode
  /** required iff boolMode !== 'newBody': the target body feature id. */
  targetFeatureId?: string
  /** B-04: the formulas that drive its sizes, by field ('distance': '2*base+5'); see doc/params/driven.ts. */
  expressions?: DrivenExpressions
  /** WO-3234: absent = solid. 'thin' requires wallThickness and wallSide. */
  wallMode?: 'solid' | 'thin'
  wallThickness?: number
  /** WO-3237: left / right / center of travel when profileSelector is a sketch-chain. */
  wallSide?: ThinExtrudeSide | ThinOpenSide
  /** WO-3239: absent = solid. 'surface' = an uncapped sheet, newBody only. */
  output?: ExtrudeOutput
  name: string
}

/** WO-3234: the Thin part of a preview intent / payload; present only for Thin. */
export interface ExtrudeWallIntent {
  wallMode?: 'thin'
  wallThickness?: number
  wallSide?: ThinExtrudeSide | ThinOpenSide
}

/** WO-3234: the wall keys an Apply (and the preview that must equal it) writes.
 *  Thin writes all three. Solid writes nothing on a new extrude -- absent means
 *  solid -- and keeps an explicit 'solid' on an edited one that already said so
 *  (every reopened pre-Thin extrude does), dropping any stale thickness/side. */
export function extrudeWallPayloadFields(wall: ExtrudeWallIntent, priorWallMode?: unknown): Record<string, unknown> {
  if (wall.wallMode === 'thin') {
    return { wallMode: 'thin', wallThickness: wall.wallThickness, wallSide: wall.wallSide }
  }
  return priorWallMode === undefined ? {} : { wallMode: 'solid' }
}

/** WO-3239: the Output part of a preview intent / payload; present only for Surface. */
export interface ExtrudeOutputIntent {
  output?: 'surface'
}

/** WO-3239: the output key an Apply (and its preview) writes. Surface writes
 *  'surface'. Solid writes nothing on a new extrude -- absent means solid --
 *  and an edited extrude that said 'surface' is written back as 'solid'. */
export function extrudeOutputPayloadFields(intent: ExtrudeOutputIntent, priorOutput?: unknown): Record<string, unknown> {
  if (intent.output === 'surface') return { output: 'surface' }
  return priorOutput === undefined ? {} : { output: 'solid' }
}

// WO-035 (UI-107 slice 2): one preview request. Geometric fields only (the
// feature name never rides here, so renaming can't kill the ghost). This shape
// is deliberately the PROFILE-CONSUMING template revolve/sweep/loft will
// extend: a sketch profile reference + a newBody/add-or-cut target.
export interface ExtrudePreviewIntent extends ExtrudeWallIntent, ExtrudeOutputIntent {
  mode: 'create' | 'edit'
  /** edit mode only */
  featureId?: string
  sketchId: string
  profileSelector?: ProfileSelector
  /** POSITIVE magnitude, already clamped by the dialog's numeric field. */
  distance: number
  direction: ExtrudeDirection
  endCondition: ExtrudeEndCondition
  terminalOffset?: number
  endTarget?: ExtrudeEndTargetIdentity
  boolMode: ExtrudeBoolMode
  /** present iff boolMode !== 'newBody' */
  targetFeatureId?: string
  /** B-04: the formulas that drive its sizes; the scratch replay works them out. */
  expressions?: DrivenExpressions
}

export type ExtrudePreviewState =
  | { status: 'idle' | 'pending' | 'ready' }
  | { status: 'refused'; message: string }

export interface ExtrudeApplyAcceptance {
  resolvedEndTargets?: ExtrudeEndTargetIdentity[]
}

/** MW-PICKS-1 (Q-68): the boolean-target body pick, ported straight from
 *  BooleanDialog's RequestBooleanBodyPick -- a single role (Extrude has one
 *  target, not a target+tool sequence), so no role parameter. The caller
 *  (SolidsWorkbenchPage) arms a viewport body-click session, drives hover
 *  highlight + console feedback, and resolves excludedIds/onPicked exactly
 *  like Boolean's own callback. */
export type RequestExtrudeTargetPick = (
  excludedIds: readonly string[],
  onPicked: (featureId: string) => void,
) => void

export type ExtrudeEndTargetPickKind = 'face' | 'part' | 'vertex'

export interface ExtrudeEndTargetSelection {
  identity: ExtrudeEndTargetIdentity
  label: string
}

export type RequestExtrudeEndTargetPick = (
  kind: ExtrudeEndTargetPickKind,
  onPicked: (selection: ExtrudeEndTargetSelection) => void,
) => void

export interface ExtrudeDialogProps {
  dag: FeatureDag
  history: CommandHistory
  mode: 'create' | 'edit'
  /** required in edit mode */
  featureId?: string
  /** required in create mode */
  sketchOptions?: Array<{ id: string; label: string }>
  treeSketchPick?: { sketchId: string; nonce: number }
  onTreePickConsumed?: (nonce: number) => void
  /** body features selectable as an add/remove/intersect target */
  bodyOptions?: Array<{ id: string; label: string }>
  /** Starts the shared workbench viewport profile picker. */
  onStartProfilePick?: StartProfilePick
  /** Keeps the chosen-region outline synchronized with secondary selection controls. */
  onProfileSelectionChange?: (selection: ProfilePickResult | null) => void
  /** MW-PICKS-1: starts the shared workbench viewport target-body picker.
   *  The name dropdown (below) stays as the second path either way. */
  onRequestTargetPick?: RequestExtrudeTargetPick
  /** Starts the viewport/tree picker for a target-driven terminal condition. */
  onRequestEndTargetPick?: RequestExtrudeEndTargetPick
  /** Clears the page-owned terminal picker when the condition changes/closes. */
  onCancelEndTargetPick?: () => void
  /** Stable display name for a restored target identity. */
  endTargetLabel?: (identity: ExtrudeEndTargetIdentity) => string
  onApplied(featureId: string): void
  onClose(): void
  /** WO-035: page-owned preview session status (idle/pending/ready/refused). */
  previewState?: ExtrudePreviewState
  /** WO-035: emitted on every geometric change; null when the current values
   *  cannot form a valid preview (missing profile/target, bad expression). */
  onPreviewIntent?: (intent: ExtrudePreviewIntent | null) => void
  /** WO-035: commit-time guard, REQUIRED semantics from day one (WO-030's
   *  audit lesson): runs BEFORE history.execute and refuses Apply unless the
   *  dialog intent IS the accepted ready intent and the session baseline
   *  fingerprint still matches the authored model. */
  onApplyGuard?: (intent: ExtrudePreviewIntent) => Promise<string | ExtrudeApplyAcceptance | undefined>
  /** The open mesh part (an STL) as an Add / Remove target, create only. Choosing it takes the
   *  mesh into the model as its own step (`take`), and the target becomes that body. */
  meshTarget?: { id: string; label: string; take: () => Promise<{ ok: true; id: string } | { ok: false; error: string }> }
}

const DEFAULT_DISTANCE = 15

function explicitRegionSignatures(selector: ProfileSelector | undefined): RegionSignature[] | null {
  if (selector?.kind === 'region') {
    return [{ signature: selector.signature, ...(selector.ordinal === undefined ? {} : { ordinal: selector.ordinal }) }]
  }
  return selector?.kind === 'regions' ? selector.regions : null
}

function selectorFromProfilePicks(results: readonly ProfilePickResult[]): ProfileSelector | undefined {
  if (results.length === 0) return undefined
  if (results.length === 1) return results[0].profileSelector
  const regions: RegionSignature[] = []
  for (const result of results) {
    if (result.profileSelector.kind !== 'region') return result.profileSelector
    regions.push({
      signature: result.profileSelector.signature,
      ...(result.profileSelector.ordinal === undefined ? {} : { ordinal: result.profileSelector.ordinal }),
    })
  }
  return { kind: 'regions', regions }
}

function extrudeRegionSummary(selectedCount: number, totalCount: number): string {
  return workbenchText('ExtrudeDialog.ofRegions', { selectedCount: String(selectedCount), totalCount: String(totalCount) })
}

function extrudeNameWithRegionSummary(name: string, summary?: string): string {
  const baseName = name.replace(/ - \d+ of \d+ regions$/, '')
  return summary === undefined ? baseName : `${baseName} - ${summary}`
}

export function isUpstreamProducer(dag: FeatureDag, featureId: string | undefined, producerId: string): boolean {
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

export function ExtrudeDialog({ dag, history, mode, featureId, sketchOptions, treeSketchPick, onTreePickConsumed, bodyOptions, onStartProfilePick, onProfileSelectionChange, onRequestTargetPick, onRequestEndTargetPick, onCancelEndTargetPick, endTargetLabel, onApplied, onClose, previewState, onPreviewIntent, onApplyGuard, meshTarget }: ExtrudeDialogProps) {
  const workbenchText = useText('sketch-and-model-workbench')
  const editing = mode === 'edit'
  const { initial, remember } = useCommittedDialogSettings(dag, 'extrude', editing)
  const existing = editing && featureId !== undefined ? (dag.getNode(featureId)?.payload as Record<string, unknown> | undefined) : undefined
  const suppliedSketches = sketchOptions ?? dag.nodeIds()
    .filter((id) => dag.getNode(id)?.kind === 'sketch')
    .map((id) => ({ id, label: String(dag.getNode(id)?.payload.name ?? id) }))
  const suppliedBodies = bodyOptions ?? []
  const sketches = suppliedSketches.filter((option) => !editing || isUpstreamProducer(dag, featureId, option.id))
  const bodies = suppliedBodies.filter((option) => !editing || isUpstreamProducer(dag, featureId, option.id))
  const meshOption = editing ? undefined : meshTarget
  const targetOptions = meshOption === undefined ? bodies : [...bodies, { id: meshOption.id, label: meshOption.label }]
  const [sketchId, setSketchId] = useState<string>((existing?.sketchId as string | undefined) ?? sketchOptions?.[0]?.id ?? '')
  const [profileSelector, setProfileSelector] = useState<ProfileSelector | undefined>(
    existing?.profileSelector as ProfileSelector | undefined,
  )
  const [treeSelectionActive, setTreeSelectionActive] = useState(false)
  const [isPickingProfile, setIsPickingProfile] = useState(false)
  const [profilePickDraft, setProfilePickDraft] = useState<readonly ProfilePickResult[]>([])
  const [draftReported, setDraftReported] = useState(false)
  const stopProfilePickRef = useRef<ProfilePickStopper | undefined>(undefined)
  const handledTreeSketchPickNonceRef = useRef(0)
  const [distance, setDistance] = useState<number>(initial('distance', (existing?.distance as number | undefined) ?? DEFAULT_DISTANCE))
  // B-04: the sizes a formula drives (distance, wall, offset), kept as the payload's one map
  const driven = useDrivenFields(initial('driven', existing), dag)
  const expression = driven.of('distance') ?? ''
  const setExpression = (text: string): void => driven.setRaw('distance', text)
  const [direction, setDirection] = useState<ExtrudeDirection>(initial('direction', isExtrudeDirection(existing?.direction) ? existing.direction : DEFAULT_EXTRUDE_DIRECTION))
  const [endCondition, setEndCondition] = useState<ExtrudeEndCondition>(initial('endCondition', isExtrudeEndCondition(existing?.endCondition)
      ? existing.endCondition
      : existing?.direction === 'midplane'
        ? 'symmetric'
        : DEFAULT_EXTRUDE_END_CONDITION))
  const [terminalOffset, setTerminalOffset] = useState<number>(initial('terminalOffset', typeof existing?.terminalOffset === 'number' && Number.isFinite(existing.terminalOffset) ? existing.terminalOffset : 0))
  const [endTarget, setEndTarget] = useState<ExtrudeEndTargetIdentity | undefined>(
    existing?.endTarget !== null && typeof existing?.endTarget === 'object'
      ? existing.endTarget as ExtrudeEndTargetIdentity
      : undefined,
  )
  const [pickedEndTargetLabel, setPickedEndTargetLabel] = useState<string | undefined>(undefined)
  const [chosenBoolMode, setBoolMode] = useState<ExtrudeBoolMode>(initial('chosenBoolMode', isExtrudeBoolMode(existing?.boolMode) ? existing.boolMode : DEFAULT_EXTRUDE_BOOL_MODE))
  // WO-3239: Surface output. A surface is a new body and never Thin; the
  // solid-only choices stay remembered and come back when Solid is chosen.
  const [output, setOutput] = useState<ExtrudeOutput>(initial('output', isExtrudeOutput(existing?.output) ? existing.output : 'solid'))
  const surface = output === 'surface'
  const boolMode: ExtrudeBoolMode = surface ? 'newBody' : chosenBoolMode
  const [targetFeatureId, setTargetFeatureId] = useState<string>(
    typeof existing?.targetFeatureId === 'string' ? (existing.targetFeatureId as string) : bodies[0]?.id ?? '',
  )
  const [thinChosen, setThin] = useState<boolean>(initial('thinChosen', existing?.wallMode === 'thin'))
  const thin = thinChosen && !surface
  const [wallThickness, setWallThickness] = useState<number>(initial('wallThickness', typeof existing?.wallThickness === 'number' && Number.isFinite(existing.wallThickness) && existing.wallThickness > 0
      ? existing.wallThickness
      : DEFAULT_THIN_WALL_THICKNESS))
  const [wallSide, setWallSide] = useState<ThinExtrudeSide | ThinOpenSide>(initial('wallSide', isThinWallSide(existing?.wallSide) || isThinOpenWallSide(existing?.wallSide) ? existing.wallSide : DEFAULT_THIN_WALL_SIDE))
  const [expressionError, setExpressionError] = useState<string | undefined>(undefined)
  const [applyError, setApplyError] = useState<string | undefined>(undefined)
  // The mesh part as the target: taken into the model once, while the dialog waits.
  const meshTakeRef = useRef<'idle' | 'taking' | 'failed'>('idle')

  const profileAvailable = sketches.some((option) => option.id === sketchId)
  const treeSketchPickAvailable = treeSketchPick !== undefined && sketches.some((option) => option.id === treeSketchPick.sketchId)
  const sketchNode = dag.getNode(sketchId)
  const profileCandidates = profilePickCandidatesForSketch(
    sketchId,
    sketchNode?.payload.profile as ProfileRegion | undefined,
    sketchNode?.payload.regions as ProfileRegion[] | undefined,
  )
  const explicitRegions = explicitRegionSignatures(profileSelector)
  // P2-26: every region unpicked leaves no profile; nothing previews and Finish waits for a pick.
  // While the view pick runs, what it has lit (nothing at first) is the profile the preview follows.
  const liveSelector = useMemo<ProfileSelector | undefined>(() => isPickingProfile && draftReported
    ? selectorFromProfilePicks(profilePickDraft) ?? { kind: 'regions', regions: [] }
    : profileSelector, [isPickingProfile, draftReported, profilePickDraft, profileSelector])
  const noProfile = isNoProfile(liveSelector)
  // WO-3237: an open chain chosen for a Thin wall, and the side read from its
  // travel direction. A side kept from the other kind of selection (Inside on
  // a chain, Left on a region) shows and builds as that kind's default.
  const chainSelector = profileSelector?.kind === 'sketch-chain' ? profileSelector : undefined
  const chainSelected = chainSelector !== undefined
  const effectiveWallSide: ThinExtrudeSide | ThinOpenSide = chainSelected
    ? (isThinOpenWallSide(wallSide) ? wallSide : DEFAULT_THIN_OPEN_WALL_SIDE)
    : (isThinWallSide(wallSide) ? wallSide : DEFAULT_THIN_WALL_SIDE)
  // Listed only while Thin or Surface is on: the chain chooser lives in those rows.
  const chainCandidates = thin || surface ? openChainCandidatesForSketch(sketchId, (id) => dag.getNode(id)).candidates : []
  const chainKey = chainSelector === undefined ? '' : sweepPathKey(chainSelector)
  const chainNeedsThin = chainSelected && !thin && !surface
  const selectedRegionCount = isPickingProfile
    ? profilePickDraft.length
    : chainSelected ? 0 : explicitRegions?.length ?? profileCandidates.length
  const profileRegionSummary = extrudeRegionSummary(selectedRegionCount, profileCandidates.length)
  const featureRegionSummary = profileSelector?.kind === 'regions' ? profileRegionSummary : undefined
  const explicitlySelectedKeys = new Set((explicitRegions ?? []).map((region) =>
    profilePickKey(sketchId, { kind: 'region', ...region }),
  ))
  // In-view handles (B1): the distance arrow on the picked regions (all of them for a whole-sketch
  // pick), drawn by the New UI's view only; the card's distance field stays the one value.
  const handleProfiles = chainSelected ? [] : explicitRegions === null
    ? profileCandidates.map((candidate) => candidate.profile)
    : profileCandidates.filter((candidate) => explicitlySelectedKeys.has(candidate.key)).map((candidate) => candidate.profile)
  const handles = useMemo(() => extrudeHandleSpecs({
    profiles: handleProfiles,
    distance,
    direction,
    endCondition,
    expressionBound: expression.trim() !== '',
    label: workbenchText('ExtrudeDialog.distance'),
    ...(thin ? { thin: { thickness: wallThickness, side: effectiveWallSide, label: thinText('wall') } } : {}),
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the profiles are read from the keys below
  }), [sketchNode?.payload, profileSelector, chainSelected, distance, direction, endCondition, expression, thin, wallThickness, effectiveWallSide])

  useEffect(() => {
    if (treeSketchPick === undefined || treeSketchPick.nonce <= handledTreeSketchPickNonceRef.current) return
    handledTreeSketchPickNonceRef.current = treeSketchPick.nonce
    if (isPickingProfile || !treeSketchPickAvailable) {
      console.info(workbenchText('ExtrudeDialog.treePickIgnored', { value1: String(isPickingProfile ? workbenchText('ExtrudeDialog.profilePickSessionIsActive') : workbenchText('ExtrudeDialog.sketchIsNotAvailable')) }))
      onTreePickConsumed?.(treeSketchPick.nonce)
      return
    }
    setSketchId(treeSketchPick.sketchId)
    setProfileSelector({ kind: 'whole-sketch' })
    setTreeSelectionActive(true)
    onTreePickConsumed?.(treeSketchPick.nonce)
  }, [treeSketchPick, treeSketchPickAvailable, isPickingProfile, onTreePickConsumed])

  // P1-86: while Extrude is open (and no armed pick session runs) a click inside a sketch region in
  // the view picks that region: the card's Sketch and Profile follow it (runtime/profileTarget.ts).
  const sketchIdsKey = sketches.map((option) => option.id).join('\n')
  // P2-26: a click on a region Extrude already holds gives it back (workbench/profileToggle.ts). The
  // held profile is read through a ref, set at once by a click, so the hover right after it is true.
  const heldRef = useRef<HeldProfile>({ sketchId, profileSelector })
  useLayoutEffect(() => { heldRef.current = { sketchId, profileSelector } }, [sketchId, profileSelector])
  useEffect(() => {
    if (isPickingProfile || sketchIdsKey === '') return
    const candidatesOf = (id: string) => {
      const node = dag.getNode(id)
      return profilePickCandidatesForSketch(id, node?.payload.profile as ProfileRegion | undefined, node?.payload.regions as ProfileRegion[] | undefined)
    }
    return setProfileTargetConsumer({
      allowedIds: sketchIdsKey.split('\n'),
      holds: (hit) => profileHeld(heldRef.current, hit, candidatesOf(hit.sketchId)),
      accept: (hit) => {
        const next = toggleProfile(heldRef.current, hit, candidatesOf(hit.sketchId))
        heldRef.current = { sketchId: hit.sketchId, profileSelector: next }
        setSketchId(hit.sketchId)
        setProfileSelector(next)
        setTreeSelectionActive(false)
      },
    })
  }, [isPickingProfile, sketchIdsKey, dag])

  useEffect(() => {
    // WO-035: edit mode restores + visibly highlights the SAVED profile even
    // when it is a whole-sketch/legacy selector (the region case already
    // highlighted); create keeps its prior region-only behavior.
    // P2-26: every region the extrude takes is lit, the auto-picked whole sketch too, so a click on
    // a lit region reads as giving it back; while the view pick runs its own lit set is the one shown.
    onProfileSelectionChange?.(
      isPickingProfile || noProfile ? null
        : profileSelector?.kind === 'region' || profileSelector?.kind === 'regions' || profileSelector?.kind === 'sketch-chain'
          ? { sketchId, profileSelector }
          : profileAvailable
            ? { sketchId, profileSelector: { kind: 'whole-sketch' } }
            : null,
    )
    return () => onProfileSelectionChange?.(null)
  }, [sketchId, profileSelector, onProfileSelectionChange, profileAvailable, isPickingProfile, noProfile])

  const needsTarget = boolMode !== 'newBody'
  const needsEndTarget = endCondition === 'toFace' || endCondition === 'toPart' || endCondition === 'toVertex'
  const supportsTerminalOffset = endCondition === 'upToNext' || needsEndTarget
  const targetAvailable = !needsTarget || bodies.some((option) => option.id === targetFeatureId)
  const noTargetAvailable = needsTarget && targetOptions.length === 0
  const missingTarget = needsTarget && (targetFeatureId === '' || !targetAvailable)
  const previewControlled = onPreviewIntent !== undefined
  const thinWallValid = !thin || (Number.isFinite(wallThickness) && wallThickness > 0)
  // A pending preview does NOT disable Apply: the page's onApplyGuard awaits
  // the in-flight evaluation and commits only its accepted candidate. Only an
  // explicit refusal (bad geometry, drifted model) blocks the button.
  const applyDisabled = !profileAvailable || noProfile || noTargetAvailable || missingTarget || (needsEndTarget && endTarget === undefined) ||
    !thinWallValid || chainNeedsThin ||
    (previewControlled && previewState?.status === 'refused')

  // WO-035: the live preview request. Null (which cancels any session) when
  // the current values cannot evaluate: no resolvable profile, a missing
  // add/remove/intersect target, a non-positive distance, or an expression
  // that fails validation. The numeric field clamps at its own min, so
  // distance <= 0 is only reachable through a stale initial payload.
  const boundExpression = expression.trim()
  // the distance formula counts only while the extent is a distance
  const usesField = (field: string): boolean => field !== 'distance' || endCondition === 'blind' || endCondition === 'symmetric'
  const expressionsKey = JSON.stringify(driven.patch(usesField))
  const expressionsPatch = useMemo(() => JSON.parse(expressionsKey) as { expressions?: DrivenExpressions }, [expressionsKey])
  const previewIntent = useMemo<ExtrudePreviewIntent | null>(() => {
    if (!profileAvailable || noProfile || noTargetAvailable || missingTarget) return null
    if ((endCondition === 'blind' || endCondition === 'symmetric') && (!Number.isFinite(distance) || distance <= 0)) return null
    if ((endCondition === 'blind' || endCondition === 'symmetric') && boundExpression !== '' && !validateFeatureExpression(boundExpression).ok) return null
    if (supportsTerminalOffset && !Number.isFinite(terminalOffset)) return null
    if (needsEndTarget && endTarget === undefined) return null
    if (!thinWallValid) return null
    if (chainNeedsThin) return null
    return {
      mode,
      ...(editing && featureId !== undefined ? { featureId } : {}),
      sketchId,
      ...(liveSelector !== undefined ? { profileSelector: liveSelector } : {}),
      distance,
      direction,
      endCondition,
      ...(supportsTerminalOffset ? { terminalOffset } : {}),
      ...(needsEndTarget && endTarget !== undefined ? { endTarget } : {}),
      boolMode,
      ...(needsTarget ? { targetFeatureId } : {}),
      ...expressionsPatch,
      ...(thin ? { wallMode: 'thin' as const, wallThickness, wallSide: effectiveWallSide } : {}),
      ...(surface ? { output: 'surface' as const } : {}),
    }
  // eslint-disable-next-line react-hooks/preserve-manual-memoization -- advisory: no React Compiler runs in this build; the manual memo is intentional
  }, [profileAvailable, noProfile, noTargetAvailable, missingTarget, distance, boundExpression, expressionsPatch, mode, editing, featureId, sketchId, liveSelector, direction, endCondition, supportsTerminalOffset, terminalOffset, needsEndTarget, endTarget, boolMode, needsTarget, targetFeatureId, thin, thinWallValid, chainNeedsThin, wallThickness, effectiveWallSide, surface])

  useEffect(() => {
    onPreviewIntent?.(previewIntent)
  }, [onPreviewIntent, previewIntent])

  useEffect(() => {
    if (meshOption === undefined || !needsTarget) return
    if (targetFeatureId === '' && bodies.length === 0) {
      setTargetFeatureId(meshOption.id)
      return
    }
    if (targetFeatureId !== meshOption.id || meshTakeRef.current !== 'idle') return
    meshTakeRef.current = 'taking'
    void meshOption.take().then((taken) => {
      meshTakeRef.current = taken.ok ? 'idle' : 'failed'
      if (taken.ok) setTargetFeatureId(taken.id)
      else setApplyError(taken.error)
    })
  }, [meshOption, needsTarget, targetFeatureId, bodies.length])

  // MW-PICKS-1: arms the shared workbench viewport target-body pick (ports
  // BooleanDialog's requestViewportSequence pattern -- single role here, no
  // sequence). The dropdown fallback below is untouched by this call; it
  // stays live at all times as the second path.
  const beginTargetPick = (): void => {
    if (onRequestTargetPick === undefined) return
    onCancelEndTargetPick?.()
    onRequestTargetPick(
      editing && featureId !== undefined ? [featureId] : [],
      (pickedId) => setTargetFeatureId(pickedId),
    )
  }

  const beginEndTargetPick = (): void => {
    if (onRequestEndTargetPick === undefined || !needsEndTarget) return
    const kind: ExtrudeEndTargetPickKind = endCondition === 'toFace' ? 'face' : endCondition === 'toPart' ? 'part' : 'vertex'
    onRequestEndTargetPick(kind, (selection) => {
      setEndTarget(selection.identity)
      setPickedEndTargetLabel(selection.label)
    })
  }

  useEffect(() => () => onCancelEndTargetPick?.(), [onCancelEndTargetPick])

  const beginProfilePick = (): void => {
    if (onStartProfilePick === undefined) return
    setIsPickingProfile(true)
    setProfilePickDraft([])
    setDraftReported(false)
    const stop = onStartProfilePick({
      allowedIds: sketches.map((option) => option.id),
      prompt: workbenchText('ExtrudeDialog.clickRegionsToToggleThemThenPressEnterOr'),
      maxPicks: 'many',
      // P2-26: once the view says what it has lit, the preview follows that set
      onSelectionChange: (results) => { setProfilePickDraft(results); setDraftReported(true) },
      onDone: (results) => {
        const result = results[0]
        if (result !== undefined) {
          setSketchId(result.sketchId)
          setProfileSelector(selectorFromProfilePicks(results))
          setTreeSelectionActive(false)
        }
        stopProfilePickRef.current = undefined
        setProfilePickDraft([])
        setIsPickingProfile(false)
      },
      onCancel: () => {
        stopProfilePickRef.current = undefined
        setProfilePickDraft([])
        setIsPickingProfile(false)
      },
    })
    stopProfilePickRef.current = typeof stop === 'function' ? stop : undefined
  }

  const finishProfilePick = (): void => {
    stopProfilePickRef.current?.done?.(profilePickDraft)
  }

  const cancelProfilePick = (): void => {
    const stop = stopProfilePickRef.current
    stopProfilePickRef.current = undefined
    setProfilePickDraft([])
    if (stop !== undefined) stop()
    else setIsPickingProfile(false)
  }

  const setFallbackRegionChecked = (candidateKey: string, checked: boolean): void => {
    const available = profileCandidates.flatMap((candidate) =>
      candidate.profileSelector.kind === 'region'
        ? [{
            key: candidate.key,
            region: {
              signature: candidate.profileSelector.signature,
              ...(candidate.profileSelector.ordinal === undefined ? {} : { ordinal: candidate.profileSelector.ordinal }),
            } satisfies RegionSignature,
          }]
        : [],
    )
    // WO-3237: ticking a region while an open chain is chosen starts a region
    // choice from that region alone; it never adds the chain to anything.
    const current = explicitRegions === null
      ? (chainSelected ? [] : available.map(({ region }) => region))
      : [...explicitRegions]
    const next = checked
      ? current.some((region) => profilePickKey(sketchId, { kind: 'region', ...region }) === candidateKey)
        ? current
        : [...current, available.find(({ key }) => key === candidateKey)!.region]
      : current.filter((region) => profilePickKey(sketchId, { kind: 'region', ...region }) !== candidateKey)
    if (next.length === 0) return
    setProfileSelector(next.length === 1 ? { kind: 'region', ...next[0] } : { kind: 'regions', regions: next })
  }

  const handleApply = async (): Promise<void> => {
    const distanceDriven = endCondition === 'blind' || endCondition === 'symmetric'
    const bound = distanceDriven ? expression.trim() : ''
    if (bound !== '') {
      const validation = validateFeatureExpression(bound)
      if (!validation.ok) {
        setExpressionError(`${validation.diag?.code}: ${JSON.stringify(validation.diag?.params)}`)
        return
      }
    }
    setExpressionError(undefined)
    setApplyError(undefined)
    // WO-035: commit-time guard BEFORE any history command. The page verifies
    // the current dialog intent IS the accepted ready intent and the session
    // baseline fingerprint still matches; a refusal never reaches execute.
    let acceptance: ExtrudeApplyAcceptance | undefined
    if (onApplyGuard !== undefined) {
      if (previewIntent === null) {
        setApplyError(workbenchText('ExtrudeDialog.extrudeApplyRefusedTheAcceptedPreviewIsNoLonger'))
        return
      }
      const refusal = await onApplyGuard(previewIntent)
      if (typeof refusal === 'string') {
        setApplyError(refusal)
        return
      }
      acceptance = refusal
    }
    const paramConsumes = driven.consumes(usesField)
    const wallIntent: ExtrudeWallIntent = thin ? { wallMode: 'thin', wallThickness, wallSide: effectiveWallSide } : {}
    const outputIntent: ExtrudeOutputIntent = surface ? { output: 'surface' } : {}

    if (editing && featureId !== undefined) {
      const node = dag.getNode(featureId)
      const {
        expressions: _priorExpressions,
        targetFeatureId: _priorTargetFeatureId,
        profileSelector: _priorProfileSelector,
        endCondition: _priorEndCondition,
        terminalOffset: _priorTerminalOffset,
        endTarget: _priorEndTarget,
        resolvedEndTargets: _priorResolvedEndTargets,
        wallMode: priorWallMode,
        wallThickness: _priorWallThickness,
        wallSide: _priorWallSide,
        output: priorOutput,
        ...restPayload
      } = node?.payload ?? {}
      const payload = {
        ...restPayload,
        name: extrudeNameWithRegionSummary(
          typeof restPayload.name === 'string' ? restPayload.name : workbenchText('ExtrudeDialog.extrude', { featureId: String(featureId) }),
          featureRegionSummary,
        ),
        sketchId,
        ...(profileSelector !== undefined ? { profileSelector } : {}),
        distance,
        direction,
        endCondition,
        ...(supportsTerminalOffset ? { terminalOffset } : {}),
        ...(needsEndTarget && endTarget !== undefined ? { endTarget } : {}),
        ...(acceptance?.resolvedEndTargets !== undefined ? { resolvedEndTargets: acceptance.resolvedEndTargets } : {}),
        boolMode,
        ...(needsTarget ? { targetFeatureId } : {}),
        ...expressionsPatch,
        ...extrudeWallPayloadFields(wallIntent, priorWallMode),
        ...extrudeOutputPayloadFields(outputIntent, priorOutput),
      }
      const targetConsumes = needsTarget ? [targetFeatureId] : []
      const endTargetConsumes = endTarget !== undefined && 'planeFeatureId' in endTarget ? [endTarget.planeFeatureId] : []
      try {
        history.execute(
          new EditFeaturePayloadCommand(
            featureId,
            payload,
            [...new Set([sketchId, ...targetConsumes, ...endTargetConsumes, ...paramConsumes])],
          ),
        )
      } catch (err) {
        setApplyError(err instanceof Error ? err.message : String(err))
        return
      }
      remember({ distance, direction, endCondition, terminalOffset, chosenBoolMode, output, thinChosen, wallThickness, wallSide, driven: driven.patch() })
      onApplied(featureId)
    } else {
      const id = nextId(dag, 'F')
      const targetConsumes = boolMode !== 'newBody' && targetFeatureId !== '' ? [targetFeatureId] : []
      const endTargetConsumes = endTarget !== undefined && 'planeFeatureId' in endTarget ? [endTarget.planeFeatureId] : []
      const payload = {
        opType: 'extrude',
        sketchId,
        ...(profileSelector !== undefined ? { profileSelector } : {}),
        distance,
        direction,
        endCondition,
        ...(supportsTerminalOffset ? { terminalOffset } : {}),
        ...(needsEndTarget && endTarget !== undefined ? { endTarget } : {}),
        ...(acceptance?.resolvedEndTargets !== undefined ? { resolvedEndTargets: acceptance.resolvedEndTargets } : {}),
        boolMode,
        ...(boolMode !== 'newBody' ? { targetFeatureId } : {}),
        ...expressionsPatch,
        ...extrudeWallPayloadFields(wallIntent),
        ...extrudeOutputPayloadFields(outputIntent),
        name: extrudeNameWithRegionSummary(workbenchText('ExtrudeDialog.extrude2', { id: String(id) }), featureRegionSummary),
      }
      try {
        history.execute(createFeatureCommand(dag, { id, kind: 'feature', consumes: [...new Set([sketchId, ...targetConsumes, ...endTargetConsumes, ...paramConsumes])], payload }))
      } catch (err) {
        setApplyError(err instanceof Error ? err.message : String(err))
        return
      }
      remember({ distance, direction, endCondition, terminalOffset, chosenBoolMode, output, thinChosen, wallThickness, wallSide, driven: driven.patch() })
      onApplied(id)
    }
    onClose()
  }

  function changeEndCondition(next: ExtrudeEndCondition): void {
    onCancelEndTargetPick?.()
    setEndCondition(next)
    setEndTarget(undefined)
    setPickedEndTargetLabel(undefined)
    if (next === 'symmetric') setDirection('midplane')
    else if (direction === 'midplane' && next !== 'throughAll') setDirection('up')
  }

  // WO-3300: the same values and edits for the New UI's feature card (this dialog stays their owner)
  const blankable = (value: string | number | boolean | null): string => (typeof value === 'string' ? value : '')
  const directionChoices = EXTRUDE_DIRECTIONS.filter((d) => endCondition === 'symmetric' ? d === 'midplane' : endCondition === 'throughAll' || d !== 'midplane')
  const applyBlocked: MessageKey | undefined = !profileAvailable ? 'sketch-and-model-workbench:ExtrudeDialog.selectAnAvailableUpstreamSketchProfile'
    : isPickingProfile ? 'sketch-and-model-workbench:ExtrudeDialog.clickRegionsToToggleThemPressEnterOrDone'
      : noProfile ? 'sketch-and-model-workbench:ExtrudeDialog.pickProfileInViewport'
      : noTargetAvailable || missingTarget ? 'sketch-and-model-workbench:ExtrudeDialog.selectAnAvailableUpstreamTargetBody'
        : needsEndTarget && endTarget === undefined
          ? (endCondition === 'toFace' ? 'sketch-and-model-workbench:ExtrudeDialog.pickFaceOrPlane' : endCondition === 'toPart' ? 'sketch-and-model-workbench:ExtrudeDialog.pickPartOrBody' : 'sketch-and-model-workbench:ExtrudeDialog.pickVertexOrPoint')
          : chainNeedsThin ? 'thin-open-extrude.wo3237:needsThin' : undefined
  // The prompt bar: what the view waits for now, in the dialog's own words.
  const endPickWord = workbenchText(endCondition === 'toFace' ? 'ExtrudeDialog.pickFaceOrPlane' : endCondition === 'toPart' ? 'ExtrudeDialog.pickPartOrBody' : 'ExtrudeDialog.pickVertexOrPoint')
  // P2-26: while the view pick runs, its own bar (prompt, count, Cancel, Done) is the one bar; a
  // second prompt here stacked on top of it.
  const prompt = isPickingProfile ? undefined
    : !profileAvailable ? workbenchText('ExtrudeDialog.selectAnAvailableUpstreamSketchProfile')
      : noProfile ? workbenchText('ExtrudeDialog.pickProfileInViewport')
      : needsEndTarget && endTarget === undefined ? endPickWord : undefined
  // A5: the Sketch row below names the sketch, so Profile says which regions
  // (a chain keeps the sketch name; it has no region count).
  const cardProfileValue = profileCandidates.length === 0 || chainSelected
    ? sketches.find((option) => option.id === sketchId)?.label ?? (sketchId || null)
    : !isPickingProfile && explicitRegions === null ? workbenchText('ExtrudeDialog.wholeSketch') : profileRegionSummary
  usePublishRunningCard({
    kind: 'extrude',
    applyBlocked,
    prompt,
    handles: isPickingProfile ? [] : handles,
    needsDialog: applyError !== undefined || !thinWallValid || (previewControlled && previewState?.status === 'refused'),
    sections: [
      {
        id: 'input', caption: runtimeText('card.input'), fields: [
          { kind: 'reference', id: 'profile', label: workbenchText('ExtrudeDialog.profile'), value: cardProfileValue, placeholder: workbenchText('ExtrudeDialog.pickProfileInViewport'), active: isPickingProfile },
          { kind: 'select', id: 'sketch', label: workbenchText('ExtrudeDialog.sketch').replace(/[:\s]+$/, ''), value: sketchId, options: sketches.map((option) => ({ value: option.id, label: option.label })) },
        ],
      },
      {
        id: 'extent', caption: runtimeText('card.extent'), summary: `${EXTRUDE_END_CONDITION_LABELS[endCondition]}, ${EXTRUDE_DIRECTION_LABELS[direction]}`, fields: [
          { kind: 'choice', id: 'endCondition', label: workbenchText('ExtrudeDialog.end'), value: endCondition, options: EXTRUDE_END_CONDITIONS.map((condition) => ({ value: condition, label: EXTRUDE_END_CONDITION_LABELS[condition] })) },
          { kind: 'select', id: 'direction', label: workbenchText('ExtrudeDialog.direction'), value: direction, options: directionChoices.map((d) => ({ value: d, label: EXTRUDE_DIRECTION_LABELS[d] })) },
          ...(endCondition === 'blind' || endCondition === 'symmetric'
            ? [{ kind: 'number' as const, id: 'distance', label: workbenchText('ExtrudeDialog.distance'), value: distance, quantity: 'length' as const, drivable: true, expression: driven.of('distance') }]
            : []),
          ...(needsEndTarget
            ? [{ kind: 'reference' as const, id: 'endTarget', label: endPickWord, placeholder: workbenchText('ExtrudeDialog.none'),
              value: endTarget === undefined ? null : pickedEndTargetLabel ?? endTargetLabel?.(endTarget) ?? ('planeFeatureId' in endTarget ? endTarget.planeFeatureId : endTarget.bodyFeatureId) }]
            : []),
          ...(supportsTerminalOffset
            ? [{ kind: 'number' as const, id: 'terminalOffset', label: workbenchText('ExtrudeDialog.offset'), value: terminalOffset, quantity: 'length' as const, drivable: true, expression: driven.of('terminalOffset') }]
            : []),
        ],
      },
      {
        id: 'result', caption: workbenchText('ExtrudeDialog.result'), fields: [
          { kind: 'choice', id: 'boolMode', label: workbenchText('ExtrudeDialog.result'), value: boolMode, options: EXTRUDE_BOOL_MODES.map((m) => ({ value: m, label: EXTRUDE_BOOL_MODE_LABELS[m] })) },
          ...(needsTarget
            ? [{ kind: 'select' as const, id: 'target', label: workbenchText('ExtrudeDialog.target'), value: targetFeatureId, options: targetOptions.map((option) => ({ value: option.id, label: option.label })) }]
            : []),
        ],
      },
      {
        id: 'options', caption: runtimeText('card.options'), fields: [
          { kind: 'toggle', id: 'thin', label: thinText('thin'), on: thin },
          ...(thin ? [{ kind: 'number' as const, id: 'wallThickness', label: thinText('wall'), value: wallThickness, quantity: 'length' as const, drivable: true, expression: driven.of('wallThickness') }] : []),
        ],
      },
    ],
    setField: (id, value) => {
      if (id === 'sketch') { setSketchId(blankable(value)); setProfileSelector({ kind: 'whole-sketch' }); setTreeSelectionActive(false) }
      else if (id === 'endCondition' && isExtrudeEndCondition(value)) changeEndCondition(value)
      else if (id === 'direction' && isExtrudeDirection(value)) setDirection(value)
      else if (id === 'distance' && typeof value === 'number') { driven.setRaw('distance', ''); setDistance(value) }
      else if (id === 'boolMode' && isExtrudeBoolMode(value)) setBoolMode(value)
      else if (id === 'target') setTargetFeatureId(blankable(value))
      else if (id === 'thin') setThin(value === true)
      else if (id === 'wallThickness' && typeof value === 'number') { driven.setRaw('wallThickness', ''); setWallThickness(value) }
      else if (id === 'terminalOffset' && typeof value === 'number') { driven.setRaw('terminalOffset', ''); setTerminalOffset(value) }
    },
    setFieldFormula: (id, text) => {
      if (id === 'distance') return driven.bind(id, text, setDistance)
      if (id === 'wallThickness') return driven.bind(id, text, setWallThickness)
      if (id === 'terminalOffset') return driven.bind(id, text, setTerminalOffset)
      return null
    },
    activateField: (id) => {
      if (id === 'profile') { if (isPickingProfile) finishProfilePick(); else beginProfilePick() }
      else if (id === 'endTarget') beginEndTargetPick()
    },
    apply: () => { if (applyBlocked === undefined && !applyDisabled) void handleApply() },
    cancel: isPickingProfile ? cancelProfilePick : onClose,
  })

  return (
    <DialogShell
      title={editing ? workbenchText('ExtrudeDialog.editExtrude') : workbenchText('ExtrudeDialog.extrude3')}
      onApply={() => { void handleApply() }}
      onCancel={isPickingProfile ? cancelProfilePick : onClose}
      cancelLabel={isPickingProfile ? workbenchText('ExtrudeDialog.stopPicking') : workbenchText('ExtrudeDialog.cancel')}
      applyDisabled={applyDisabled || isPickingProfile}
      floatingPalette
    >
      <div className="mdlg-col">
        <button
          type="button"
          className="op-pick-btn"
          data-testid="extrude-pick-profile"
          disabled={onStartProfilePick === undefined}
          aria-pressed={isPickingProfile}
          onClick={isPickingProfile ? finishProfilePick : beginProfilePick}
        >
          {isPickingProfile ? workbenchText('ExtrudeDialog.donePicking') : workbenchText('ExtrudeDialog.pickProfileInViewport')}
          <span className="op-pick-count">
            {(sketches.find((option) => option.id === sketchId)?.label ?? sketchId) || workbenchText('ExtrudeDialog.none')}
            {profileCandidates.length > 0 ? ` - ${profileRegionSummary}` : ''}
          </span>
        </button>
        {treeSelectionActive && (
          <div data-testid="extrude-tree-sketch-status" className="mdlg-accent">
            {workbenchText('ExtrudeDialog.sketch')}{sketches.find((option) => option.id === sketchId)?.label ?? sketchId}{workbenchText('ExtrudeDialog.fromTheDesignTreeWholeSketch')}</div>
        )}
        {isPickingProfile && (
          <div data-testid="extrude-profile-pick-guidance" className="mdlg-accent">
            {workbenchText('ExtrudeDialog.clickRegionsToToggleThemPressEnterOrDone')}</div>
        )}
        {(profileSelector?.kind === 'region' || profileSelector?.kind === 'regions' || chainSelected) && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span data-testid="extrude-selected-profile-region" className="mdlg-accent">
              {workbenchText('ExtrudeDialog.chosen')}{chainSelector !== undefined
                ? thinOpenText('chainOption', { sketch: sketches.find((option) => option.id === sketchId)?.label ?? sketchId, curves: chainSelector.steps.map((step) => step.entityId).join(' \u2192 ') })
                : profileRegionSummary}
            </span>
            <Button native
              type="button"
              emphasis="secondary"
              data-testid="extrude-use-whole-sketch"
              onClick={() => {
                setProfileSelector({ kind: 'whole-sketch' })
                setTreeSelectionActive(false)
              }}
            >
              {workbenchText('ExtrudeDialog.useWholeSketch')}</Button>
          </div>
        )}
        <details>
          <summary className="mdlg-summary">{workbenchText('ExtrudeDialog.chooseProfileByNameFallback')}</summary>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
            <span className="mdlg-caption">{workbenchText('ExtrudeDialog.profile')}</span>
            <RowSelect
              testId="extrude-profile-select"
              value={sketchId}
              onChange={(value) => {
                setSketchId(value)
                setProfileSelector({ kind: 'whole-sketch' })
                setTreeSelectionActive(false)
              }}
            >
              {!profileAvailable && sketchId !== '' && <option value={sketchId}>{workbenchText('ExtrudeDialog.unavailable')}{sketchId}{workbenchText('ExtrudeDialog.value')}</option>}
              {sketches.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </RowSelect>
          </label>
          {profileCandidates.length > 0 && (
            <div data-testid="extrude-profile-region-fallback" style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 8, paddingLeft: 78 }}>
              {profileCandidates.map((candidate, index) => {
                const checked = (explicitRegions === null && !chainSelected) || explicitlySelectedKeys.has(candidate.key)
                const onlyExplicitChoice = explicitRegions?.length === 1 && checked
                return (
                  <Toggle
                    key={candidate.key}
                    inputTestId={`extrude-profile-region-${index + 1}`}
                    ariaLabel={`${workbenchText('ExtrudeDialog.region')}${index + 1}`}
                    label={`${workbenchText('ExtrudeDialog.region')}${index + 1}`}
                    on={checked}
                    availability={candidate.profileSelector.kind !== 'region' ? EXTRUDE_WHOLE_SKETCH_ONLY
                      : onlyExplicitChoice ? EXTRUDE_KEEP_ONE_REGION : undefined}
                    onChange={(on) => setFallbackRegionChecked(candidate.key, on)}
                  />
                )
              })}
            </div>
          )}
        </details>
        {!profileAvailable && (
          <div data-testid="extrude-profile-error" className="mdlg-danger">
            {workbenchText('ExtrudeDialog.selectAnAvailableUpstreamSketchProfile')}</div>
        )}
        <label className="mdlg-row">
          <span className="mdlg-caption">{workbenchText('ExtrudeDialog.end')}</span>
          <RowSelect
            testId="extrude-end-condition-select"
            value={endCondition}
            onChange={(value) => changeEndCondition(value as ExtrudeEndCondition)}
          >
            {EXTRUDE_END_CONDITIONS.map((condition) => (
              <option key={condition} value={condition} data-testid={`extrude-end-condition-option-${condition}`}>
                {EXTRUDE_END_CONDITION_LABELS[condition]}
              </option>
            ))}
          </RowSelect>
        </label>
        <label className="mdlg-row">
          <span className="mdlg-caption">{workbenchText('ExtrudeDialog.direction')}</span>
          <RowSelect
            testId="extrude-direction-select"
            value={direction}
            onChange={(value) => setDirection(value as ExtrudeDirection)}
            disabled={endCondition === 'symmetric'}
          >
            {EXTRUDE_DIRECTIONS.filter((d) => endCondition === 'symmetric' ? d === 'midplane' : endCondition === 'throughAll' || d !== 'midplane').map((d) => (
              <option key={d} value={d} data-testid={`extrude-direction-option-${d}`}>
                {EXTRUDE_DIRECTION_LABELS[d]}
              </option>
            ))}
          </RowSelect>
        </label>
        {(endCondition === 'blind' || endCondition === 'symmetric') && (
          <>
            <label className="mdlg-row">
              <span className="mdlg-caption">{workbenchText('ExtrudeDialog.distance')}</span>
              <span data-testid="extrude-distance" className="mdlg-grow">
                <NumericInput value={distance} onChange={setDistance} min={0.1} disabled={expression.trim() !== ''} style={{ width: '100%' }} />
              </span>
              <span className="mdlg-note">{workbenchText('ExtrudeDialog.mm')}</span>
            </label>
            <label className="mdlg-row">
              <span className="mdlg-caption">{workbenchText('ExtrudeDialog.fx')}</span>
              <input
                data-testid="extrude-distance-expression"
                type="text"
                placeholder={workbenchText('ExtrudeDialog.optionalDrivingExpressionEG2Base5')}
                value={expression}
                onChange={(e) => setExpression(e.target.value)}
                style={{ flex: 1 }}
              />
            </label>
          </>
        )}
        <label className="mdlg-row">
          <span className="mdlg-caption">{surfaceText('output')}</span>
          <RowSelect
            testId="extrude-output-select"
            value={output}
            onChange={(value) => setOutput(value as ExtrudeOutput)}
          >
            {EXTRUDE_OUTPUTS.map((o) => (
              <option key={o} value={o} data-testid={`extrude-output-option-${o}`}>
                {EXTRUDE_OUTPUT_LABELS[o]}
              </option>
            ))}
          </RowSelect>
        </label>
        {surface && (
          <>
            <label className="mdlg-row">
              <span className="mdlg-caption">{surfaceText('surfaceSource')}</span>
              <RowSelect
                testId="extrude-surface-chain-select"
                value={chainKey}
                onChange={(value) => {
                  const picked = chainCandidates.find((candidate) => candidate.key === value)
                  setProfileSelector(picked === undefined ? { kind: 'whole-sketch' } : picked.selector)
                  setTreeSelectionActive(false)
                }}
                shrink
              >
                <option value="">{surfaceText('surfaceSourceRegions')}</option>
                {chainKey !== '' && !chainCandidates.some((candidate) => candidate.key === chainKey) && (
                  <option value={chainKey}>{chainSelector!.sketchId}: {chainSelector!.steps.map((step) => step.entityId).join(' \u2192 ')}</option>
                )}
                {chainCandidates.map((candidate) => (
                  <option key={candidate.key} value={candidate.key}>
                    {thinOpenText('chainOption', {
                      sketch: sketches.find((option) => option.id === sketchId)?.label ?? sketchId,
                      curves: candidate.selector.steps.map((step) => step.entityId).join(' \u2192 '),
                    })}
                  </option>
                ))}
              </RowSelect>
            </label>
            <div data-testid="extrude-surface-summary" className="mdlg-accent">
              {surfaceText('surfaceSummary')}
            </div>
          </>
        )}
        {!surface && (
          <div className="mdlg-row">
            <span className="mdlg-caption">{thinText('wall')}</span>
            <Toggle inputTestId="extrude-thin-toggle" ariaLabel={thinText('thin')} label={thinText('thin')} on={thin} onChange={setThin} />
          </div>
        )}
        {chainNeedsThin && (
          <div data-testid="extrude-thin-open-needs-thin" className="mdlg-danger">
            {thinOpenText('needsThin')} {surfaceText('orSurface')}
          </div>
        )}
        {thin && (
          <>
            <label className="mdlg-row">
              <span className="mdlg-caption">{thinOpenText('source')}</span>
              <RowSelect
                testId="extrude-thin-open-chain-select"
                value={chainKey}
                onChange={(value) => {
                  const picked = chainCandidates.find((candidate) => candidate.key === value)
                  setProfileSelector(picked === undefined ? { kind: 'whole-sketch' } : picked.selector)
                  setTreeSelectionActive(false)
                }}
                shrink
              >
                <option value="">{thinOpenText('sourceRegions')}</option>
                {chainKey !== '' && !chainCandidates.some((candidate) => candidate.key === chainKey) && (
                  <option value={chainKey}>{chainSelector!.sketchId}: {chainSelector!.steps.map((step) => step.entityId).join(' \u2192 ')}</option>
                )}
                {chainCandidates.map((candidate) => (
                  <option key={candidate.key} value={candidate.key}>
                    {thinOpenText('chainOption', {
                      sketch: sketches.find((option) => option.id === sketchId)?.label ?? sketchId,
                      curves: candidate.selector.steps.map((step) => step.entityId).join(' \u2192 '),
                    })}
                  </option>
                ))}
              </RowSelect>
              <Button native
                type="button"
                emphasis="ghost"
                data-testid="extrude-thin-open-reverse"
                disabled={chainSelector === undefined}
                onClick={() => { if (chainSelector !== undefined) setProfileSelector(reverseSweepPathSelector(chainSelector)) }}
              >
                {thinOpenText('reverse')}
              </Button>
            </label>
            {chainSelector !== undefined && (
              <div data-testid="extrude-thin-open-direction" className="mdlg-note">
                {thinOpenText('travels', { curve: chainSelector.steps[0].entityId, last: chainSelector.steps[chainSelector.steps.length - 1].entityId })}
              </div>
            )}
            <label className="mdlg-row">
              <span className="mdlg-caption">{thinText('thickness')}</span>
              <span data-testid="extrude-thin-thickness" className="mdlg-grow">
                {/* No min: any finite positive wall is built exactly as typed. A
                    floor would clamp 0.005 to itself; zero or negative is refused
                    below with its reason instead. */}
                <NumericInput value={wallThickness} onChange={setWallThickness} style={{ width: '100%' }} />
              </span>
              <span className="mdlg-note">{workbenchText('ExtrudeDialog.mm')}</span>
            </label>
            <label className="mdlg-row">
              <span className="mdlg-caption">{thinText('side')}</span>
              <RowSelect
                testId="extrude-thin-side"
                value={effectiveWallSide}
                onChange={(value) => setWallSide(value as ThinExtrudeSide | ThinOpenSide)}
              >
                {chainSelected
                  ? THIN_OPEN_WALL_SIDES.map((side) => (
                      <option key={side} value={side} data-testid={`extrude-thin-side-option-${side}`}>
                        {THIN_OPEN_WALL_SIDE_LABELS[side]}
                      </option>
                    ))
                  : THIN_WALL_SIDES.map((side) => (
                      <option key={side} value={side} data-testid={`extrude-thin-side-option-${side}`}>
                        {THIN_WALL_SIDE_LABELS[side]}
                      </option>
                    ))}
              </RowSelect>
            </label>
            {!thinWallValid ? (
              <div data-testid="extrude-thin-thickness-invalid" className="mdlg-danger">
                {thinText('thicknessMustBePositive', { thickness: String(wallThickness) })}
              </div>
            ) : (
              <div data-testid="extrude-thin-summary" data-side={effectiveWallSide} className="mdlg-accent">
                {chainSelected
                  ? effectiveWallSide === 'left'
                    ? thinOpenText('summaryLeft', { thickness: String(wallThickness) })
                    : effectiveWallSide === 'right'
                      ? thinOpenText('summaryRight', { thickness: String(wallThickness) })
                      : thinOpenText('summaryCenter', { thickness: String(wallThickness), half: String(wallThickness / 2) })
                  : effectiveWallSide === 'inside'
                  ? thinText('summaryInside', { thickness: String(wallThickness) })
                  : effectiveWallSide === 'outside'
                    ? thinText('summaryOutside', { thickness: String(wallThickness) })
                    : thinText('summaryCenter', { thickness: String(wallThickness), half: String(wallThickness / 2) })}
              </div>
            )}
            {(endCondition === 'upToNext' || endCondition === 'toPart') && (
              <div data-testid="extrude-thin-end-note" className="mdlg-note">
                {thinEndsText('wallsStopOnTheirOwnSection')}
              </div>
            )}
          </>
        )}
        {supportsTerminalOffset && (
          <label className="mdlg-row">
            <span className="mdlg-caption">{workbenchText('ExtrudeDialog.offset')}</span>
            <span data-testid="extrude-terminal-offset" className="mdlg-grow">
              <NumericInput value={terminalOffset} onChange={setTerminalOffset} style={{ width: '100%' }} />
            </span>
            <span className="mdlg-note">{workbenchText('ExtrudeDialog.mm')}</span>
          </label>
        )}
        {needsEndTarget && (
          <button
            type="button"
            className="op-pick-btn"
            data-testid="extrude-pick-end-target"
            disabled={onRequestEndTargetPick === undefined}
            onClick={beginEndTargetPick}
          >
            {endCondition === 'toFace' ? workbenchText('ExtrudeDialog.pickFaceOrPlane') : endCondition === 'toPart' ? workbenchText('ExtrudeDialog.pickPartOrBody') : workbenchText('ExtrudeDialog.pickVertexOrPoint')}
            <span
              className="op-pick-count"
              data-testid="extrude-end-target-name"
              style={{ minWidth: 0, maxWidth: '65%', whiteSpace: 'normal', overflowWrap: 'anywhere', lineHeight: 1.2, textAlign: 'right' }}
            >
              {endTarget === undefined ? workbenchText('ExtrudeDialog.none') : pickedEndTargetLabel ?? endTargetLabel?.(endTarget) ?? ('planeFeatureId' in endTarget ? endTarget.planeFeatureId : endTarget.bodyFeatureId)}
            </span>
          </button>
        )}
        {needsEndTarget && endTarget === undefined && (
          <div data-testid="extrude-end-target-error" className="mdlg-danger">
            {EXTRUDE_END_CONDITION_LABELS[endCondition]}{workbenchText('ExtrudeDialog.needsAnEligibleTargetFromTheViewportOrModel')}</div>
        )}
        <label className="mdlg-row">
          <span className="mdlg-caption">{workbenchText('ExtrudeDialog.result')}</span>
          <RowSelect
            testId="extrude-boolmode-select"
            value={boolMode}
            onChange={(value) => setBoolMode(value as ExtrudeBoolMode)}
            disabled={surface}
          >
            {EXTRUDE_BOOL_MODES.map((m) => (
              <option key={m} value={m} data-testid={`extrude-boolmode-option-${m}`}>
                {EXTRUDE_BOOL_MODE_LABELS[m]}
              </option>
            ))}
          </RowSelect>
        </label>
        {surface && (
          <div data-testid="extrude-surface-new-body-only" className="mdlg-note">
            {surfaceText('surfaceNewBodyOnly')}
          </div>
        )}
        {needsTarget && (
          <>
            <button
              type="button"
              className="op-pick-btn"
              data-testid="extrude-pick-target"
              disabled={onRequestTargetPick === undefined}
              onClick={beginTargetPick}
            >
              {workbenchText('ExtrudeDialog.pickBodyInViewport')}<span className="op-pick-count">{(targetOptions.find((option) => option.id === targetFeatureId)?.label ?? targetFeatureId) || workbenchText('ExtrudeDialog.none')}</span>
            </button>
            <details>
              <summary className="mdlg-summary">{workbenchText('ExtrudeDialog.chooseTargetByNameFallback')}</summary>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
                <span className="mdlg-caption">{workbenchText('ExtrudeDialog.target')}</span>
                <RowSelect
                  testId="extrude-target-select"
                  value={targetFeatureId}
                  onChange={(value) => setTargetFeatureId(value)}
                >
                  {!targetAvailable && targetFeatureId !== '' && targetFeatureId !== meshOption?.id && <option value={targetFeatureId}>{workbenchText('ExtrudeDialog.unavailable')}{targetFeatureId}{workbenchText('ExtrudeDialog.value')}</option>}
                  {targetOptions.length === 0 && <option value="">{workbenchText('ExtrudeDialog.noBodyAvailable')}</option>}
                  {targetOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </RowSelect>
              </label>
            </details>
          </>
        )}
        {noTargetAvailable && (
          <div data-testid="extrude-target-error" className="mdlg-danger">
            {EXTRUDE_BOOL_MODE_LABELS[boolMode]}{workbenchText('ExtrudeDialog.needsAnExistingBodyToTargetCreateOneFirst')}</div>
        )}
        {needsTarget && !noTargetAvailable && !targetAvailable && (
          <div data-testid="extrude-target-error" className="mdlg-danger">
            {workbenchText('ExtrudeDialog.selectAnAvailableUpstreamTargetBody')}</div>
        )}
        {expressionError !== undefined && (
          <div data-testid="extrude-distance-expression-error" className="mdlg-danger">
            {readableInternalIds(expressionError)}
          </div>
        )}
        {previewControlled && (
          <div
            data-testid="extrude-preview-status"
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
                ? workbenchText('ExtrudeDialog.updatingPreview')
                : previewState?.status === 'ready'
                  ? workbenchText('ExtrudeDialog.livePreviewReady')
                  : ''}
          </div>
        )}
        {applyError !== undefined && (
          <div data-testid="extrude-apply-error" className="mdlg-danger">
            {readableInternalIds(applyError)}
          </div>
        )}
      </div>
    </DialogShell>
  )
}
