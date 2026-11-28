import { useCommittedDialogSettings } from './committedSettings'
import { readableInternalIds } from '../../../lib/operatorLabels'
import type { ChamferShapeFields } from '../../../geom/chamferShape'
// WO UI-13A: chamfer dialog -- same shape and rationale as FilletDialog.tsx
// (see its header), swapped for ChamferRequest's `distance` field. P2-17 adds
// two distances and distance + angle beside the equal distance, with a Flip;
// an equal chamfer's saved payload is unchanged.

import { useText, textFor } from '../../../i18n'
const workbenchText = textFor('sketch-and-model-workbench')
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useDrivenFields } from './drivenFields'
import { withoutDrivenExpressions, type DrivenExpressions } from '../../../doc'
import { Check, X } from '../../ui/sharedIcons'
import { useSelectAllOnClick } from '../../ui/selectAllOnClick'
import { useTypeToSet } from '../../ui/useTypeToSet'
import type { CommandHistory, FeatureDag } from '../../../doc'
import { isTypingTarget } from '../../../lib/sketch/tools/shortcuts'
import { createFeatureCommand } from './createFeatureCommand'
import { EditFeaturePayloadCommand } from './EditFeaturePayloadCommand'
import { nextId } from './nextId'
import type { MessageKey } from '../../../notices/types'
import { edgeHandleSpecs } from '../inview/handleSpec'
import { usePublishRunningCard, useDialogDrawn } from '../runtime/runningCard'
const runtimeText = textFor('model-runtime.wo3300')

export interface ChamferFeaturePayload extends ChamferShapeFields {
  opType: 'chamfer'
  ownerId: string
  edges: string[]
  /** equal: both setbacks; uneven (P2-17): the first face's setback */
  distance: number
  propagateTangent: true
  name: string
  /** B-04: the formulas that drive its sizes (doc/params/driven.ts). */
  expressions?: DrivenExpressions
}

export interface ChamferPreviewIntent {
  featureId: string
  payload: ChamferFeaturePayload
}

export type ChamferPreviewState =
  | { status: 'idle' | 'pending' | 'ready' }
  | { status: 'refused'; message: string }

interface ChamferDialogCommonProps {
  dag: FeatureDag
  history: CommandHistory
  onApplied(featureId: string): void
  onClose(): void
  previewState?: ChamferPreviewState
  onPreviewIntent?: (intent: ChamferPreviewIntent | null) => void
  onApplyPreview?: (intent: ChamferPreviewIntent) => Promise<string | undefined>
  hoverReadout?: string
  /** WO-2766: the distance a create opens on - an imported chamfer's own
   *  measured distance, so the field starts on the truth. Defaults to
   *  DEFAULT_DISTANCE. */
  initialDistance?: number
}

export type ChamferDialogProps = ChamferDialogCommonProps & (
  | { mode: 'create'; ownerId?: string; edgeIds: string[]; previewFeatureId?: string; featureId?: never }
  | { mode: 'edit'; featureId: string; selectedEdgeIds: string[]; ownerId?: never; edgeIds?: never }
)

const DEFAULT_DISTANCE = 2
const DEFAULT_ANGLE = 45

type ChamferKindChoice = 'equal' | 'two-distance' | 'distance-angle'
const CHAMFER_KINDS: readonly ChamferKindChoice[] = ['equal', 'two-distance', 'distance-angle']
const KIND_LABEL_KEY: Record<ChamferKindChoice, 'equalDistance' | 'twoDistances' | 'distanceAndAngle'> = {
  equal: 'equalDistance', 'two-distance': 'twoDistances', 'distance-angle': 'distanceAndAngle',
}

/** P2-17: the uneven fields of a payload being written, none for an equal chamfer. */
export function chamferShapePatch(kind: ChamferKindChoice, distance2: number, angleDeg: number, flip: boolean): ChamferShapeFields {
  if (kind === 'two-distance') return { kind, distance2, ...(flip ? { flip: true } : {}) }
  if (kind === 'distance-angle') return { kind, angleDeg, ...(flip ? { flip: true } : {}) }
  return {}
}

/** A payload without its uneven fields (an edit back to equal drops them). */
function withoutShape<T extends Record<string, unknown>>(payload: T): T {
  const { kind: _k, distance2: _d2, angleDeg: _a, flip: _f, ...rest } = payload as T & ChamferShapeFields
  return rest as T
}

function editReferenceError(dag: FeatureDag, featureId: string): string | undefined {
  const node = dag.getNode(featureId)
  if (node === undefined || node.kind !== 'feature' || node.payload.opType !== 'chamfer') {
    return workbenchText('ChamferDialog.chamferEditRefusedIsNotAChamferFeature', { featureId: String(featureId) })
  }
  const ownerId = node.payload.ownerId
  if (typeof ownerId !== 'string' || ownerId.length === 0 || dag.getNode(ownerId) === undefined) {
    return workbenchText('ChamferDialog.chamferEditRefusedOwnerIsNotAvailable', { value1: String(String(ownerId)) })
  }
  if (!node.consumes.includes(ownerId)) {
    return workbenchText('ChamferDialog.chamferEditRefusedOwnerIsMissingFromTheFeature', { ownerId: String(ownerId) })
  }
  const order = dag.featureOrder()
  if (order.indexOf(ownerId) < 0 || order.indexOf(ownerId) >= order.indexOf(featureId)) {
    return workbenchText('ChamferDialog.chamferEditRefusedOwnerIsNotAnUpstreamFeature', { ownerId: String(ownerId) })
  }
  if (!Array.isArray(node.payload.edges) || node.payload.edges.length === 0 || node.payload.edges.some((id) => typeof id !== 'string' || id.length === 0)) {
    return workbenchText('ChamferDialog.chamferEditRefusedHasNoValidEdgeReferences', { featureId: String(featureId) })
  }
  if (typeof node.payload.distance !== 'number' || !Number.isFinite(node.payload.distance) || node.payload.distance <= 0) {
    return workbenchText('ChamferDialog.chamferEditRefusedHasAnInvalidDistance', { featureId: String(featureId) })
  }
  return undefined
}

export function ChamferDialog(props: ChamferDialogProps) {
  const workbenchText = useText('sketch-and-model-workbench')
  const { dag, history, onApplied, onClose } = props
  const editing = props.mode === 'edit'
  const { initial, remember } = useCommittedDialogSettings(dag, 'chamfer', editing || props.initialDistance !== undefined)
  const existing = editing ? dag.getNode(props.featureId) : undefined
  // B-04: a formula may drive the distance
  const driven = useDrivenFields(initial('driven', existing?.payload), dag)
  const expressionsKey = JSON.stringify(driven.patch())
  const expressionsPatch = useMemo(() => JSON.parse(expressionsKey) as { expressions?: DrivenExpressions }, [expressionsKey])
  const edgeIds = editing ? props.selectedEdgeIds : props.edgeIds
  const initialDistance = editing && typeof existing?.payload.distance === 'number' ? existing.payload.distance : (props.initialDistance ?? DEFAULT_DISTANCE)
  // A measured imported chamfer keeps its own distance before session defaults.
  const [distanceDraft, setDistanceDraft] = useState(() => initial('distanceDraft', String(initialDistance)))
  const saved = (editing ? existing?.payload : undefined) as Partial<ChamferShapeFields> | undefined
  const [kind, setKind] = useState<ChamferKindChoice>(() => initial('kind', (saved?.kind === 'two-distance' || saved?.kind === 'distance-angle' ? saved.kind : 'equal')))
  const [distance2Draft, setDistance2Draft] = useState(() => initial('distance2Draft', String(typeof saved?.distance2 === 'number' ? saved.distance2 : initialDistance)))
  const [angleDraft, setAngleDraft] = useState(() => initial('angleDraft', String(typeof saved?.angleDeg === 'number' ? saved.angleDeg : DEFAULT_ANGLE)))
  const [flip, setFlip] = useState(() => initial('flip', saved?.flip === true))
  const [applyError, setApplyError] = useState<string | undefined>(undefined)
  const [applying, setApplying] = useState(false)
  const applyingRef = useRef(false)
  const distanceInputRef = useRef<HTMLInputElement | null>(null)
  const selectAllDistance = useSelectAllOnClick()
  useTypeToSet(distanceInputRef, { enabled: true })
  const distance = distanceDraft.trim().length === 0 ? Number.NaN : Number(distanceDraft)
  const distance2 = distance2Draft.trim().length === 0 ? Number.NaN : Number(distance2Draft)
  const angleDeg = angleDraft.trim().length === 0 ? Number.NaN : Number(angleDraft)
  const secondBad = kind === 'two-distance' ? !(Number.isFinite(distance2) && distance2 > 0)
    : kind === 'distance-angle' ? !(Number.isFinite(angleDeg) && angleDeg > 0 && angleDeg < 90)
      : false
  const shapeKey = JSON.stringify(secondBad ? {} : chamferShapePatch(kind, distance2, angleDeg, flip))
  const shapePatch = useMemo(() => JSON.parse(shapeKey) as ChamferShapeFields, [shapeKey])

  const referenceError = editing ? editReferenceError(dag, props.featureId) : undefined
  const previewControlled = props.onPreviewIntent !== undefined
  const previewFeatureId = editing ? props.featureId : (props.previewFeatureId ?? nextId(dag, 'F'))
  const previewOwnerId = editing
    ? (typeof existing?.payload.ownerId === 'string' ? existing.payload.ownerId : undefined)
    : props.ownerId
  const invalid = referenceError !== undefined || previewOwnerId === undefined || edgeIds.length === 0 || !Number.isFinite(distance) || distance <= 0 || secondBad
  const applyDisabled = applying || invalid || (previewControlled && props.previewState?.status !== 'ready')
  const edgeIdsKey = edgeIds.join('\u0000')
  const previewIntent = useMemo<ChamferPreviewIntent | null>(() => {
    if (invalid || previewOwnerId === undefined) return null
    return {
      featureId: previewFeatureId,
      payload: {
        opType: 'chamfer',
        ownerId: previewOwnerId,
        edges: edgeIdsKey.length === 0 ? [] : edgeIdsKey.split('\u0000'),
        distance,
        ...shapePatch,
        propagateTangent: true,
        name: editing && typeof existing?.payload.name === 'string'
          ? existing.payload.name
          : workbenchText('ChamferDialog.chamfer', { previewFeatureId: String(previewFeatureId) }),
        ...expressionsPatch,
      },
    }
  }, [expressionsPatch, shapePatch, distance, edgeIdsKey, editing, existing?.payload.name, invalid, previewFeatureId, previewOwnerId])

  useEffect(() => {
    props.onPreviewIntent?.(previewIntent)
  }, [previewIntent, props.onPreviewIntent])

  const handleClose = useCallback((): void => {
    if (!applyingRef.current) onClose()
  }, [onClose])

  const handleApply = useCallback(async (): Promise<void> => {
    if (invalid || applyingRef.current) return
    setApplyError(undefined)
    if (props.onApplyPreview !== undefined && previewIntent !== null) {
      applyingRef.current = true
      setApplying(true)
      try {
        const error = await props.onApplyPreview(previewIntent)
        if (error !== undefined) {
          setApplyError(error)
          return
        }
        remember({ distanceDraft, kind, distance2Draft, angleDraft, flip, driven: driven.patch() })
        onClose()
        return
      } catch (error) {
        setApplyError(workbenchText('ChamferDialog.chamferApplyRefused', { value1: String(error instanceof Error ? error.message : String(error)) }))
        return
      } finally {
        applyingRef.current = false
        setApplying(false)
      }
    }
    if (editing) {
      const live = dag.getNode(props.featureId)
      const liveReferenceError = editReferenceError(dag, props.featureId)
      if (live === undefined || liveReferenceError !== undefined) {
        setApplyError(liveReferenceError ?? workbenchText('ChamferDialog.chamferEditRefusedIsNoLongerAvailable', { featureId: String(props.featureId) }))
        return
      }
      try {
        history.execute(new EditFeaturePayloadCommand(
          props.featureId,
          { ...withoutShape(withoutDrivenExpressions(live.payload)), edges: [...edgeIds], distance, ...shapePatch, ...expressionsPatch },
          live.consumes,
          [],
        ))
      } catch (err) {
        setApplyError(err instanceof Error ? err.message : String(err))
        return
      }
      remember({ distanceDraft, kind, distance2Draft, angleDraft, flip, driven: driven.patch() })
      onApplied(props.featureId)
      onClose()
      return
    }

    const ownerId = props.ownerId
    if (ownerId === undefined) return
    const id = nextId(dag, 'F')
    const payload = { opType: 'chamfer', ownerId, edges: props.edgeIds, distance, ...shapePatch, ...expressionsPatch, propagateTangent: true, name: workbenchText('ChamferDialog.chamfer2', { id: String(id) }) }
    try {
      history.execute(createFeatureCommand(dag, { id, kind: 'feature', consumes: [ownerId], payload }))
    } catch (err) {
      setApplyError(err instanceof Error ? err.message : String(err))
      return
    }
    remember({ distanceDraft, kind, distance2Draft, angleDraft, flip, driven: driven.patch() })
    onApplied(id)
    onClose()
  }, [dag, driven, expressionsPatch, shapePatch, distance, distanceDraft, distance2Draft, angleDraft, kind, flip, edgeIds, editing, history, invalid, onApplied, onClose, previewIntent, props, remember])

  useEffect(() => {
    const onPaletteKeyDown = (event: KeyboardEvent): void => {
      const activeOwner = document.activeElement
      if (isTypingTarget(event.target) || isTypingTarget(activeOwner)) return
      // Audit A8 (11-03): Esc closes the tool from anywhere, as the prompt bar's Esc cap says and as
      // Shell's palette already did. It worked only with focus in the value field.
      if (event.key === 'Escape') {
        event.preventDefault()
        handleClose()
        return
      }
      if (event.key === 'Enter') {
        if (!applyDisabled) {
          event.preventDefault()
          void handleApply()
        }
        return
      }
    }
    window.addEventListener('keydown', onPaletteKeyDown)
    return () => window.removeEventListener('keydown', onPaletteKeyDown)
  }, [applyDisabled, handleApply, handleClose])

  // WO-3300: the same values and edits for the New UI's feature card (this palette stays their owner)
  const needsDialog = referenceError !== undefined || applyError !== undefined || (previewControlled && props.previewState?.status === 'refused')
  const applyBlocked: MessageKey | undefined = edgeIds.length === 0 ? 'sketch-and-model-workbench:ChamferDialog.selectEdgesInTheViewport'
    : !Number.isFinite(distance) || distance <= 0 || secondBad ? 'sketch-and-model-workbench:SolidsWorkbenchPage.enterANumber'
      : applyDisabled && !needsDialog ? 'sketch-and-model-workbench:ChamferDialog.updating' : undefined
  usePublishRunningCard({
    kind: 'chamfer',
    // In-view handles (B2): the distance as an arrow on the first picked edge's face
    handles: edgeHandleSpecs({ fieldId: 'distance', label: workbenchText('ChamferDialog.distance'), value: distance, edgeIds, tool: 'chamfer' }),
    applyBlocked,
    prompt: edgeIds.length === 0 ? workbenchText('ChamferDialog.selectEdgesInTheViewport') : workbenchText('ChamferDialog.clickEdgesToAddOrRemove'),
    needsDialog,
    sections: [
      {
        id: 'input', caption: runtimeText('card.input'), fields: [
          { kind: 'reference', id: 'edges', label: runtimeText('card.edges'), count: edgeIds.length, active: true,
            value: edgeIds.length === 0 ? null : workbenchText('ChamferDialog.edgeSelected', { length: String(edgeIds.length), value2: edgeIds.length === 1 ? '' : 's' }),
            placeholder: workbenchText('ChamferDialog.selectEdgesInTheViewport') },
        ],
      },
      {
        id: 'size', caption: runtimeText('card.size'), fields: [
          // P2-17: equal distance (as before), two distances, or a distance and an angle
          { kind: 'choice', id: 'chamferKind', label: workbenchText('ChamferDialog.type'), value: kind, options: CHAMFER_KINDS.map((k) => ({ value: k, label: workbenchText(`ChamferDialog.${KIND_LABEL_KEY[k]}`) })) },
          { kind: 'number', id: 'distance', label: workbenchText(kind === 'two-distance' ? 'ChamferDialog.distance1' : 'ChamferDialog.distance'), value: Number.isFinite(distance) ? distance : null, quantity: 'length', drivable: true, expression: driven.of('distance') },
          ...(kind === 'two-distance' ? [{ kind: 'number' as const, id: 'distance2', label: workbenchText('ChamferDialog.distance2'), value: Number.isFinite(distance2) ? distance2 : null, quantity: 'length' as const }] : []),
          ...(kind === 'distance-angle' ? [{ kind: 'number' as const, id: 'angleDeg', label: workbenchText('ChamferDialog.angle'), value: Number.isFinite(angleDeg) ? angleDeg : null, quantity: 'angle' as const }] : []),
          ...(kind !== 'equal' ? [{ kind: 'toggle' as const, id: 'flip', label: workbenchText('ChamferDialog.flip'), on: flip }] : []),
        ],
      },
    ],
    setField: (id, value) => {
      if (id === 'distance' && typeof value === 'number') { driven.setRaw('distance', ''); setDistanceDraft(String(value)) }
      else if (id === 'distance2' && typeof value === 'number') setDistance2Draft(String(value))
      else if (id === 'angleDeg' && typeof value === 'number') setAngleDraft(String(value))
      else if (id === 'flip' && typeof value === 'boolean') setFlip(value)
      else if (id === 'chamferKind' && typeof value === 'string' && (CHAMFER_KINDS as readonly string[]).includes(value)) setKind(value as ChamferKindChoice)
    },
    setFieldFormula: (id, text) => (id === 'distance' ? driven.bind('distance', text, v => setDistanceDraft(String(v))) : null),
    apply: () => { if (!applyDisabled) void handleApply() },
    cancel: handleClose,
  })
  const drawn = useDialogDrawn('chamfer', needsDialog)

  return (
    <div
      hidden={!drawn}
      data-card-stands-in={!drawn}
      className={`sketch-confirm-overlay fillet-command-strip${props.previewState?.status === 'refused' || referenceError !== undefined || applyError !== undefined ? ' fillet-command-strip--refusal' : ''}`}
      data-testid="chamfer-workspace-palette"
      data-preview-status={props.previewState?.status ?? 'idle'}
      role="toolbar"
      aria-label={editing ? workbenchText('ChamferDialog.editChamferCommand') : workbenchText('ChamferDialog.chamferCommand')}
    >
      <span className="sketch-confirm-title">{workbenchText('ChamferDialog.chamfer3')}</span>
      <span className="sketch-confirm-info" data-testid="chamfer-edge-count">
        {workbenchText('ChamferDialog.edgeSelected', { length: String((edgeIds.length) ?? ''), value2: String((edgeIds.length === 1 ? '' : 's')) })}</span>
      <span className="sketch-confirm-hint" data-testid="chamfer-edge-instruction">
        {edgeIds.length === 0 ? workbenchText('ChamferDialog.selectEdgesInTheViewport') : workbenchText('ChamferDialog.clickEdgesToAddOrRemove')}
      </span>
      {props.hoverReadout !== undefined && (
        <span
          className="fillet-command-hover"
          data-testid="solids-workbench-hover-readout"
          data-tooltip={props.hoverReadout}
        >
          {props.hoverReadout}
        </span>
      )}
      <label className="sketch-confirm-field">
        <span>{workbenchText('ChamferDialog.distance')}</span>
        <span data-testid="chamfer-distance">
          <input
            ref={distanceInputRef}
            type="text"
            inputMode="decimal"
            aria-label={workbenchText('ChamferDialog.chamferDistance')}
            value={distanceDraft}
            min={0.1}
            disabled={applying}
            onChange={(event) => setDistanceDraft(event.currentTarget.value)}
            onFocus={selectAllDistance.onFocus}
            onMouseUp={selectAllDistance.onMouseUp}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                event.stopPropagation()
                if (!applyDisabled) void handleApply()
              } else if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                handleClose()
              }
            }}
          />
        </span>
        <span className="sketch-confirm-unit">{workbenchText('ChamferDialog.mm')}</span>
      </label>
      <label className="sketch-confirm-field">
        <span>{workbenchText('ChamferDialog.type')}</span>
        <select
          data-testid="chamfer-kind"
          value={kind}
          disabled={applying}
          onChange={(event) => setKind(event.currentTarget.value as ChamferKindChoice)}
        >
          {CHAMFER_KINDS.map((k) => <option key={k} value={k}>{workbenchText(`ChamferDialog.${KIND_LABEL_KEY[k]}`)}</option>)}
        </select>
      </label>
      {kind !== 'equal' && (
        <label className="sketch-confirm-field">
          <span>{workbenchText(kind === 'two-distance' ? 'ChamferDialog.distance2' : 'ChamferDialog.angle')}</span>
          <input
            type="text"
            inputMode="decimal"
            data-testid={kind === 'two-distance' ? 'chamfer-distance2' : 'chamfer-angle'}
            aria-label={workbenchText(kind === 'two-distance' ? 'ChamferDialog.chamferSecondDistance' : 'ChamferDialog.chamferAngle')}
            value={kind === 'two-distance' ? distance2Draft : angleDraft}
            disabled={applying}
            onChange={(event) => (kind === 'two-distance' ? setDistance2Draft : setAngleDraft)(event.currentTarget.value)}
          />
          <span className="sketch-confirm-unit">{workbenchText(kind === 'two-distance' ? 'ChamferDialog.mm' : 'ChamferDialog.deg')}</span>
        </label>
      )}
      {kind !== 'equal' && (
        <button
          type="button"
          className="sketch-prompt-btn"
          data-testid="chamfer-flip"
          aria-pressed={flip}
          data-tooltip={workbenchText('ChamferDialog.flipChamferSides')}
          disabled={applying}
          onClick={() => setFlip((f) => !f)}
        >
          {workbenchText('ChamferDialog.flip')}
        </button>
      )}
      {referenceError !== undefined && (
        <span
          className="fillet-command-status fillet-command-status--error"
          data-testid="chamfer-reference-error"
          data-tooltip={readableInternalIds(referenceError)}
          aria-live="polite"
        >
          {readableInternalIds(referenceError)}
        </span>
      )}
      {applyError !== undefined && (
        <span
          className="fillet-command-status fillet-command-status--error"
          data-testid="chamfer-apply-error"
          data-tooltip={readableInternalIds(applyError)}
          aria-live="polite"
        >
          {readableInternalIds(applyError)}
        </span>
      )}
      {previewControlled && props.previewState?.status === 'pending' && (
        <span className="fillet-command-status" data-testid="chamfer-preview-status" data-status="pending" aria-live="polite">
          {workbenchText('ChamferDialog.updating')}</span>
      )}
      {previewControlled && props.previewState?.status === 'ready' && (
        <span className="fillet-command-status" data-testid="chamfer-preview-status" data-status="ready" aria-live="polite">
          {workbenchText('ChamferDialog.ready')}</span>
      )}
      {previewControlled && props.previewState?.status === 'refused' && (
        <span
          className="fillet-command-status fillet-command-status--error"
          data-testid="chamfer-preview-status"
          data-status="refused"
          data-tooltip={readableInternalIds(props.previewState.message)}
          aria-live="polite"
        >
          {readableInternalIds(props.previewState.message)}
        </span>
      )}
      <span className="sketch-confirm-actions">
        <button
          type="button"
          className="sketch-prompt-btn sketch-prompt-btn-confirm"
          data-testid="dialog-shell-apply"
          aria-label={workbenchText('ChamferDialog.applyChamfer')}
          data-tooltip={workbenchText('ChamferDialog.applyChamferEnter')}
          disabled={applyDisabled}
          onClick={() => { void handleApply() }}
        >
          <Check size={12} aria-hidden="true" />
          <span>{workbenchText('ChamferDialog.apply')}</span>
        </button>
        <button
          type="button"
          className="sketch-prompt-btn"
          data-testid="dialog-shell-cancel"
          aria-label={workbenchText('ChamferDialog.cancelChamfer')}
          data-tooltip={workbenchText('ChamferDialog.cancelChamferEscape')}
          onClick={handleClose}
        >
          <X size={12} aria-hidden="true" />
          <span>{workbenchText('ChamferDialog.cancel')}</span>
        </button>
      </span>
    </div>
  )
}
