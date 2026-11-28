// WO-3295: Thread mill. The thread size (a preset fills major diameter, pitch and TPI, as the
// dialog's preset list does), the kind, the radial stepover and spring passes, the hand, the
// axial direction (unset shows the direction the operation derives today) and the lead. The
// thread kind, the external thread's reference (top or base), the Z offset and the thread depth
// author the height plan (WO-3388 slice 6): a stored thread re-authors from them on the card.
import { defaultThreadMillParams } from '../../../../kernel/parameterDefaults'
import { THREAD_PRESETS, findThreadPreset } from '../../../cam/threadPresets'
import { resolveThreadMotion } from '../../../cam/threadHelix'
import type { ThreadMillParams } from '../../../cam/types'
import { defineOpSchema, type ParamDecl, type StoredOperation } from '../..'
import {
  DEFAULT_CLEARANCE_ALLOWANCE_MM, choice, clearanceAllowance, clearanceStoredRead, geometrySlot, label, length,
  planeOffset, quantity, toolSlot, minimizeZTravel,
} from './shared'

const recordOf = (v: unknown): Readonly<Record<string, unknown>> => (v !== null && typeof v === 'object' ? v as Record<string, unknown> : {})

/** The preset field is drawn by the card (its choices are the preset list's own names). */
export const THREAD_PRESET_KEY = 'thread.preset'

const params: readonly ParamDecl[] = [
  toolSlot,
  clearanceAllowance,
  geometrySlot(),
  { key: THREAD_PRESET_KEY, type: 'text', default: '', labelKey: label('threadPreset'), group: 'geometry' },
  length('params.majorDiameter', defaultThreadMillParams.majorDiameter, { group: 'geometry', range: { min: 0.5, max: 200 } }),
  length('params.pitch', defaultThreadMillParams.pitch, { group: 'geometry', step: 0.1, range: { min: 0.1, max: 20 } }),
  quantity('count', 'params.tpi', 0, { group: 'geometry', range: { min: 0, max: 80 }, name: 'tpi' }),
  choice('params.threadKind', 'threadKind', ['internal', 'external'], defaultThreadMillParams.threadKind, { group: 'geometry' }),
  choice('params.externalReference', 'threadReference', ['top', 'base'], defaultThreadMillParams.externalReference ?? 'top', {
    group: 'heights', name: 'threadReference', visible: v => v['params.threadKind'] === 'external',
  }),
  planeOffset,
  length('params.threadDepth', defaultThreadMillParams.threadDepth ?? 9, { group: 'heights', step: 0.5, range: { min: 0.01, max: 500 }, name: 'threadDepth' }),
  length('params.radialStepover', defaultThreadMillParams.radialStepover ?? 1, { step: 0.05, range: { min: 0.01 } }),
  quantity('count', 'params.springPasses', defaultThreadMillParams.springPasses, { range: { min: 0 } }),
  choice('params.handedness', 'handedness', ['right', 'left'], defaultThreadMillParams.handedness, { advanced: true }),
  choice('params.axialDirection', 'axialDirection', ['bottom-up', 'top-down'], 'bottom-up', { advanced: true, help: true }),
  choice('params.leadInOut', 'threadLead', ['arc', 'none'], defaultThreadMillParams.leadInOut, { advanced: true, name: 'threadLead' }),
  minimizeZTravel,
]

export const THREAD_MILL_SCHEMA = defineOpSchema({ opType: 'thread_mill', params }, {
  absent: { 'params.clearanceAllowanceMm': DEFAULT_CLEARANCE_ALLOWANCE_MM, 'params.radialStepover': 1, 'params.tpi': 0 },
  storedReads: clearanceStoredRead,
  virtual: {
    [THREAD_PRESET_KEY]: {
      // the dialog's preset list always reads Custom: it fills the size fields, then lets go
      read: () => '',
      write: value => {
        const preset = typeof value === 'string' ? findThreadPreset(value) : undefined
        return preset ? { 'params.majorDiameter': preset.majorDiameter, 'params.pitch': preset.pitch, 'params.tpi': preset.tpi } : {}
      },
    },
    // unset reads as the direction the thread derives today (a right-hand spindle)
    'params.axialDirection': {
      read: (op: StoredOperation) => {
        const p = { ...defaultThreadMillParams, ...recordOf(op.params) } as ThreadMillParams
        return p.axialDirection ?? resolveThreadMotion(p, 1).axialDirection
      },
      write: value => ({ 'params.axialDirection': value }),
    },
  },
  // TPI 0 is no TPI, as the dialog stores it
  linked: (key, value) => key === 'params.tpi' ? { 'params.tpi': typeof value === 'number' && value > 0 ? value : undefined } : {},
  heightAuthoring: ['params.geometryId', 'params.threadKind', 'params.externalReference', 'params.planeOffset', 'params.threadDepth'],
})

/** The dialog's preset list (id and name), for the card's preset picker. */
export const THREAD_PRESET_CHOICES: readonly { readonly id: string; readonly label: string }[] =
  THREAD_PRESETS.map(p => ({ id: p.id, label: p.label }))
