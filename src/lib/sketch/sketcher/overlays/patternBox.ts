import { splitNumberEntry } from '../../../units/numberEntry'
// In-view handles B10: the pure half of the sketch pattern value box (PatternValueBox in
// SketchConfirmOverlay.tsx). Once a linear pattern's step or a circular pattern's centre is placed,
// a box beside the ghost copies shows the same values as the bottom confirm overlay: the count, and
// a circular pattern's step angle. This file says which fields show, where the box belongs, and how
// a typed field reads.
import type { Vec2 } from '../../types'
import {
  patternPathClosed, patternPathLength, patternPathPointAt,
  type CircularPatternChainState, type LinearPatternChainState, type PathPatternChainState,
} from '../../tools/patternTools'
import { resolveCountToInteger, resolveDimInput } from '../../dimExpr'

export type PatternBoxFieldId = 'count' | 'stepDeg' | 'spacing'
export interface PatternBoxField { id: PatternBoxFieldId; labelKey: 'count' | 'step' | 'spacing'; kind: 'count' | 'angle' | 'length' }
type PatternChain = LinearPatternChainState | CircularPatternChainState | PathPatternChainState

/** The fields the box shows, or null while the placement clicks are not done. */
export function patternBoxFields(chain: PatternChain | null | undefined): PatternBoxField[] | null {
  if (chain?.kind === 'linpat' && chain.confirmed && chain.anchor !== null && chain.vector !== null) {
    return [{ id: 'count', labelKey: 'count', kind: 'count' }]
  }
  if (chain?.kind === 'circpat' && chain.confirmed && chain.center !== null) {
    return [{ id: 'count', labelKey: 'count', kind: 'count' }, { id: 'stepDeg', labelKey: 'step', kind: 'angle' }]
  }
  // G8 (edit-in-view audit): a path pattern once its path is picked: the count, plus the spacing
  // when the spacing is fixed (equal spacing is set by the count alone)
  if (chain?.kind === 'pathpat' && chain.confirmed && chain.path !== null) {
    return chain.spacingMode === 'fixed'
      ? [{ id: 'count', labelKey: 'count', kind: 'count' }, { id: 'spacing', labelKey: 'spacing', kind: 'length' }]
      : [{ id: 'count', labelKey: 'count', kind: 'count' }]
  }
  return null
}

/** Where the box belongs, in sketch mm: a linear pattern's LAST copy (its anchor moved by
 *  count-1 steps, so the box follows the row as the count changes); a circular pattern's centre;
 *  a path pattern's last copy on its path (the same arc-length spacing the copies use). */
export function patternBoxAnchor(chain: PatternChain, linearCount: number): Vec2 | null {
  if (chain.kind === 'linpat') {
    if (chain.anchor === null || chain.vector === null) return null
    const k = Math.max(1, Math.round(linearCount) - 1)
    return { x: chain.anchor.x + chain.vector.x * k, y: chain.anchor.y + chain.vector.y * k }
  }
  if (chain.kind === 'pathpat') {
    if (chain.path === null) return null
    const n = Math.max(2, Math.round(chain.count))
    const k = n - 1
    const L = patternPathLength(chain.path)
    const s = chain.spacingMode === 'fixed' ? k * chain.fixedSpacing
      : patternPathClosed(chain.path) ? (k * L) / n : L
    return patternPathPointAt(chain.path, s).at
  }
  return chain.center
}

/** A typed field as the store keeps it (a whole count of at least 2; the step in degrees; a
 *  spacing in mm, typed in the display units), or null when it does not parse. Counts take the
 *  same "=..." arithmetic as the bottom overlay. */
export function patternBoxValue(kind: PatternBoxField['kind'], raw: string, units: 'mm' | 'inch' = 'mm'): number | null {
  if (kind === 'count') {
    const text = splitNumberEntry(raw).text.trim()
    if (text.startsWith('=')) {
      const r = resolveCountToInteger(text, 2)
      return r.ok ? r.count : null
    }
    if (!/^\d+$/.test(text)) return null
    const n = Number(text)
    return n >= 2 ? n : null
  }
  if (kind === 'length') {
    const r = resolveDimInput(splitNumberEntry(raw).text, false, units)
    return r.ok && r.mm > 0 ? r.mm : null
  }
  const r = resolveDimInput(splitNumberEntry(raw).text, true, 'mm')
  return r.ok ? (r.mm * 180) / Math.PI : null
}
