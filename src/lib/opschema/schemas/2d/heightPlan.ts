// WO-3388 step 2: the New Operation window's height authoring on the card. The window keeps one
// height draft per type (Contour's Target End, Drill and Bore's depth policy, Face's finished
// face) and builds the operation's Smart Height formula from it. On the card that draft is
// `heightPlan` on a new operation's draft (the store builds the formula from it on Create), and
// on a stored operation it is read back from the stored formula through the same
// <type>SmartHeightDraftFromIntent the window uses to open an operation for editing. An edit
// writes the whole plan, so the store can re-author the formula from it; the plan itself is never
// stored on an operation.
import { validatePersistedSmartHeightState } from '../../../cam/smartHeights'
import type { OperationHeightIntentV2 } from '../../../cam/smartHeights/types'
import type { ParamValue, StoredOperation, VirtualParam } from '../..'

/** The draft field that carries the plan, and the prefix of its parameter keys. */
export const HEIGHT_PLAN = 'heightPlan'
/** The plan's mode before the person picks one: the window's starting policy for the type. */
export const AUTO_MODE = 'auto'

export type HeightPlan = Readonly<Record<string, ParamValue>>
type FromIntent = (intent: OperationHeightIntentV2) => HeightPlan

const recordOf = (v: unknown): Readonly<Record<string, unknown>> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}

/** A stored operation's valid Smart Height v2 formula, or undefined. */
export function storedHeightIntent(op: StoredOperation): OperationHeightIntentV2 | undefined {
  if (op.smartHeight === undefined) return undefined
  const validated = validatePersistedSmartHeightState(op.smartHeight as never)
  return validated.ok && validated.state.kind === 'smart_v2' ? validated.state.intent : undefined
}

const FROM_INTENT = new Map<string, FromIntent>()

/** Registers how a type's plan is read back from its stored formula (the window's own reader). */
export function registerHeightPlan(opType: string, fromIntent: FromIntent): void {
  FROM_INTENT.set(opType, fromIntent)
}

/** The plan an operation is cut to: the draft's own, else the one its stored formula carries,
 *  else none (the starting policy). */
export function currentHeightPlan(op: StoredOperation): HeightPlan {
  const own = recordOf(op[HEIGHT_PLAN])
  if (Object.keys(own).length > 0) return own as HeightPlan
  const read = FROM_INTENT.get(String(op.type ?? ''))
  const intent = read ? storedHeightIntent(op) : undefined
  if (!read || !intent || intent.policy.operationType !== op.type) return {}
  try { return read(intent) } catch { return {} }
}

/** The plan field `field` as a card parameter: read from the plan (or `fallback`), and written as
 *  the whole plan with it changed. `seed` gives the other fields a mode change starts from (the
 *  window's explicit plane starts at the plane in effect). */
export function planParam(field: string, fallback: (op: StoredOperation) => ParamValue, seed?: (value: ParamValue, op: StoredOperation, plan: HeightPlan) => Readonly<Record<string, ParamValue | undefined>>): VirtualParam {
  return {
    read: op => currentHeightPlan(op)[field] ?? fallback(op),
    write: (value, op) => {
      const plan = currentHeightPlan(op)
      const seeded = Object.fromEntries(Object.entries(seed?.(value, op, plan) ?? {}).filter(([, v]) => v !== undefined))
      return { [HEIGHT_PLAN]: { ...plan, ...seeded, [field]: value } }
    },
  }
}

/** The Bottom row a stored or new operation shows, for an explicit plane that has none yet. */
export const bottomOf = (op: StoredOperation): number => {
  const z = recordOf(op.heights).bottomHeight
  return typeof z === 'number' && Number.isFinite(z) ? z : -5
}
export const topOf = (op: StoredOperation): number => {
  const z = recordOf(op.heights).topHeight
  return typeof z === 'number' && Number.isFinite(z) ? z : 0
}

/** True for a parameter key that edits the plan. */
export const isHeightPlanKey = (key: string): boolean => key === HEIGHT_PLAN || key.startsWith(`${HEIGHT_PLAN}.`)
