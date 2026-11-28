import { splitNumberEntry } from '../../../units/numberEntry'
// In-view handles B7: the pure half of the sketch Move / Rotate / Scale value box
// (TransformValueBox in SketchConfirmOverlay.tsx): which fields an op shows, where the box belongs, and how a typed
// field reads and shows.
import type { TransformChainState } from '../../tools/transformTools'
import { resolveDimInput } from '../../dimExpr'
import type { Units } from '../../../ui/unitFormat'

export type TransformBoxFieldId = 'dx' | 'dy' | 'angleDeg' | 'factor'
export interface TransformBoxField { id: TransformBoxFieldId; labelKey: 'dx' | 'dy' | 'angle' | 'factor'; kind: 'length' | 'angle' | 'number' }

export function transformBoxFields(op: TransformChainState['op']): TransformBoxField[] {
  if (op === 'move') return [{ id: 'dx', labelKey: 'dx', kind: 'length' }, { id: 'dy', labelKey: 'dy', kind: 'length' }]
  if (op === 'rotate') return [{ id: 'angleDeg', labelKey: 'angle', kind: 'angle' }]
  return [{ id: 'factor', labelKey: 'factor', kind: 'number' }]
}

/** Where the box belongs, in sketch mm: the moved base point for Move, the centre or base otherwise. */
export function transformBoxAnchor(chain: TransformChainState): { x: number; y: number } | null {
  if (!chain.base) return null
  return chain.op === 'move' ? { x: chain.base.x + chain.dx, y: chain.base.y + chain.dy } : chain.base
}

/** A typed field value as the chain stores it (mm, degrees, plain factor), or null when it does not parse. */
export function transformBoxValue(kind: TransformBoxField['kind'], raw: string, units: Units): number | null {
  const r = resolveDimInput(splitNumberEntry(raw).text, kind === 'angle', kind === 'number' ? 'mm' : units)
  if (!r.ok) return null
  return kind === 'angle' ? (r.mm * 180) / Math.PI : r.mm
}
