import type { MachineConfig } from '../../types'
import { coolantMCodes, omitAccessoryWords, type OmittedAccessories } from '../gcode/accessoryWords'
import type { PostConfig, PostResult } from './types'

/** A final word-only edit, before binding context. Emitting normally first
 * preserves all motion, dwell, tool-change and program-order decisions. */
export function omitPostedAccessories(
  result: PostResult, config: PostConfig, machine: MachineConfig, options: OmittedAccessories,
): PostResult {
  if (!options.noSpindle && !options.noCoolant) return result
  const codes = coolantMCodes(machine)
  // Prefix counts remap operation spans after deleting accessory-only lines.
  const counts = [0]
  const lines: string[] = []
  for (const line of result.gcode.split('\n')) {
    const edited = omitAccessoryWords(line, options, codes)
    // Keep original empty lines; remove only lines emptied by this edit.
    if (edited === line || edited.trim() !== '') lines.push(edited)
    counts.push(lines.length)
  }
  const omitted = [options.noSpindle ? 'no spindle' : '', options.noCoolant ? 'no coolant' : ''].filter(Boolean)
  const comment = `air cut: ${omitted.join(', ')}`
  const at = lines[0]?.trim() === '%' ? 1 : 0
  const removedCount = counts.length - 1 - lines.length
  lines.splice(at, 0, config.capabilities.comment === 'semicolon' ? `; ${comment}` : `(${comment})`)
  const startLine = (line: number) => counts[line - 1] + 1 + (counts[line - 1] >= at ? 1 : 0)
  const endLine = (line: number) => counts[line] + (counts[line] > at ? 1 : 0)
  return {
    ...result,
    gcode: lines.join('\n'),
    meta: result.meta ? { ...result.meta, lineCount: result.meta.lineCount + 1 - removedCount } : undefined,
    operationSpans: result.operationSpans?.map(span => ({
      ...span, startLine: startLine(span.startLine), endLine: endLine(span.endLine),
    })),
  }
}
