import type { FeatureDag } from '../../../doc'
import { useCommittedDialogSettings } from './committedSettings'
// WO-2222 (Construct: Axis): the Axis property palette. The page owns the viewport pick (the pick
// filter follows the Type chosen here) and hands back what the pick made; this palette names it,
// flips it and applies it. Backdropless, like the construction planes, so the model stays clickable.

import { useText, textFor } from '../../../i18n'
const workbenchText = textFor('sketch-and-model-workbench')
import { useEffect, useState } from 'react'
import type { AxisDefinitionKind } from '../../../sketch3d'
import { DialogShell } from './DialogShell'
import { Toggle } from '../../kit'
import type { MessageKey } from '../../../notices/types'
import { usePublishRunningCard } from '../runtime/runningCard'
const runtimeText = textFor('model-runtime.wo3300')

export interface AxisDialogValue {
  kind: AxisDefinitionKind
  name: string
  flip: boolean
}

export const AXIS_TYPE_WORDS: Record<AxisDefinitionKind, string> = {
  get cylinder() { return workbenchText('AxisDialog.throughACylinderOrHole') },
  get edge() { return workbenchText('AxisDialog.alongAnEdge') },
  get 'two-points'() { return workbenchText('AxisDialog.throughTwoPoints') },
}

const PICK_HINTS: Record<AxisDefinitionKind, string> = {
  get cylinder() { return workbenchText('AxisDialog.clickACylinderHoleOrRoundFaceInThe') },
  get edge() { return workbenchText('AxisDialog.clickAStraightEdgeInTheViewportARound') },
  get 'two-points'() { return workbenchText('AxisDialog.clickTwoVerticesInTheViewportFirstThenSecond') },
}

export interface AxisDialogProps {
  settingsScope?: FeatureDag
  mode: 'create' | 'edit'
  kind: AxisDefinitionKind
  initialName: string
  initialFlip: boolean
  /** what the current pick makes, in the operator's words; null before the first pick */
  picked: string | null
  /** two points: the first vertex is in, waiting for the second */
  waitingForSecondPoint?: boolean
  onKindChange?(kind: AxisDefinitionKind): void
  onValueChange?(value: AxisDialogValue): void
  onApply(value: AxisDialogValue): Promise<string | undefined>
  onClose(): void
}

export function AxisDialog(props: AxisDialogProps) {
  const workbenchText = useText('sketch-and-model-workbench')
  const { initial, remember } = useCommittedDialogSettings(props.settingsScope, 'axis', props.mode === 'edit')
  const [name, setName] = useState(props.initialName)
  const [flip, setFlip] = useState(initial('flip', props.initialFlip))
  const [error, setError] = useState<string | null>(null)
  const [applying, setApplying] = useState(false)
  const { onValueChange, kind } = props

  useEffect(() => {
    onValueChange?.({ kind, name: name.trim(), flip })
  }, [onValueChange, kind, name, flip])

  const localError = props.picked === null
    ? (props.waitingForSecondPoint === true ? workbenchText('AxisDialog.pickTheSecondPoint') : workbenchText('AxisDialog.pickInTheViewport'))
    : name.trim().length === 0
      ? workbenchText('AxisDialog.enterAnAxisName')
      : null
  const applyDisabled = localError !== null || applying

  const apply = async (): Promise<void> => {
    if (applyDisabled) return
    setApplying(true)
    setError(null)
    try {
      const refusal = await props.onApply({ kind, name: name.trim(), flip })
      if (refusal !== undefined) setError(refusal)
      else { remember({ axisType: props.kind, flip }); props.onClose() }
    } finally {
      setApplying(false)
    }
  }

  // WO-3300: the same values and edits for the New UI's feature card (this palette stays their owner)
  const waiting = props.picked === null
  usePublishRunningCard({
    kind: 'axis',
    applyBlocked: (waiting
      ? (props.waitingForSecondPoint === true ? 'sketch-and-model-workbench:AxisDialog.pickTheSecondPoint' : 'sketch-and-model-workbench:AxisDialog.pickInTheViewport')
      : name.trim().length === 0 ? 'sketch-and-model-workbench:AxisDialog.enterAnAxisName' : undefined) satisfies MessageKey | undefined,
    prompt: props.mode === 'create' && waiting
      ? (props.waitingForSecondPoint === true ? workbenchText('AxisDialog.firstPointPickedNowTheSecond') : PICK_HINTS[kind])
      : undefined,
    needsDialog: error !== null,
    sections: [
      {
        id: 'input', caption: runtimeText('card.input'), fields: [
          ...(props.mode === 'create'
            ? [{ kind: 'select' as const, id: 'type', label: workbenchText('AxisDialog.type'), value: kind,
              options: (Object.keys(AXIS_TYPE_WORDS) as AxisDefinitionKind[]).map((k) => ({ value: k, label: AXIS_TYPE_WORDS[k] })) }]
            : []),
          { kind: 'reference', id: 'pick', label: AXIS_TYPE_WORDS[kind], value: props.picked, active: props.mode === 'create' && waiting,
            placeholder: props.waitingForSecondPoint === true ? workbenchText('AxisDialog.firstPointPickedNowTheSecond') : workbenchText('AxisDialog.nothingPickedYet') },
        ],
      },
      { id: 'options', caption: runtimeText('card.options'), fields: [{ kind: 'toggle', id: 'flip', label: workbenchText('AxisDialog.flipDirection'), on: flip }] },
    ],
    setField: (id, value) => {
      if (id === 'type' && typeof value === 'string' && value in AXIS_TYPE_WORDS) props.onKindChange?.(value as AxisDefinitionKind)
      else if (id === 'flip') setFlip(value === true)
    },
    apply: () => { void apply() },
    cancel: props.onClose,
  })

  return (
    <DialogShell
      title={props.mode === 'create' ? workbenchText('AxisDialog.axis') : workbenchText('AxisDialog.editAxis')}
      onApply={() => { void apply() }}
      onCancel={props.onClose}
      applyDisabled={applyDisabled}
      floatingPalette
      backdropless
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }} data-testid="axis-dialog">
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ color: 'var(--text-muted)', fontSize: 'var(--font-size-sm)' }}>{workbenchText('AxisDialog.type')}</span>
          {props.mode === 'create'
            ? (
              <select
                data-testid="axis-type"
                value={kind}
                onChange={(event) => props.onKindChange?.(event.target.value as AxisDefinitionKind)}
              >
                {(Object.keys(AXIS_TYPE_WORDS) as AxisDefinitionKind[]).map((k) => <option key={k} value={k}>{AXIS_TYPE_WORDS[k]}</option>)}
              </select>
            )
            : <span data-testid="axis-type-name">{AXIS_TYPE_WORDS[kind]}</span>}
        </label>
        {props.mode === 'create' && (
          <div data-testid="axis-pick-hint" style={{ color: 'var(--text-muted)', fontSize: 'var(--font-size-sm)' }}>
            {PICK_HINTS[kind]}
          </div>
        )}
        <div data-testid="axis-picked" style={{ fontSize: 'var(--font-size-sm)', color: props.picked === null ? 'var(--text-muted)' : 'var(--text-accent)' }}>
          {props.picked === null
            ? (props.waitingForSecondPoint === true ? workbenchText('AxisDialog.firstPointPickedNowTheSecond') : workbenchText('AxisDialog.nothingPickedYet'))
            : workbenchText('AxisDialog.axis2', { picked: String(props.picked) })}
        </div>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ color: 'var(--text-muted)', fontSize: 'var(--font-size-sm)' }}>{workbenchText('AxisDialog.name')}</span>
          <input data-testid="axis-name" value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <Toggle inputTestId="axis-flip" ariaLabel={workbenchText('AxisDialog.flipDirection')} label={workbenchText('AxisDialog.flipDirection')}
          on={flip} onChange={setFlip} />
        {(localError ?? error) !== null && (
          <div data-testid="axis-error" style={{ color: error !== null ? 'var(--text-danger)' : 'var(--text-muted)' }}>{error ?? localError}</div>
        )}
      </div>
    </DialogShell>
  )
}
