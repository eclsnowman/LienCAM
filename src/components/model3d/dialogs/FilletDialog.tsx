import { useCommittedDialogSettings } from './committedSettings'
import { readableInternalIds } from '../../../lib/operatorLabels'
import type { FilletShapeFields } from '../../../geom/filletShape'
// WO UI-13A: fillet dialog -- INT-5's gate-premise catch found GEO-4's
// applyFillet was never wired into the 3D modeling workspace UI. Follows the
// established create-mode dialog contract (BooleanDialog.tsx's header), but
// Fillet deliberately stays open DURING the viewport edge-pick flow. Edge
// selection and radius editing therefore share one continuous live-preview
// palette instead of a pick -> Done -> radius two-stage interaction.
//
// propagateTangent is always true: GEO-4-R1's own R1.3 finding proved the
// occt-wasm backend refuses propagateTangent:false outright (no kernel API
// to suppress tangent-chain propagation) -- exposing a checkbox that always
// refuses would be the exact "accepted-and-ignored field" anti-pattern this
// codebase's own propagateTangent lesson warns against (see geom-service.ts
// SweepRequest's header). Only the supported value is offered.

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

export interface FilletFeaturePayload extends FilletShapeFields {
  opType: 'fillet'
  ownerId: string
  edges: string[]
  radius: number
  propagateTangent: true
  name: string
  /** B-04: the formulas that drive its sizes (doc/params/driven.ts). */
  expressions?: DrivenExpressions
}

export interface FilletPreviewIntent {
  featureId: string
  payload: FilletFeaturePayload
}

export type FilletPreviewState =
  | { status: 'idle' | 'pending' | 'ready' }
  | { status: 'refused'; message: string }

interface FilletDialogCommonProps {
  dag: FeatureDag
  history: CommandHistory
  onApplied(featureId: string): void
  onClose(): void
  previewState?: FilletPreviewState
  onPreviewIntent?: (intent: FilletPreviewIntent | null) => void
  onApplyPreview?: (intent: FilletPreviewIntent) => Promise<string | undefined>
  hoverReadout?: string
  /** WO-1936: the radius a create opens on - an STL blend's own measured
   *  radius, so the field starts on the truth. Defaults to DEFAULT_RADIUS. */
  initialRadius?: number
  /** P5-2: false hides Constant/Variable (resizing a rounded edge the part
   *  already has keeps one radius). Defaults to true. */
  allowVariable?: boolean
}

export type FilletDialogProps = FilletDialogCommonProps & (
  | { mode: 'create'; ownerId?: string; edgeIds: string[]; previewFeatureId?: string; featureId?: never }
  | { mode: 'edit'; featureId: string; selectedEdgeIds: string[]; ownerId?: never; edgeIds?: never }
)

const DEFAULT_RADIUS = 2

type FilletRadiusMode = 'constant' | 'variable'
const RADIUS_MODES: readonly FilletRadiusMode[] = ['constant', 'variable']

/** P5-2: the variable fields of a payload being written, none for a constant fillet. */
export function filletShapePatch(mode: FilletRadiusMode, radiusEnd: number, flip: boolean): FilletShapeFields {
  return mode === 'variable' ? { radiusEnd, ...(flip ? { flip: true } : {}) } : {}
}

/** A payload without its variable fields (an edit back to constant drops them). */
function withoutShape<T extends Record<string, unknown>>(payload: T): T {
  const { radiusEnd: _e, flip: _f, ...rest } = payload as T & FilletShapeFields
  return rest as T
}

function editReferenceError(dag: FeatureDag, featureId: string): string | undefined {
  const node = dag.getNode(featureId)
  if (node === undefined || node.kind !== 'feature' || node.payload.opType !== 'fillet') {
    return workbenchText('FilletDialog.filletEditRefusedIsNotAFilletFeature', { featureId: String(featureId) })
  }
  const ownerId = node.payload.ownerId
  if (typeof ownerId !== 'string' || ownerId.length === 0 || dag.getNode(ownerId) === undefined) {
    return workbenchText('FilletDialog.filletEditRefusedOwnerIsNotAvailable', { value1: String(String(ownerId)) })
  }
  if (!node.consumes.includes(ownerId)) {
    return workbenchText('FilletDialog.filletEditRefusedOwnerIsMissingFromTheFeature', { ownerId: String(ownerId) })
  }
  const order = dag.featureOrder()
  if (order.indexOf(ownerId) < 0 || order.indexOf(ownerId) >= order.indexOf(featureId)) {
    return workbenchText('FilletDialog.filletEditRefusedOwnerIsNotAnUpstreamFeature', { ownerId: String(ownerId) })
  }
  if (!Array.isArray(node.payload.edges) || node.payload.edges.length === 0 || node.payload.edges.some((id) => typeof id !== 'string' || id.length === 0)) {
    return workbenchText('FilletDialog.filletEditRefusedHasNoValidEdgeReferences', { featureId: String(featureId) })
  }
  if (typeof node.payload.radius !== 'number' || !Number.isFinite(node.payload.radius) || node.payload.radius <= 0) {
    return workbenchText('FilletDialog.filletEditRefusedHasAnInvalidRadius', { featureId: String(featureId) })
  }
  return undefined
}

export function FilletDialog(props: FilletDialogProps) {
  const workbenchText = useText('sketch-and-model-workbench')
  const { dag, history, onApplied, onClose } = props
  const editing = props.mode === 'edit'
  const { initial, remember } = useCommittedDialogSettings(dag, 'fillet', editing || props.initialRadius !== undefined)
  const existing = editing ? dag.getNode(props.featureId) : undefined
  // B-04: a formula may drive the radius
  const driven = useDrivenFields(initial('driven', existing?.payload), dag)
  const expressionsKey = JSON.stringify(driven.patch())
  const expressionsPatch = useMemo(() => JSON.parse(expressionsKey) as { expressions?: DrivenExpressions }, [expressionsKey])
  const edgeIds = editing ? props.selectedEdgeIds : props.edgeIds
  const initialRadius = editing && typeof existing?.payload.radius === 'number' ? existing.payload.radius : (props.initialRadius ?? DEFAULT_RADIUS)
  // A measured imported blend keeps its own radius; only a fresh feature uses session defaults.
  const [radiusDraft, setRadiusDraft] = useState(() => initial('radiusDraft', String(initialRadius)))
  const [applyError, setApplyError] = useState<string | undefined>(undefined)
  const [applying, setApplying] = useState(false)
  const applyingRef = useRef(false)
  const radiusInputRef = useRef<HTMLInputElement | null>(null)
  const selectAllRadius = useSelectAllOnClick()
  useTypeToSet(radiusInputRef, { enabled: true })
  const radius = radiusDraft.trim().length === 0 ? Number.NaN : Number(radiusDraft)
  // an imported rounded edge keeps one radius (the engine refuses a law on it)
  const allowVariable = props.allowVariable !== false && !(editing && typeof existing?.payload.importedFeatureKey === 'string')
  const saved = (editing ? existing?.payload : undefined) as Partial<FilletShapeFields> | undefined
  const [radiusMode, setRadiusMode] = useState<FilletRadiusMode>(() => allowVariable ? initial('radiusMode', typeof saved?.radiusEnd === 'number' ? 'variable' : 'constant') : 'constant')
  const [radiusEndDraft, setRadiusEndDraft] = useState(() => initial('radiusEndDraft', String(typeof saved?.radiusEnd === 'number' ? saved.radiusEnd : initialRadius)))
  const [flip, setFlip] = useState(() => initial('flip', saved?.flip === true))
  const variable = allowVariable && radiusMode === 'variable'
  const radiusEnd = radiusEndDraft.trim().length === 0 ? Number.NaN : Number(radiusEndDraft)
  const endBad = variable && !(Number.isFinite(radiusEnd) && radiusEnd > 0)
  const shapeKey = JSON.stringify(endBad ? {} : filletShapePatch(variable ? 'variable' : 'constant', radiusEnd, flip))
  const shapePatch = useMemo(() => JSON.parse(shapeKey) as FilletShapeFields, [shapeKey])

  const referenceError = editing ? editReferenceError(dag, props.featureId) : undefined
  const previewControlled = props.onPreviewIntent !== undefined
  const previewFeatureId = editing ? props.featureId : (props.previewFeatureId ?? nextId(dag, 'F'))
  const previewOwnerId = editing
    ? (typeof existing?.payload.ownerId === 'string' ? existing.payload.ownerId : undefined)
    : props.ownerId
  const invalid = referenceError !== undefined || previewOwnerId === undefined || edgeIds.length === 0 || !Number.isFinite(radius) || radius <= 0 || endBad
  const applyDisabled = applying || invalid || (previewControlled && props.previewState?.status !== 'ready')
  const edgeIdsKey = edgeIds.join('\u0000')
  const previewIntent = useMemo<FilletPreviewIntent | null>(() => {
    if (invalid || previewOwnerId === undefined) return null
    return {
      featureId: previewFeatureId,
      payload: {
        opType: 'fillet',
        ownerId: previewOwnerId,
        edges: edgeIdsKey.length === 0 ? [] : edgeIdsKey.split('\u0000'),
        radius,
        ...shapePatch,
        propagateTangent: true,
        name: editing && typeof existing?.payload.name === 'string'
          ? existing.payload.name
          : workbenchText('FilletDialog.fillet', { previewFeatureId: String(previewFeatureId) }),
        ...expressionsPatch,
      },
    }
  }, [expressionsPatch, shapePatch, edgeIdsKey, editing, existing?.payload.name, invalid, previewFeatureId, previewOwnerId, radius])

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
        remember({ radiusDraft, radiusMode, radiusEndDraft, flip, driven: driven.patch() })
        onClose()
        return
      } catch (error) {
        setApplyError(workbenchText('FilletDialog.filletApplyRefused', { value1: String(error instanceof Error ? error.message : String(error)) }))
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
        setApplyError(liveReferenceError ?? workbenchText('FilletDialog.filletEditRefusedIsNoLongerAvailable', { featureId: String(props.featureId) }))
        return
      }
      try {
        history.execute(new EditFeaturePayloadCommand(
          props.featureId,
          { ...withoutShape(withoutDrivenExpressions(live.payload)), edges: [...edgeIds], radius, ...shapePatch, ...expressionsPatch },
          live.consumes,
          [],
        ))
      } catch (err) {
        setApplyError(err instanceof Error ? err.message : String(err))
        return
      }
      remember({ radiusDraft, radiusMode, radiusEndDraft, flip, driven: driven.patch() })
      onApplied(props.featureId)
      onClose()
      return
    }

    const ownerId = props.ownerId
    if (ownerId === undefined) return
    const id = nextId(dag, 'F')
    const payload = { opType: 'fillet', ownerId, edges: props.edgeIds, radius, ...shapePatch, ...expressionsPatch, propagateTangent: true, name: workbenchText('FilletDialog.fillet2', { id: String(id) }) }
    try {
      history.execute(createFeatureCommand(dag, { id, kind: 'feature', consumes: [ownerId], payload }))
    } catch (err) {
      setApplyError(err instanceof Error ? err.message : String(err))
      return
    }
    remember({ radiusDraft, radiusMode, radiusEndDraft, flip, driven: driven.patch() })
    onApplied(id)
    onClose()
  }, [dag, driven, expressionsPatch, shapePatch, edgeIds, editing, history, invalid, onApplied, onClose, previewIntent, props, radius, radiusDraft, radiusMode, radiusEndDraft, flip, remember])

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
  const applyBlocked: MessageKey | undefined = edgeIds.length === 0 ? 'sketch-and-model-workbench:FilletDialog.selectEdgesInTheViewport'
    : !Number.isFinite(radius) || radius <= 0 || endBad ? 'sketch-and-model-workbench:SolidsWorkbenchPage.enterANumber'
      : applyDisabled && !needsDialog ? 'sketch-and-model-workbench:FilletDialog.updating' : undefined
  usePublishRunningCard({
    kind: 'fillet',
    // In-view handles (B2): the radius as an arrow on the first picked edge's face
    handles: edgeHandleSpecs({ fieldId: 'radius', label: workbenchText(variable ? 'FilletDialog.start' : 'FilletDialog.radius'), value: radius, edgeIds, tool: 'fillet' }),
    applyBlocked,
    prompt: edgeIds.length === 0 ? workbenchText('FilletDialog.selectEdgesInTheViewport') : workbenchText('FilletDialog.clickEdgesToAddOrRemove'),
    needsDialog,
    sections: [
      {
        id: 'input', caption: runtimeText('card.input'), fields: [
          { kind: 'reference', id: 'edges', label: runtimeText('card.edges'), count: edgeIds.length, active: true,
            value: edgeIds.length === 0 ? null : workbenchText('FilletDialog.edgeSelected', { length: String(edgeIds.length), value2: edgeIds.length === 1 ? '' : 's' }),
            placeholder: workbenchText('FilletDialog.selectEdgesInTheViewport') },
        ],
      },
      {
        id: 'size', caption: runtimeText('card.size'), fields: [
          // P5-2: one radius (as before), or a Start and an End radius along each edge
          ...(allowVariable ? [{ kind: 'choice' as const, id: 'radiusMode', label: workbenchText('FilletDialog.type'), value: radiusMode, options: RADIUS_MODES.map((m) => ({ value: m, label: workbenchText(m === 'variable' ? 'FilletDialog.variable' : 'FilletDialog.constant') })) }] : []),
          { kind: 'number', id: 'radius', label: workbenchText(variable ? 'FilletDialog.start' : 'FilletDialog.radius'), value: Number.isFinite(radius) ? radius : null, quantity: 'length', drivable: true, expression: driven.of('radius') },
          ...(variable ? [
            { kind: 'number' as const, id: 'radiusEnd', label: workbenchText('FilletDialog.end'), value: Number.isFinite(radiusEnd) ? radiusEnd : null, quantity: 'length' as const },
            { kind: 'toggle' as const, id: 'flip', label: workbenchText('FilletDialog.swapEnds'), on: flip },
          ] : []),
        ],
      },
    ],
    setField: (id, value) => {
      if (id === 'radius' && typeof value === 'number') { driven.setRaw('radius', ''); setRadiusDraft(String(value)) }
      else if (id === 'radiusEnd' && typeof value === 'number') setRadiusEndDraft(String(value))
      else if (id === 'flip' && typeof value === 'boolean') setFlip(value)
      else if (id === 'radiusMode' && (value === 'constant' || value === 'variable')) setRadiusMode(value)
    },
    setFieldFormula: (id, text) => (id === 'radius' ? driven.bind('radius', text, v => setRadiusDraft(String(v))) : null),
    apply: () => { if (!applyDisabled) void handleApply() },
    cancel: handleClose,
  })
  const drawn = useDialogDrawn('fillet', needsDialog)

  return (
    <div
      hidden={!drawn}
      data-card-stands-in={!drawn}
      className={`sketch-confirm-overlay fillet-command-strip${props.previewState?.status === 'refused' || referenceError !== undefined || applyError !== undefined ? ' fillet-command-strip--refusal' : ''}`}
      data-testid="fillet-workspace-palette"
      data-preview-status={props.previewState?.status ?? 'idle'}
      role="toolbar"
      aria-label={editing ? workbenchText('FilletDialog.editFilletCommand') : workbenchText('FilletDialog.filletCommand')}
    >
      <span className="sketch-confirm-title">{workbenchText('FilletDialog.fillet3')}</span>
      <span className="sketch-confirm-info" data-testid="fillet-edge-count">
        {workbenchText('FilletDialog.edgeSelected', { length: String((edgeIds.length) ?? ''), value2: String((edgeIds.length === 1 ? '' : 's')) })}</span>
      <span className="sketch-confirm-hint" data-testid="fillet-edge-instruction">
        {edgeIds.length === 0 ? workbenchText('FilletDialog.selectEdgesInTheViewport') : workbenchText('FilletDialog.clickEdgesToAddOrRemove')}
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
      {allowVariable && (
        <label className="sketch-confirm-field">
          <span>{workbenchText('FilletDialog.type')}</span>
          <select
            data-testid="fillet-radius-mode"
            value={radiusMode}
            disabled={applying}
            onChange={(event) => setRadiusMode(event.currentTarget.value === 'variable' ? 'variable' : 'constant')}
          >
            {RADIUS_MODES.map((m) => <option key={m} value={m}>{workbenchText(m === 'variable' ? 'FilletDialog.variable' : 'FilletDialog.constant')}</option>)}
          </select>
        </label>
      )}
      <label className="sketch-confirm-field">
        <span>{workbenchText(variable ? 'FilletDialog.start' : 'FilletDialog.radius')}</span>
        <span data-testid="fillet-radius">
          <input
            ref={radiusInputRef}
            type="text"
            inputMode="decimal"
            aria-label={workbenchText('FilletDialog.filletRadius')}
            value={radiusDraft}
            min={0.1}
            disabled={applying}
            onChange={(event) => setRadiusDraft(event.currentTarget.value)}
            onFocus={selectAllRadius.onFocus}
            onMouseUp={selectAllRadius.onMouseUp}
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
        <span className="sketch-confirm-unit">{workbenchText('FilletDialog.mm')}</span>
      </label>
      {variable && (
        <label className="sketch-confirm-field">
          <span>{workbenchText('FilletDialog.end')}</span>
          <input
            type="text"
            inputMode="decimal"
            data-testid="fillet-radius-end"
            aria-label={workbenchText('FilletDialog.filletEndRadius')}
            value={radiusEndDraft}
            disabled={applying}
            onChange={(event) => setRadiusEndDraft(event.currentTarget.value)}
          />
          <span className="sketch-confirm-unit">{workbenchText('FilletDialog.mm')}</span>
        </label>
      )}
      {variable && (
        <button
          type="button"
          className="sketch-prompt-btn"
          data-testid="fillet-swap-ends"
          aria-pressed={flip}
          data-tooltip={workbenchText('FilletDialog.swapEndsTooltip')}
          disabled={applying}
          onClick={() => setFlip((f) => !f)}
        >
          {workbenchText('FilletDialog.swapEnds')}
        </button>
      )}
      {referenceError !== undefined && (
        <span
          className="fillet-command-status fillet-command-status--error"
          data-testid="fillet-reference-error"
          data-tooltip={readableInternalIds(referenceError)}
          aria-live="polite"
        >
          {readableInternalIds(referenceError)}
        </span>
      )}
      {applyError !== undefined && (
        <span
          className="fillet-command-status fillet-command-status--error"
          data-testid="fillet-apply-error"
          data-tooltip={readableInternalIds(applyError)}
          aria-live="polite"
        >
          {readableInternalIds(applyError)}
        </span>
      )}
      {previewControlled && props.previewState?.status === 'pending' && (
        <span className="fillet-command-status" data-testid="fillet-preview-status" data-status="pending" aria-live="polite">
          {workbenchText('FilletDialog.updating')}</span>
      )}
      {previewControlled && props.previewState?.status === 'ready' && (
        <span className="fillet-command-status" data-testid="fillet-preview-status" data-status="ready" aria-live="polite">
          {workbenchText('FilletDialog.ready')}</span>
      )}
      {previewControlled && props.previewState?.status === 'refused' && (
        <span
          className="fillet-command-status fillet-command-status--error"
          data-testid="fillet-preview-status"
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
          aria-label={workbenchText('FilletDialog.applyFillet')}
          data-tooltip={workbenchText('FilletDialog.applyFilletEnter')}
          disabled={applyDisabled}
          onClick={() => { void handleApply() }}
        >
          <Check size={12} aria-hidden="true" />
          <span>{workbenchText('FilletDialog.apply')}</span>
        </button>
        <button
          type="button"
          className="sketch-prompt-btn"
          data-testid="dialog-shell-cancel"
          aria-label={workbenchText('FilletDialog.cancelFillet')}
          data-tooltip={workbenchText('FilletDialog.cancelFilletEscape')}
          onClick={handleClose}
        >
          <X size={12} aria-hidden="true" />
          <span>{workbenchText('FilletDialog.cancel')}</span>
        </button>
      </span>
    </div>
  )
}
