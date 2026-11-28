// Owner 2026-11-13: input only; retain every field's existing display policy.
import { parseExpression } from '../../doc/params/parser'
import { evaluate } from '../../doc/params/evaluator'
import { units, type ParseResult, type Quantity } from '.'
import type { ParseOptions } from './types'

export type NumberEntry = ParseResult & { parameter?: string }

/** Assignment is entry syntax, not a formula to keep showing in the box. */
export function splitNumberEntry(text: string): { text: string; parameter?: string } {
  const assignment = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)\s*$/.exec(text)
  return assignment ? { parameter: assignment[1], text: assignment[2] } : { text }
}

/** Normalize a scalar only. Commas in existing expression function calls stay separators. */
export function normalizeEntryScalar(text: string): string {
  const mixed = /^\s*([+-]?)(\d+)\s+(\d+)\s*\/\s*(\d+)(\s*(?:mm|inch|in|"|°|deg|rpm|%|s)?(?:\s*\/\s*min)?\s*)$/i.exec(text)
  if (mixed) {
    const result = evaluate(parseExpression(`${mixed[1] === '-' ? '-' : ''}(${mixed[2]}+${mixed[3]}/${mixed[4]})`).ast, () => ({ ok: false }))
    return result.ok ? `${result.value}${mixed[5]}` : 'NaN'
  }
  return text.replace(/^([\s+-]*\d*),(\d+)(?=\s*(?:mm|inch|in|"|°|deg|rpm|%|s|$))/i, '$1.$2')
}

export function parseNumberEntry(quantity: Quantity, source: string, options?: ParseOptions): NumberEntry {
  const { text, parameter } = splitNumberEntry(source)
  // Keep the units service's existing contract, including unit suffixes and wrong-unit reasons.
  const parse = (value: string) => options === undefined ? units.parse(quantity, value) : units.parse(quantity, value, options)
  let parsed = parse(text)
  if (!parsed.ok) {
    const normalized = normalizeEntryScalar(text)
    parsed = parse(normalized)
    if (!parsed.ok) parsed = parse(normalized.replace(/(\d)\.(\d)/, '$1,$2'))
  }
  return { ...parsed, parameter }
}

/** Save through the part's existing parameter/history/regeneration path, only at commit.
 *  Lazy imports keep ordinary field entry independent of the modeling runtime. */
export async function commitEntryParameter(entry: NumberEntry): Promise<string | null> {
  if (!entry.ok || entry.parameter === undefined) return null
  const [{ LEGACY_MODEL_ITEM_ID }, { useCamStore }, { runModelCommand }, { parameterSetSpec }] = await Promise.all([
    import('../../doc/documentHolder'), import('../../store'), import('../agent/registry'), import('../agent/model/parameterSet'),
  ])
  // Reuse the ordinary model command: validation, Undo, regeneration, dirty tracking and repaint.
  const result = await runModelCommand(new Map([[parameterSetSpec.id, parameterSetSpec]]), parameterSetSpec.id,
    { name: entry.parameter, expression: String(entry.value) },
    { modelItemId: useCamStore.getState().activeModelItemId ?? LEGACY_MODEL_ITEM_ID })
  return result.ok ? null : result.message
}
