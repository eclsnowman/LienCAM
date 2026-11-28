import { useCommittedDialogSettings } from './committedSettings'
import { Button } from '../../kit'
import { Select } from '../../kit/inputs'
import { Toggle } from '../../kit'
import styles from '../../machine/gamepadArt/windowStyles.module.css'
// WO-3247: Model > Create > Feature pattern. Select a Hole in the feature tree,
// open Feature pattern, and the Hole repeats in a straight row on a body that
// contains it. Apply records ONE feature node (opType 'featurePattern',
// src/doc/features/featurePattern.ts); Edit reopens it and rewrites the payload
// and its two dependencies in one history step.
//
// The choices: the seed (a Hole at one point), the target (a live body built
// from that Hole - the Hole itself or a later body that still contains it),
// a model-space direction (typed, or +X/-X/+Y/-Y/+Z/-Z presets), the spacing
// and the count. Each member slot can be suppressed; a suppressed slot keeps
// its number, so the members after it keep theirs. Slots above the count stay
// stored and come back suppressed if the count grows again.
//
// The row must lie in the face the Hole is drilled in; a direction that leaves
// it says so here and Apply stays off. The page previews the members as the
// choices change (onPayloadChange); the preview never enters history. The
// Hole dialog's own linear/circular placement is unchanged.

import { useEffect, useMemo, useState } from 'react'
import { useText, textFor } from '../../../i18n'
import type { MessageKey } from '../../../notices/types'
import { linearHandleSpec } from '../inview/handleSpec'
import { usePublishRunningCard } from '../runtime/runningCard'
import { featureDisplayName, readableInternalIds } from '../../../lib/operatorLabels'
import { CompositeCommand, type CommandHistory, type FeatureDag } from '../../../doc'
import type { Vec3 } from '../../../geom/geom-service'
import { RewireReplacedBodyConsumersCommand } from '../../../doc/features/bodyTransform'
import {
  activePatternSlots,
  featurePatternConsumes,
  featurePatternStructureRefusal,
  linearFeaturePatternPayload,
  circularFeaturePatternPayload,
  parseFeaturePatternPayload,
  unitDirection,
  validateFeaturePatternPayload,
  type FeaturePatternPayloadV1,
} from '../../../doc/features/featurePattern'
import { HOLE_PATTERN_PLANE_TOLERANCE, featurePatternMemberPoint, readHolePatternSeed } from '../../../doc/features/holePattern'
import { readExtrudePatternSeed } from '../../../doc/features/extrudePattern'
import { NumericInput } from '../../ui/NumericInput'
import { DialogShell } from './DialogShell'
import { createFeatureCommand } from './createFeatureCommand'
import { EditFeaturePayloadCommand } from './EditFeaturePayloadCommand'
import { nextId } from './nextId'

export interface FeaturePatternPreviewState {
  kind: 'idle' | 'building' | 'ready' | 'failed'
  message?: string
}

interface FeaturePatternDialogCommonProps {
  dag: FeatureDag
  history: CommandHistory
  /** the live bodies; the dialog offers those that contain the seed */
  bodyOptions: Array<{ id: string; label: string }>
  preview?: FeaturePatternPreviewState
  onPayloadChange?(payload: FeaturePatternPayloadV1 | null): void
  onApplied(featureId: string): void
  onClose(): void
}

export type FeaturePatternDialogProps = FeaturePatternDialogCommonProps & (
  | { mode: 'create'; seedFeatureId: string; featureId?: never }
  | { mode: 'edit'; featureId: string; seedFeatureId?: never }
)

const PRESETS: ReadonlyArray<{ id: string; label: string; v: Vec3 }> = [
  { id: 'px', label: '+X', v: { x: 1, y: 0, z: 0 } },
  { id: 'nx', label: '-X', v: { x: -1, y: 0, z: 0 } },
  { id: 'py', label: '+Y', v: { x: 0, y: 1, z: 0 } },
  { id: 'ny', label: '-Y', v: { x: 0, y: -1, z: 0 } },
  { id: 'pz', label: '+Z', v: { x: 0, y: 0, z: 1 } },
  { id: 'nz', label: '-Z', v: { x: 0, y: 0, z: -1 } },
]

/** Upstream closure: every node `id` is built from. */
function builtFrom(dag: FeatureDag, id: string): Set<string> {
  const seen = new Set<string>()
  const pending = [...(dag.getNode(id)?.consumes ?? [])]
  while (pending.length > 0) {
    const next = pending.pop()!
    if (seen.has(next)) continue
    seen.add(next)
    pending.push(...(dag.getNode(next)?.consumes ?? []))
  }
  return seen
}

/** The first in-plane preset for a face normal: +X unless the face faces X. */
function defaultDirection(normal: Vec3 | undefined): Vec3 {
  if (normal === undefined) return { x: 1, y: 0, z: 0 }
  const n = unitDirection(normal)
  if (n === undefined) return { x: 1, y: 0, z: 0 }
  return PRESETS.find((p) => Math.abs(p.v.x * n.x + p.v.y * n.y + p.v.z * n.z) <= HOLE_PATTERN_PLANE_TOLERANCE)?.v ?? { x: 1, y: 0, z: 0 }
}

const fmt = (n: number): string => String(Math.round(n * 1000) / 1000)
const runtimeText = textFor('model-runtime.wo3300')
/** The New UI card lists a member toggle per slot up to this many; a longer row keeps the dialog. */
const CARD_MEMBER_LIMIT = 24

// Keep this dialog's existing automation hooks on the native controls. The kit
// exposes testId on its wrapper and does not forward native select attributes.
const selectControlHook = (testId: string, className?: string) => (label: HTMLLabelElement | null): void => {
  const control = label?.querySelector('select')
  if (control) {
    control.setAttribute('data-testid', testId)
    if (className) control.className = className
  }
}
const distributionControlHook = selectControlHook('feature-pattern-kind')
const extentControlHook = selectControlHook('feature-pattern-extent')

export function FeaturePatternDialog({
  dag,
  history,
  mode,
  featureId,
  seedFeatureId: createSeedId,
  bodyOptions,
  preview,
  onPayloadChange,
  onApplied,
  onClose,
}: FeaturePatternDialogProps) {
  const text = useText('feature-pattern.wo3247')
  const cutText = useText('feature-pattern-cut.wo3248')
  const circularText = useText('feature-pattern-circular.wo3249')
  const editing = mode === 'edit'
  const { initial, remember } = useCommittedDialogSettings(dag, 'feature-pattern', editing)
  const existing = editing ? parseFeaturePatternPayload(dag.getNode(featureId)?.payload ?? {}) : undefined
  const seedFeatureId = existing?.seedFeatureId ?? createSeedId ?? ''
  const seedNode = dag.getNode(seedFeatureId)
  const seedRead = seedNode?.kind === 'feature' ? readHolePatternSeed(seedNode.payload) : undefined
  const seed = seedRead?.ok === true ? seedRead.seed : undefined
  const isCut = seedNode?.payload.opType === 'extrude'
  const cutRead = isCut ? readExtrudePatternSeed(seedNode.payload) : undefined
  const validSeed = seed !== undefined || cutRead?.ok === true
  const seedLabel = seedNode === undefined ? readableInternalIds(seedFeatureId) : featureDisplayName(seedFeatureId, seedNode.payload)

  // Targets: live bodies that contain the seed (it, or built from it), never
  // the pattern itself or anything built from its result.
  const downstream = editing && dag.has(featureId) ? new Set([featureId, ...dag.transitiveConsumersOf(featureId)]) : new Set<string>()
  const targetOptions = useMemo(
    () => bodyOptions.filter((o) => !downstream.has(o.id) && (o.id === seedFeatureId || builtFrom(dag, o.id).has(seedFeatureId))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bodyOptions, dag, seedFeatureId, featureId],
  )
  const [targetBodyId, setTargetBodyId] = useState<string>(existing?.targetBodyId ?? targetOptions[0]?.id ?? '')
  const stored = existing?.distribution
  const [kind, setKind] = useState<'linear' | 'circular'>(initial('kind', stored?.kind ?? 'linear'))
  const [direction, setDirection] = useState<Vec3>(stored?.kind === 'linear' ? stored.direction : defaultDirection(seed?.normal))
  const [spacingMm, setSpacingMm] = useState<number>(initial('spacingMm', stored?.kind === 'linear' ? stored.spacingMm : 10))
  const [axisOrigin, setAxisOrigin] = useState<Vec3>(stored?.kind === 'circular' ? stored.axis.origin : { x: 0, y: 0, z: 0 })
  const [axisDirection, setAxisDirection] = useState<Vec3>(stored?.kind === 'circular' ? stored.axis.direction : seed?.normal ?? { x: 0, y: 0, z: 1 })
  const [angleDeg, setAngleDeg] = useState(initial('angleDeg', stored?.kind === 'circular' ? stored.angleDeg : 360))
  const [extent, setExtent] = useState<'fullCircle' | 'arc'>(initial('extent', stored?.kind === 'circular' ? stored.extent : 'fullCircle'))
  const [count, setCount] = useState<number>(initial('count', existing?.distribution.count ?? 3))
  const [suppressed, setSuppressed] = useState<number[]>(existing?.suppressedSlots ?? [])
  const [applyError, setApplyError] = useState<string | undefined>(undefined)

  const name = existing?.name ?? text('defaultName', { id: editing ? featureId : nextId(dag, 'F') })
  const common = { seedFeatureId, targetBodyId, count, suppressedSlots: suppressed, name }
  const candidate = kind === 'linear'
    ? linearFeaturePatternPayload({ ...common, direction, spacingMm })
    : circularFeaturePatternPayload({ ...common, axis: { origin: axisOrigin, direction: axisDirection }, angleDeg, extent })
  const validation = validateFeaturePatternPayload(candidate as unknown as Record<string, unknown>)
  const unit = unitDirection(kind === 'linear' ? direction : axisDirection)
  const normal = seed?.normal === undefined ? undefined : unitDirection(seed.normal)
  const outOfPlane = kind === 'linear' && unit !== undefined && normal !== undefined &&
    Math.abs(unit.x * normal.x + unit.y * normal.y + unit.z * normal.z) > HOLE_PATTERN_PLANE_TOLERANCE
  const obliqueAxis = kind === 'circular' && unit !== undefined && normal !== undefined &&
    Math.hypot(unit.y * normal.z - unit.z * normal.y, unit.z * normal.x - unit.x * normal.z, unit.x * normal.y - unit.y * normal.x) > HOLE_PATTERN_PLANE_TOLERANCE
  const circularError = kind === 'circular'
    ? isCut ? circularText('holeOnly') : obliqueAxis ? circularText('axisUnsupported') : !validation.ok ? circularText('invalid') : undefined
    : undefined
  const structure = !validSeed || targetBodyId === ''
    ? undefined
    : featurePatternStructureRefusal(dag, editing ? featureId : '\u0000new', candidate)
  const referenceError = editing && existing === undefined ? text('notAPattern', { featureId: readableInternalIds(featureId) }) : undefined
  const problem = !validation.ok
    ? ({ zeroDirection: 'problemZeroDirection', badCount: 'problemBadCount', badSpacing: 'problemBadSpacing', noActiveMember: 'problemNoActiveMember', badSuppressedSlots: undefined, malformed: undefined } as const)[validation.problem]
    : outOfPlane ? 'problemOutOfPlane' as const : undefined
  const targetValid = targetOptions.some((o) => o.id === targetBodyId)
  const invalid = referenceError !== undefined || !validSeed || !targetValid || !validation.ok || outOfPlane || circularError !== undefined || structure !== undefined
  const candidateKey = JSON.stringify(candidate)

  useEffect(() => {
    onPayloadChange?.(invalid ? null : (JSON.parse(candidateKey) as FeaturePatternPayloadV1))
  }, [candidateKey, invalid, onPayloadChange])
  useEffect(() => () => onPayloadChange?.(null), [onPayloadChange])

  const toggleSlot = (slot: number): void => {
    setSuppressed((prior) => (prior.includes(slot) ? prior.filter((s) => s !== slot) : [...prior, slot].sort((a, b) => a - b)))
  }

  const handleApply = (): void => {
    if (invalid || !validation.ok) return
    setApplyError(undefined)
    const payload = validation.value
    try {
      if (editing) {
        const live = dag.getNode(featureId)
        if (live === undefined || parseFeaturePatternPayload(live.payload) === undefined) {
          setApplyError(text('notAPattern', { featureId: readableInternalIds(featureId) }))
          return
        }
        history.execute(new EditFeaturePayloadCommand(featureId, { ...live.payload, ...payload, name: live.payload.name ?? payload.name }, featurePatternConsumes(payload)))
        remember({ kind, spacingMm, angleDeg, extent, count })
        onApplied(featureId)
        onClose()
        return
      }
      const id = nextId(dag, 'F')
      const insert = createFeatureCommand(dag, { id, kind: 'feature', consumes: featurePatternConsumes(payload), payload: { ...payload, name: text('defaultName', { id }) } })
      // At a rolled-back marker the pattern replaces its target there, so the
      // rolled-back features below that worked on the target move onto it.
      history.execute(dag.getRollbackMarker().kind === 'end'
        ? insert
        : new CompositeCommand([insert, new RewireReplacedBodyConsumersCommand(id, payload.targetBodyId)], insert.label))
      remember({ kind, spacingMm, angleDeg, extent, count })
      onApplied(id)
      onClose()
    } catch (err) {
      setApplyError(err instanceof Error ? err.message : String(err))
    }
  }

  // In-view handles B9: the New UI card stands in for this dialog, and the spacing is an arrow from the
  // seed hole along the row to its LAST member, so a drag spreads the whole row
  const presetId = PRESETS.find((p) => direction.x === p.v.x && direction.y === p.v.y && direction.z === p.v.z)?.id ?? 'custom'
  const cardSlots = Number.isInteger(count) && count >= 2 ? count : 0
  const fpKey = (key: string): MessageKey => `feature-pattern.wo3247:${key}` as MessageKey
  usePublishRunningCard({
    kind: 'feature-pattern',
    ...(seed !== undefined && unit !== undefined && Number.isFinite(spacingMm) && cardSlots >= 2 ? {
      handles: [linearHandleSpec({ fieldId: 'spacing', label: text('spacing'), value: spacingMm,
        anchor: [seed.point.x, seed.point.y, seed.point.z], dir: [unit.x, unit.y, unit.z], scale: cardSlots - 1 })],
    } : {}),
    ...(problem !== undefined ? { applyBlocked: fpKey(problem) } : invalid ? { applyBlocked: fpKey(seed === undefined ? 'noSeed' : 'railNeedsHole') } : {}),
    // what the card cannot carry keeps the dialog: a refusal, a failed preview, a custom direction, a long row
    needsDialog: referenceError !== undefined || applyError !== undefined || preview?.kind === 'failed' || structure !== undefined ||
      (seed !== undefined && targetOptions.length === 0) || presetId === 'custom' || cardSlots > CARD_MEMBER_LIMIT,
    sections: [
      { id: 'input', caption: runtimeText('card.input'), fields: [
        { kind: 'reference', id: 'seed', label: text('seed'), value: seed === undefined ? null : seedLabel, placeholder: text('noSeed') },
        { kind: 'select', id: 'target', label: text('target'), value: targetBodyId, options: targetOptions.map((o) => ({ value: o.id, label: o.label })) },
      ] },
      { id: 'row', caption: text('direction'), fields: [
        { kind: 'select', id: 'direction', label: text('direction'), value: presetId,
          options: [...PRESETS.map((p) => ({ value: p.id, label: p.label })), ...(presetId === 'custom' ? [{ value: 'custom', label: `${fmt(direction.x)}, ${fmt(direction.y)}, ${fmt(direction.z)}` }] : [])] },
        { kind: 'number', id: 'spacing', label: text('spacing'), value: Number.isFinite(spacingMm) ? spacingMm : null, quantity: 'length' },
        { kind: 'number', id: 'count', label: text('count'), value: Number.isFinite(count) ? count : null, quantity: 'count' },
      ] },
      ...(cardSlots >= 2 && cardSlots <= CARD_MEMBER_LIMIT ? [{ id: 'members', caption: text('members'), fields:
        Array.from({ length: cardSlots - 1 }, (_, k) => k + 1).map((slot) => ({ kind: 'toggle' as const, id: `member-${slot}`, label: text('memberSlot', { slot: String(slot) }), on: !suppressed.includes(slot) })),
      }] : []),
    ],
    setField: (id, value) => {
      if (id === 'target' && typeof value === 'string') setTargetBodyId(value)
      else if (id === 'direction' && typeof value === 'string') { const p = PRESETS.find((q) => q.id === value); if (p !== undefined) setDirection(p.v) }
      else if (id === 'spacing' && typeof value === 'number') setSpacingMm(value)
      else if (id === 'count' && typeof value === 'number') setCount(Math.round(value))
      else if (id.startsWith('member-') && typeof value === 'boolean') {
        const slot = Number(id.slice('member-'.length))
        if (Number.isInteger(slot) && suppressed.includes(slot) === value) toggleSlot(slot)
      }
    },
    apply: handleApply,
    cancel: onClose,
  })

  const row = { display: 'flex', alignItems: 'center', gap: 8 } as const
  const caption = { width: 70, color: 'var(--text-muted)' } as const
  const note = { color: 'var(--text-muted)', fontSize: 'var(--font-size-sm)' } as const
  const danger = { color: 'var(--text-danger)', fontSize: 'var(--font-size-sm)' } as const
  const slotCount = Number.isInteger(count) && count >= 2 && count <= 1000 ? count : 0
  const active = new Set(activePatternSlots(slotCount, suppressed))
  const targetLabel = targetOptions.find((o) => o.id === targetBodyId)?.label ?? ''

  return (
    <DialogShell
      title={editing ? text('editTitle') : text('title')}
      onApply={handleApply}
      onCancel={onClose}
      applyDisabled={invalid}
      allowViewportInteraction
      floatingPalette
    >
      <div data-testid="feature-pattern-dialog" className={styles.pattern}>
        <div style={row}>
          <span style={caption}>{text('seed')}</span>
          <span data-testid="feature-pattern-seed" className={styles.fill}>{!validSeed ? cutText('noSeed') : seedLabel}</span>
        </div>
        <label style={row} ref={selectControlHook('feature-pattern-target', styles.fullWidth)}>
          <span style={caption}>{text('target')}</span>
          <span className={styles.fill}>
            <Select ariaLabel={text('target')} value={targetBodyId} onChange={setTargetBodyId}
              options={targetOptions.map(o => ({ value: o.id, label: o.label }))} />
          </span>
        </label>
        <label style={row} ref={distributionControlHook}>
          <span style={caption}>{circularText('distribution')}</span>
          <Select<'linear' | 'circular'> ariaLabel={circularText('distribution')} value={kind} onChange={setKind}
            options={[{ value: 'linear', label: circularText('linear') }, { value: 'circular', label: circularText('circular') }]} />
        </label>
        {kind === 'linear' ? <>
        <div style={row}>
          <span style={caption}>{text('direction')}</span>
          <span role="radiogroup" aria-label={text('direction')} data-testid="feature-pattern-dir" className={styles.presets}>
            {PRESETS.map((p) => {
              const on = direction.x === p.v.x && direction.y === p.v.y && direction.z === p.v.z
              return (
                <Button native
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                 emphasis={on ? 'primary' : 'ghost'}
                  onClick={() => setDirection(p.v)}
                >
                  {p.label}
                </Button>
              )
            })}
          </span>
        </div>
        <div style={row}>
          <span style={caption} />
          {(['x', 'y', 'z'] as const).map((axis) => (
            <span key={axis} data-testid={`feature-pattern-dir-${axis}`} className={styles.fill}>
              <NumericInput value={direction[axis]} onChange={(v) => setDirection((d) => ({ ...d, [axis]: v }))} ariaLabel={axis.toUpperCase()} className={styles.fullWidth} />
            </span>
          ))}
        </div>
        <label style={row}>
          <span style={caption}>{text('spacing')}</span>
          <span data-testid="feature-pattern-spacing" className={styles.fill}>
            <NumericInput value={spacingMm} onChange={setSpacingMm} className={styles.fullWidth} />
          </span>
        </label>
        </> : <>
          {([{ key: 'origin', value: axisOrigin, set: setAxisOrigin, label: circularText('axisOrigin') },
            { key: 'axis', value: axisDirection, set: setAxisDirection, label: circularText('axisDirection') }]).map((field) => (
            <div style={row} key={field.key}>
              <span style={caption}>{field.label}</span>
              {(['x', 'y', 'z'] as const).map((axis) => (
                <span key={axis} data-testid={`feature-pattern-${field.key}-${axis}`} className={styles.vectorField}>
                  <NumericInput value={field.value[axis]} onChange={(v) => field.set((prior) => ({ ...prior, [axis]: v }))} ariaLabel={`${field.label} ${axis.toUpperCase()}`} className={styles.fullWidth} />
                </span>
              ))}
            </div>
          ))}
          <label style={row} ref={extentControlHook}>
            <span style={caption}>{circularText('extent')}</span>
            <Select<'fullCircle' | 'arc'> ariaLabel={circularText('extent')} value={extent} onChange={setExtent}
              options={[{ value: 'fullCircle', label: circularText('fullCircle') }, { value: 'arc', label: circularText('arc') }]} />
          </label>
          <label style={row}>
            <span style={caption}>{circularText('angle')}</span>
            <span data-testid="feature-pattern-angle" className={styles.fill}>
              <NumericInput value={angleDeg} onChange={setAngleDeg} className={styles.fullWidth} />
            </span>
          </label>
          <div style={note}>{circularText('semantics')}</div>
          <div style={note}>{circularText('limitations')}</div>
        </>}
        <label style={row}>
          <span style={caption}>{text('count')}</span>
          <span data-testid="feature-pattern-count" className={styles.fill}>
            <NumericInput value={count} onChange={setCount} min={2} step={1} className={styles.fullWidth} />
          </span>
        </label>
        <div style={{ ...row, alignItems: 'flex-start' }}>
          <span style={caption}>{text('members')}</span>
          <div data-testid="feature-pattern-members" className={styles.members}>
            <span style={note}>{text('seedSlot')}</span>
            {Array.from({ length: Math.max(0, slotCount - 1) }, (_, k) => k + 1).map((slot) => {
              const at = seed !== undefined && validation.ok ? featurePatternMemberPoint(seed.point, validation.value.distribution, slot) : undefined
              return (
                <div key={slot} style={row} data-testid={`feature-pattern-member-${slot}`} data-active={active.has(slot)}>
                  <Toggle label="" ariaLabel={text('suppress')} inputTestId={`feature-pattern-suppress-${slot}`} inputId={`feature-pattern-suppress-${slot}`}
                    on={suppressed.includes(slot)} onChange={() => toggleSlot(slot)} />
                  <label htmlFor={`feature-pattern-suppress-${slot}`}>{at === undefined ? text('memberSlot', { slot: String(slot) }) : text('memberSlotAt', { slot: String(slot), x: fmt(at.x), y: fmt(at.y), z: fmt(at.z) })}</label>
                </div>
              )
            })}
          </div>
        </div>
        {validSeed && targetOptions.length === 0 && <div data-testid="feature-pattern-no-target" style={note}>{text('noTarget', { seed: seedLabel })}</div>}
        {circularError !== undefined && <div data-testid="feature-pattern-circular-problem" style={danger}>{circularError}</div>}
        {kind === 'linear' && problem !== undefined && <div data-testid="feature-pattern-problem" style={danger}>{text(problem)}</div>}
        {preview !== undefined && preview.kind !== 'idle' && (
          <div data-testid="feature-pattern-preview-status" data-state={preview.kind} style={preview.kind === 'failed' ? danger : note}>
            {preview.kind === 'building'
              ? text('previewBuilding')
              : preview.kind === 'ready'
                ? (isCut ? cutText('previewReady', { count: active.size, body: targetLabel }) : text('previewReady', { holes: String(active.size), body: targetLabel }))
                : readableInternalIds(preview.message ?? '')}
          </div>
        )}
        {cutRead?.ok === false && <div data-testid="feature-pattern-cut-problem" style={danger}>{cutText('unsupported', { detail: cutRead.detail })}</div>}
        {referenceError !== undefined && <div data-testid="feature-pattern-reference-error" style={danger}>{referenceError}</div>}
        {applyError !== undefined && <div data-testid="feature-pattern-apply-error" style={danger}>{readableInternalIds(applyError)}</div>}
      </div>
    </DialogShell>
  )
}
