// In-view handles B6: the viewport calls and the typed-value rule behind Setup Move's box
// (MoveValueBox.tsx). The two viewport methods are CNCViewport's getTransformGizmoAnchor and
// moveSelectedPartTo (Architect YES 11-03).
import { getViewport } from '../../store/slices/setup'
import { parseNumberEntry } from '../../lib/units/numberEntry'

type V3 = { x: number; y: number; z: number }
interface MoveViewport {
  getTransformGizmoAnchor?: () => { world: V3; position: V3 } | null
  moveSelectedPartTo?: (pos: V3) => boolean
  worldToScreen?: (x: number, y: number, z?: number) => { x: number; y: number }
}
export const AXES = ['x', 'y', 'z'] as const
export type Axis = typeof AXES[number]

export function moveViewport(): MoveViewport | null {
  return getViewport() as unknown as MoveViewport | null
}

/** The part's position the box shows now, or null when no part gizmo is up. */
export function moveAnchor(): { world: V3; position: V3 } | null {
  return moveViewport()?.getTransformGizmoAnchor?.() ?? null
}

/** The position typed into the box: each axis typed, else the part's own. Null when a typed value
 *  does not read as a length. */
export function typedPosition(current: V3, typed: Partial<Record<Axis, string>>): V3 | null {
  const out = { ...current }
  for (const axis of AXES) {
    const text = typed[axis]
    if (text === undefined) continue
    const parsed = parseNumberEntry('length', text)
    if (!parsed.ok) return null
    out[axis] = parsed.value
  }
  return out
}

