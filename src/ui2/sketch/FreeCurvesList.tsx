// P10-7: the list of curves that can still move, shared by the CAM sketch's definition card and
// the part editor's sketch card. The host passes its own selection and its own select action.
import { resolveMessage } from '../../notices'
import type { MessageKey } from '../../notices/types'
import type { FreeCurve } from './freeCurves'

export function FreeCurvesList({ curves, selectedIds, onSelect }: {
  curves: readonly FreeCurve[]
  selectedIds: readonly string[]
  onSelect: (id: string) => void
}) {
  if (curves.length === 0) return null
  return (
    <div className="ui2-sketch-free" data-testid="sketch-free-curves">
      <span className="ui2-sketch-free-head">{resolveMessage('ui2-sketch.wo3299:freeCurves' as MessageKey, { n: String(curves.length) })}</span>
      {curves.map(c => (
        <button
          key={c.id}
          type="button"
          className="ui2-sketch-free-row"
          data-testid={`sketch-free-curve-${c.id}`}
          aria-pressed={selectedIds.includes(c.id)}
          onClick={() => onSelect(c.id)}
        >{c.label}</button>
      ))}
    </div>
  )
}
