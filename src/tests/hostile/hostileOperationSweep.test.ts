// P11-1: every operation in the registry, every number it stores, fed the
// values an operator (or a damaged project file) can put there: NaN,
// Infinity, a huge number, a negative and zero. Before this sweep those
// values reached the engines unguarded and came back as "link contract:
// finite endpoints are required", "Aborted(). Build with -sASSERTIONS",
// "maxTraverseIntrusion: move.x1 must be finite, got NaN", a frozen
// Generate or a toolpath worker out of memory.
//
// The list of operations is operationTypes, and the list of fields is every
// number the operation stores, so a new operation or a new field is swept
// without touching this file. Generate's own path through the store is
// covered for the 2.5D families in hostileOperationGenerate.test.ts.
import { describe, expect, it } from 'vitest'
import { operationTypes } from '../../kernel/registry'
import { createOperation } from '../../kernel/headless'
import { MAX_COUNT, MAX_LENGTH_MM, fieldDecl, fieldLabelFor, operationInputRefusal } from '../../lib/cam/operationInputRefusal'
import type { Operation } from '../../types'

const TOOL = { name: '6 mm flat', diameter: 6 }
/** Program-error words an operator must never read in a refusal. */
const RAW = /\b(NaN|undefined|null|contract|Aborted|ASSERTIONS|must be finite|got NaN|TypeError|RangeError)\b|\b[a-z]+[A-Z]\w*\b|\bparams\.|\bpasses\.|\blinking\.|\bheights\./

function numberPaths(op: Operation): string[] {
  const out: string[] = []
  const walk = (v: unknown, path: string, depth: number) => {
    if (typeof v === 'number') { out.push(path); return }
    if (depth > 3 || v === null || typeof v !== 'object') return
    for (const [k, item] of Object.entries(v)) walk(item, `${path}.${k}`, depth + 1)
  }
  for (const c of ['params', 'passes', 'linking', 'heights'] as const) walk(op[c], c, 0)
  return out
}

function withValue(op: Operation, path: string, value: number): Operation {
  const copy = structuredClone(op)
  const keys = path.split('.')
  let at = copy as unknown as Record<string, unknown>
  for (const k of keys.slice(0, -1)) at = at[k] as Record<string, unknown>
  at[keys[keys.length - 1]] = value
  return copy
}

function plain(message: string | undefined, opName: string): void {
  expect(message).toBeDefined()
  expect(message).toContain(`"${opName}"`)
  // The field's own words come from the schema label; strip them so a label
  // such as "Stepover" is not mistaken for a program word.
  expect(message!.replace(/"[^"]*"/g, '')).not.toMatch(RAW)
}

describe.each(operationTypes.map(type => [type]))('P11-1 operation %s', (type) => {
  const op = createOperation(type, { id: `op-${type}`, name: `Sweep ${type}`, toolId: 't1' })
  const paths = numberPaths(op)

  it('as created, with a real tool, is not refused', () => {
    expect(paths.length).toBeGreaterThan(0)
    expect(operationInputRefusal(op, TOOL)).toBeUndefined()
  })

  it.each([[NaN], [Infinity], [-Infinity], [0], [-1], [1e9], [undefined as unknown as number]])('tool diameter %s is refused in plain words', (d) => {
    const message = operationInputRefusal(op, { name: TOOL.name, diameter: d })
    plain(message, op.name)
    expect(message).toContain(`"${TOOL.name}"`)
  })

  it.each(paths.map(p => [p]))('%s: NaN and Infinity are refused, naming the field', (path) => {
    for (const v of [NaN, Infinity, -Infinity]) {
      const message = operationInputRefusal(withValue(op, path, v), TOOL)
      plain(message, op.name)
      expect(message).toContain(fieldLabelFor(type, path))
    }
  })

  it.each(paths.map(p => [p]))('%s: a huge length or count is refused; ordinary numbers are not', (path) => {
    const decl = fieldDecl(type, path)
    const isCount = decl?.type === 'integer' || decl?.quantity === 'count'
    const isLength = decl?.quantity === 'length'
    for (const v of [1e9, -1e9]) {
      const message = operationInputRefusal(withValue(op, path, v), TOOL)
      if (isCount || isLength) {
        plain(message, op.name)
        expect(message).toContain(String(isCount ? MAX_COUNT : MAX_LENGTH_MM))
      } else {
        expect(message).toBeUndefined()
      }
    }
    // Rule 11: the gate refuses only what no machine can run. Negative, zero
    // and every value up to the limit stay the engine's (and the field's own
    // range check's) to judge.
    for (const v of [-1, 0, 1, isCount ? MAX_COUNT : MAX_LENGTH_MM]) {
      expect(operationInputRefusal(withValue(op, path, v), TOOL)).toBeUndefined()
    }
  })
})

it('P11-1: the sweep reaches every operation in the registry', () => {
  expect(operationTypes.length).toBeGreaterThanOrEqual(17)
})
