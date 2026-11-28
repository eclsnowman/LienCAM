/* P11-1: the one check every operation passes before Generate hands it to an
 * engine. Bad numbers reached the generators unguarded: a NaN stepover
 * surfaced as "maxTraverseIntrusion: move.x1 must be finite, got NaN", an
 * Infinity overlap or a 1e9 stepover ran the toolpath worker out of memory,
 * and a 1e9 pass extension or floor hop froze Generate. Here a value the
 * software cannot use is refused by the operation and field name, in plain
 * words, before any engine runs.
 *
 * What is refused (LIENCAM.md rule 11: only what the software cannot do):
 *   - a tool diameter that is not a number above zero, or beyond MAX_LENGTH_MM;
 *   - any stored number of the operation (parameters, passes, linking,
 *     heights) that is not a finite number;
 *   - a length field beyond MAX_LENGTH_MM or a count field beyond MAX_COUNT
 *     (as the operation's card, or any card showing that field, declares
 *     them): no machine travels that far,
 *     and the engines run out of memory or never finish.
 * Every value a real operation uses is far inside these, so a valid
 * operation generates exactly as before.
 */
import type { Operation, Tool } from '../../types'
import { allSchemas, schemaFor } from '../opschema/schemas'
import type { ParamDecl } from '../opschema'
import { resolveMessage } from '../../notices'
import { textFor } from '../../i18n'

/** 100 m: longer than any machine's travel by two orders of magnitude. */
export const MAX_LENGTH_MM = 100_000
/** More passes, steps or copies than any operation is ever asked for. */
export const MAX_COUNT = 10_000

const CONTAINERS = ['params', 'passes', 'linking', 'heights'] as const

/** Path tails that say nothing on their own; the segment before them is kept too. */
const GENERIC_TAIL = new Set(['offset', 'value', 'version', 'mm'])

/** "heights.heightIntent.clearance.offset" -> "clearance offset"; "linking.floorHopMm" -> "floor hop". */
function spokenPath(path: string): string {
  const parts = path.split('.').slice(1).filter(p => !/^\d+$/.test(p))
  const tail = GENERIC_TAIL.has(parts[parts.length - 1]?.toLowerCase()) ? parts.slice(-2) : parts.slice(-1)
  return tail.join(' ').replace(/Mm$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
}

/**
 * The declaration that names this stored number: the operation's own card
 * first, else any card that shows the same field (a shared heights or linking
 * field), else none.
 */
export function fieldDecl(opType: string, path: string): ParamDecl | undefined {
  const own = schemaFor(opType)?.params.find(p => p.key === path)
  if (own) return own
  for (const schema of allSchemas().values()) {
    const decl = schema.params.find(p => p.key === path)
    if (decl) return decl
  }
  return undefined
}

/** The words a refusal uses for this field: its card label, or the field name spoken plainly. */
export function fieldLabelFor(opType: string, path: string): string {
  const decl = fieldDecl(opType, path)
  return decl ? resolveMessage(decl.labelKey) : spokenPath(path)
}

/** Every number stored on the operation's records, with its path. */
function storedNumbers(op: Operation): Array<{ path: string; value: number }> {
  const out: Array<{ path: string; value: number }> = []
  const walk = (value: unknown, path: string, depth: number) => {
    if (typeof value === 'number') { out.push({ path, value }); return }
    if (depth > 3 || value === null || typeof value !== 'object') return
    if (Array.isArray(value)) { value.forEach((item, i) => walk(item, `${path}.${i}`, depth + 1)); return }
    for (const [key, item] of Object.entries(value)) walk(item, `${path}.${key}`, depth + 1)
  }
  for (const container of CONTAINERS) walk((op as unknown as Record<string, unknown>)[container], container, 0)
  return out
}

/** Why Generate cannot run this operation with these numbers, or undefined. */
export function operationInputRefusal(op: Operation, tool: Pick<Tool, 'name' | 'diameter'>): string | undefined {
  const say = textFor('hostile-input.p11-1')
  if (!(typeof tool.diameter === 'number' && Number.isFinite(tool.diameter))) {
    return say('toolDiameterMissing', { operation: op.name, tool: tool.name })
  }
  if (tool.diameter <= 0) {
    return say('toolDiameterInvalid', { operation: op.name, tool: tool.name, value: tool.diameter })
  }
  if (tool.diameter > MAX_LENGTH_MM) {
    // A 1e9 mm tool froze Contour and ran Adaptive out of memory ("Invalid array length").
    return say('toolDiameterTooLarge', { operation: op.name, tool: tool.name, value: tool.diameter, limit: MAX_LENGTH_MM })
  }
  for (const { path, value } of storedNumbers(op)) {
    const decl = fieldDecl(op.type, path)
    const field = fieldLabelFor(op.type, path)
    if (!Number.isFinite(value)) return say('operationNotNumber', { operation: op.name, field })
    const count = decl?.type === 'integer' || decl?.quantity === 'count'
    if (count && Math.abs(value) > MAX_COUNT) {
      return say('operationCountTooLarge', { operation: op.name, field, value, limit: MAX_COUNT })
    }
    if (decl?.quantity === 'length' && Math.abs(value) > MAX_LENGTH_MM) {
      return say('operationLengthTooLarge', { operation: op.name, field, value, limit: MAX_LENGTH_MM })
    }
  }
  return undefined
}
