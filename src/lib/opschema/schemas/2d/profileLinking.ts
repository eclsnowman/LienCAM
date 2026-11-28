// Register this group on each operation that uses the shared profile entry planner.
// Overlap stays in its existing operation field; the shared renderer owns every control.
import type { ParamDecl } from '../..'
import { choice, help, length, quantity } from './shared'

interface ProfileOverlap {
  key: 'passes.overlapMm' | 'params.overlapMm'
  default: number
  max: number
  visible?: ParamDecl['visible']
}

export function profileLinking(overlap: ProfileOverlap): readonly ParamDecl[] {
  return [
    choice('linking.entryType', 'entry', ['plunge', 'ramp_linear'], 'ramp_linear', {
      group: 'linking', name: 'entryType', help: help('profileEntryType'),
    }),
    quantity('angle', 'linking.rampAngle', 3, {
      group: 'linking', step: 0.5, range: { min: 0.5, max: 30 }, name: 'rampAngle', help: help('profileRampAngle'),
      visible: v => v['linking.entryType'] === 'ramp_linear',
    }),
    { ...length(overlap.key, overlap.default, {
      group: 'linking', range: { min: 0, max: overlap.max }, name: 'overlapMm', help: help('profileOverlap'), visible: overlap.visible,
    }), emptyValue: 0 },
    { ...length('linking.leadInOutSizeMm', null, {
      group: 'linking', step: 0.1, range: { min: 0.001 }, name: 'leadInOutSize', help: help('leadInOutSize'),
    }), placeholderKey: 'ui2-operation-card.wo3295:choice.profileSize.auto' },
    // Keep the existing free-space/authored policy, following the four shared fields.
    choice('params.entryPolicy', 'chamferEntry', ['authored', 'clear_space'], 'clear_space', {
      group: 'linking', name: 'chamferEntry', help: true,
    }),
  ]
}
