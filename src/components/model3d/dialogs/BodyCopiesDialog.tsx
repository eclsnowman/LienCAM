import { useCommittedDialogSettings } from './committedSettings'
import { Button } from '../../kit'
import { useState } from 'react'
import { useText } from '../../../i18n'
import type { CommandHistory, FeatureDag } from '../../../doc'
import { bodyCopiesCommand, bodyCopiesRemovedIds, parseBodyCopiesPayload } from '../../../doc/features/bodyCopies'
import { featureDisplayName } from '../../../lib/operatorLabels'
import { DialogShell } from './DialogShell'
import { DeleteConfirmDialog } from '../tree/TreeContextMenu'
import { NumericInput } from '../../ui/NumericInput'
import { nextId } from './nextId'
import { usePublishRunningCard, useDialogDrawn } from '../runtime/runningCard'
import { textFor } from '../../../i18n'

const runtimeText = textFor('model-runtime.wo3300')
// the card's direction choices; a typed direction that is none of them shows as itself
const PRESETS = (['x', 'y', 'z'] as const).flatMap(axis => [1, -1].map(sign => ({ id: `${sign > 0 ? '+' : '-'}${axis}`, label: `${sign > 0 ? '+' : '-'}${axis.toUpperCase()}`, v: { x: 0, y: 0, z: 0, [axis]: sign } })))
// the card lists each copy's on/off up to this many; past it the dialog's slot list is the way
const CARD_MEMBER_LIMIT = 24

export interface BodyCopiesDialogProps {
  dag: FeatureDag
  history: CommandHistory
  featureId?: string
  bodyOptions: Array<{ id: string; label: string }>
  onApplied(id: string): void
  onClose(): void
}
export function BodyCopiesDialog({ dag, history, featureId, bodyOptions, onApplied, onClose }: BodyCopiesDialogProps) {
  const text = useText('body-copies.wo3246')
  const { initial, remember } = useCommittedDialogSettings(dag, 'body-copies', featureId !== undefined)
  const existing = featureId ? parseBodyCopiesPayload(dag.getNode(featureId)?.payload ?? {}) : undefined
  const downstream = featureId ? new Set([featureId, ...dag.transitiveConsumersOf(featureId)]) : new Set<string>()
  const options = bodyOptions.filter(o => !downstream.has(o.id))
  const [sourceBodyId, setSource] = useState(existing?.sourceBodyId ?? options[0]?.id ?? '')
  const [direction, setDirection] = useState(initial('direction', existing?.direction.value ?? { x: 1, y: 0, z: 0 }))
  const [spacingMm, setSpacing] = useState(initial('spacingMm', existing?.spacingMm ?? 15))
  const [count, setCount] = useState(initial('count', existing?.count ?? 4))
  const [suppressedSlots, setSuppressed] = useState(existing?.suppressedSlots ?? [])
  const [error, setError] = useState('')
  const [confirmation, setConfirmation] = useState<string[] | null>(null)
  const candidate = parseBodyCopiesPayload({ opType: 'bodyCopies', version: 1, sourceBodyId, direction: { kind: 'vector', value: direction }, spacingMm, count, suppressedSlots, name: existing?.name ?? text('title') })
  const valid = candidate !== undefined && options.some(o => o.id === sourceBodyId) && (!featureId || existing !== undefined)
  const commit = () => {
    if (!candidate || !valid) return
    try {
      const id = featureId ?? nextId(dag, 'F')
      history.execute(bodyCopiesCommand(dag, id, { ...candidate }))
      remember({ direction, spacingMm, count })
      onApplied(id)
      onClose()
    } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
  }
  const apply = () => {
    if (!valid) return
    const removed = featureId ? bodyCopiesRemovedIds(dag, featureId, count) : []
    if (removed.length) setConfirmation(removed)
    else commit()
  }
  // review B-06 (a): under the New UI the feature card stands in for this dialog (no blocking box);
  // the dialog keeps the values and the card's edits are the same edits
  const preset = PRESETS.find(p => p.v.x === direction.x && p.v.y === direction.y && p.v.z === direction.z)
  const slots = Number.isInteger(count) && count >= 2 ? count : 0
  usePublishRunningCard({
    kind: 'body-copies',
    ...(valid ? {} : { applyBlocked: 'body-copies.wo3246:invalid' as const }),
    needsDialog: error !== '',
    sections: [
      { id: 'input', caption: runtimeText('card.input'), fields: [
        { kind: 'select', id: 'source', label: text('source'), value: sourceBodyId, options: options.map(o => ({ value: o.id, label: o.label })) },
      ] },
      { id: 'row', caption: text('direction'), fields: [
        { kind: 'select', id: 'direction', label: text('direction'), value: preset?.id ?? 'custom',
          options: [...PRESETS.map(p => ({ value: p.id, label: p.label })), ...(preset === undefined ? [{ value: 'custom', label: `${direction.x}, ${direction.y}, ${direction.z}` }] : [])] },
        { kind: 'number', id: 'spacing', label: text('cardSpacing'), value: Number.isFinite(spacingMm) ? spacingMm : null, quantity: 'length' },
        { kind: 'number', id: 'count', label: text('cardCount'), value: Number.isFinite(count) ? count : null, quantity: 'count' },
      ] },
      ...(slots >= 2 && slots <= CARD_MEMBER_LIMIT ? [{ id: 'members', caption: text('members'), fields:
        Array.from({ length: slots - 1 }, (_, k) => k + 1).map(slot => ({ kind: 'toggle' as const, id: `member-${slot}`, label: text('memberSlot', { slot: String(slot) }), on: !suppressedSlots.includes(slot) })),
      }] : []),
    ],
    setField: (id, value) => {
      if (id === 'source' && typeof value === 'string') setSource(value)
      else if (id === 'direction' && typeof value === 'string') { const p = PRESETS.find(q => q.id === value); if (p !== undefined) setDirection(p.v) }
      else if (id === 'spacing' && typeof value === 'number') setSpacing(value)
      else if (id === 'count' && typeof value === 'number') setCount(Math.round(value))
      else if (id.startsWith('member-') && typeof value === 'boolean') {
        const slot = Number(id.slice('member-'.length))
        if (Number.isInteger(slot)) setSuppressed(p => value ? p.filter(s => s !== slot) : p.includes(slot) ? p : [...p, slot].sort((a, b) => a - b))
      }
    },
    apply,
    cancel: onClose,
  })
  const drawn = useDialogDrawn('body-copies', error !== '')
  return <>
    {drawn && <DialogShell title={text('title')} onApply={apply} onCancel={onClose} applyDisabled={!valid || confirmation !== null}>
      <div data-testid="body-copies-dialog" style={{ display: 'grid', gap: 12, minWidth: 0 }}>
        <p style={{ color: 'var(--text-muted)', margin: 0 }}>{text('description')}</p>
        <label style={{ display: 'grid', gap: 6 }}>{text('source')} <select data-testid="body-copies-source" value={sourceBodyId} onChange={e => setSource(e.target.value)}>
          {options.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select></label>
        <fieldset style={{ border: '1px solid var(--border-subtle)', margin: 0, padding: 8 }}><legend>{text('direction')}</legend>
          <div style={{ display: 'flex', gap: 6 }}>
            {(['x', 'y', 'z'] as const).map(axis => <label key={axis} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>{axis.toUpperCase()}
              <NumericInput ariaLabel={text('axis', { axis: axis.toUpperCase() })} value={direction[axis]} onChange={v => setDirection(p => ({ ...p, [axis]: v }))} style={{ width: 64 }} />
            </label>)}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6, marginTop: 8 }}>
            {(['x', 'y', 'z'] as const).flatMap(axis => [1, -1].map(sign => <Button native type="button" emphasis="ghost" key={axis + sign} onClick={() => setDirection({ x: 0, y: 0, z: 0, [axis]: sign })}>{sign > 0 ? '+' : '-'}{axis.toUpperCase()}</Button>))}
          </div>
        </fieldset>
        <label style={{ display: 'grid', gap: 6 }}>{text('spacing')} <NumericInput ariaLabel={text('spacing')} value={spacingMm} onChange={setSpacing} /></label>
        <label style={{ display: 'grid', gap: 6 }}>{text('count')} <NumericInput ariaLabel={text('count')} value={count} onChange={setCount} /></label>
        <label style={{ display: 'grid', gap: 6 }}>{text('suppressed')} <input data-testid="body-copies-suppressed" value={suppressedSlots.join(', ')} onChange={e => setSuppressed(e.target.value.trim() ? e.target.value.split(',').map(v => Number(v.trim())) : [])} /></label>
        <small>{text('slots')}</small>
        {!valid && <div role="alert">{text('invalid')}</div>}
        {error && <div role="alert">{error}</div>}
      </div>
    </DialogShell>}
    {confirmation && <DeleteConfirmDialog targetName={text('removedMembers')} consumerNames={confirmation.map(id => featureDisplayName(id, dag.getNode(id)?.payload ?? {}))} onCancel={() => setConfirmation(null)} onConfirm={commit} />}
  </>
}
