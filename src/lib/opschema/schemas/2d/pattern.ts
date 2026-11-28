// WO-3295: Pattern (decorative pattern from a stored spec). It had no editor before; the card
// edits the parts of the spec the schema can describe: the preset of a one-curve spec, a fixed
// depth, the anchor and the clip. A spec with expression curves, transforms or a depth expression
// shows those fields empty and keeps them as stored (the handover lists it).
import { defaultPatternParams } from '../../../../kernel/parameterDefaults'
import type { PatternCurve, PatternSpec } from '../../../cam/pattern2d/types'
import { defineOpSchema, type ParamDecl, type ParamValue, type StoredOperation } from '../..'
import { choice, geometrySlot, label, length, toolSlot } from './shared'

export const PATTERN_PRESETS = ['rose-spiral', 'sine-raster', 'epitrochoid', 'line-moire'] as const
export const PATTERN_PRESET_KEY = 'pattern.preset'
export const PATTERN_DEPTH_KEY = 'pattern.depth'
export const PATTERN_ANCHOR_KEY = 'pattern.anchor'
export const PATTERN_CLIP_KEY = 'pattern.clip'

const recordOf = (v: unknown): Readonly<Record<string, unknown>> => (v !== null && typeof v === 'object' ? v as Record<string, unknown> : {})
const specOf = (op: StoredOperation): Partial<PatternSpec> => recordOf(recordOf(op.params).spec ?? defaultPatternParams.spec) as Partial<PatternSpec>
const onlyPreset = (spec: Partial<PatternSpec>): Extract<PatternCurve, { kind: 'preset' }> | undefined => {
  const curves = Array.isArray(spec.curves) ? spec.curves : []
  return curves.length === 1 && curves[0]?.kind === 'preset' ? curves[0] : undefined
}
const withSpec = (op: StoredOperation, change: Partial<PatternSpec>) => ({ 'params.spec': { ...specOf(op), ...change } })

const params: readonly ParamDecl[] = [
  toolSlot,
  { ...geometrySlot(), labelKey: label('patternRegion') },
  choice(PATTERN_PRESET_KEY, 'patternPreset', PATTERN_PRESETS, 'rose-spiral', { name: 'patternPreset', help: true }),
  length(PATTERN_DEPTH_KEY, 0.15, { group: 'heights', step: 0.05, range: { min: 0, minExclusive: true }, name: 'patternDepth', help: true }),
  choice(PATTERN_ANCHOR_KEY, 'patternAnchor', ['wcs-origin', 'region-centroid'], 'wcs-origin', { group: 'geometry', name: 'patternAnchor' }),
  choice(PATTERN_CLIP_KEY, 'patternClip', ['none', 'region'], 'none', { group: 'geometry', name: 'patternClip', help: true }),
]

export const PATTERN_SCHEMA = defineOpSchema({ opType: 'pattern', params }, {
  virtual: {
    [PATTERN_PRESET_KEY]: {
      read: op => onlyPreset(specOf(op))?.name ?? '',
      // a new preset starts from its own defaults (an empty params record), as the command layer seeds it
      write: (value, op) => withSpec(op, { curves: [{ kind: 'preset', name: value as Extract<PatternCurve, { kind: 'preset' }>['name'], params: {} }] }),
    },
    [PATTERN_DEPTH_KEY]: {
      read: op => { const d = specOf(op).depth; return typeof d === 'number' ? d : null },
      write: (value, op) => withSpec(op, { depth: value as number }),
    },
    [PATTERN_ANCHOR_KEY]: {
      read: op => { const a = specOf(op).anchor; return typeof a === 'string' ? a : '' },
      write: (value, op) => withSpec(op, { anchor: value as PatternSpec['anchor'] }),
    },
    [PATTERN_CLIP_KEY]: {
      read: op => specOf(op).clip ?? 'none',
      write: (value: ParamValue, op) => withSpec(op, { clip: value as PatternSpec['clip'] }),
    },
  },
})
