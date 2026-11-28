// In-view handles B14 (audit #8): Resize hole's new diameter as an arrow across the hole. The anchored
// entry beside the hole stays the typed value (the arrow draws no box of its own); a drag writes the
// same draft the entry edits, so the entry, its preview and Apply follow it. Published as a running
// card of its own kind: the Model port's feature card takes only the open tool dialog's card.
import type { ReactElement } from 'react'
import { useMemo } from 'react'
import { resizeHoleHandleSpecs } from '../../inview/handleSpec'
import { usePublishRunningCard } from '../runningCard'

export interface ResizeHoleHandleProps {
  readonly label: string
  readonly featureKey: string
  readonly anchorPoint: { readonly x: number; readonly y: number; readonly z: number }
  readonly currentDiameter: number
  readonly draft: string
  onDraftChange(draft: string): void
  onApply(draft: string): void
  onCancel(): void
}

/** The draft as the arrow shows it: a number the entry holds, else the hole's diameter now. */
function shownDiameter(draft: string, current: number): number {
  const n = Number(draft.trim())
  return draft.trim() !== '' && Number.isFinite(n) && n > 0 ? n : current
}

export function ResizeHoleHandle(p: ResizeHoleHandleProps): ReactElement | null {
  const diameter = shownDiameter(p.draft, p.currentDiameter)
  const { x, y, z } = p.anchorPoint
  const handles = useMemo(() => resizeHoleHandleSpecs({ label: p.label, featureKey: p.featureKey, anchorPoint: { x, y, z }, diameter }),
    [p.label, p.featureKey, x, y, z, diameter])
  usePublishRunningCard({
    kind: 'resize-hole-entry',
    sections: [],
    handles,
    // the entry's draft is text: a drag writes the value as the entry would show it (to 3 places)
    setField: (id, value) => { if (id === 'newDiameter' && typeof value === 'number' && Number.isFinite(value) && value > 0) p.onDraftChange(String(Math.round(value * 1000) / 1000)) },
    apply: () => p.onApply(p.draft),
    cancel: p.onCancel,
  })
  return null
}
