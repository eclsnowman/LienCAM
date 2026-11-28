// P11-1: Generate itself, through the store and the real toolpath worker, for
// every 2.5D family, fed the values that crashed or froze it before this
// change:
//   face passExtension NaN   -> "link contract: finite endpoints are required"
//   face passExtension Inf   -> "Aborted(). Build with -sASSERTIONS for more info."
//   face passExtension 1e9   -> Generate never finished
//   pocket stepover NaN      -> "maxTraverseIntrusion: move.x1 must be finite, got NaN"
//   pocket stepover 1e9, overlap Inf, spring passes 1e9 -> worker out of memory
//   pocket tool diameter -1  -> "link contract: invalid tool or safe plane"
//   contour tool diameter 1e9 -> Generate never finished; adaptive -> "Invalid array length"
// Every stored number of each family is set to NaN, Infinity and (where its
// card says it is a length or a count) 1e9; each must come back as an error
// in plain words within a second, and the same operation with its own
// numbers must still generate.
import { describe, expect, it } from 'vitest'
import { useCamStore } from '../../store'
import { circleLoop, installRealToolpathWorker, rectLoop, runHeightScenario, type ScenarioOperation } from '../helpers/heightScenario'
import { fieldDecl } from '../../lib/cam/operationInputRefusal'
import type { Operation } from '../../types'

installRealToolpathWorker()

const FAMILIES: Array<[ScenarioOperation, string[]]> = [
  ['face', []], ['pocket_2d', ['pocket']], ['adaptive_clearing_2d', ['pocket']], ['contour_2d', ['outline']],
  ['drill', ['hole']], ['bore', ['hole']], ['chamfer', ['outline']], ['engrave', ['pocket']],
  ['vcarve', ['pocket']], ['thread_mill', ['hole']],
]
/** Raw program words; the operation and field names are stripped first. */
const RAW = /\b(NaN|Infinity|undefined|null|contract|Aborted|ASSERTIONS|finite|TypeError|RangeError|error \d+)\b|\b[a-z]+[A-Z]\w*\b/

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

function setPath(op: Operation, path: string, value: number): void {
  const keys = path.split('.')
  let at = op as unknown as Record<string, unknown>
  for (const k of keys.slice(0, -1)) at = at[k] as Record<string, unknown>
  at[keys[keys.length - 1]] = value
}

async function generate(setupId: string, op: Operation): Promise<{ status: string; message?: string; moves: number; ms: number }> {
  const store = useCamStore.getState()
  store.updateOperation(setupId, op.id, { params: op.params, passes: op.passes, linking: op.linking, heights: op.heights, status: 'pending' })
  const t0 = performance.now()
  await useCamStore.getState().computeOperationToolpath(setupId, op.id)
  const got = useCamStore.getState().project.setups[0].operations[0]
  return { status: got.status, message: got.errorMessage, moves: got.toolpathMoves?.length ?? 0, ms: performance.now() - t0 }
}

describe.each(FAMILIES)('P11-1 Generate %s with values it cannot use', (type, loopIds) => {
  it('refuses each in plain words, quickly, and still generates its own numbers', async () => {
    const base = await runHeightScenario({
      part: { kind: 'sketch_2d', loops: [rectLoop('outline', 0, 0, 60, 40), rectLoop('pocket', 15, 10, 35, 30), circleLoop('hole', 48, 20, 6)], z: 0 },
      stock: { kind: 'auto', offsetXY: 5, offsetZTop: 2, offsetZBottom: 0 }, operation: type, loopIds,
    })
    expect(base.status).toBe('ready')
    const setup = useCamStore.getState().project.setups[0]
    const original = structuredClone(setup.operations[0])
    const baseMoves = original.toolpathMoves?.length ?? 0
    expect(baseMoves).toBeGreaterThan(0)
    const strip = (m: string) => m.replace(/"[^"]*"/g, '').replace(/cannot be generated: .*? is /, 'cannot be generated: X is ')
    const bad: string[] = []

    for (const path of numberPaths(original)) {
      const decl = fieldDecl(type, path)
      const huge = decl?.quantity === 'length' || decl?.quantity === 'count' || decl?.type === 'integer'
      for (const value of huge ? [NaN, Infinity, 1e9] : [NaN, Infinity]) {
        const op = structuredClone(original)
        setPath(op, path, value)
        const r = await generate(setup.id, op)
        const message = r.message ?? ''
        if (r.status !== 'error' || r.ms > 1000 || RAW.test(strip(message))) bad.push(`${path}=${value}: ${r.status} ${Math.round(r.ms)} ms ${message}`)
      }
    }

    const library = useCamStore.getState().toolLibrary
    for (const diameter of [NaN, 0, -1, 1e9]) {
      useCamStore.setState({ toolLibrary: library.map(t => t.id === original.toolId ? { ...t, diameter } : t) })
      const r = await generate(setup.id, structuredClone(original))
      if (r.status !== 'error' || RAW.test(strip(r.message ?? ''))) bad.push(`tool diameter=${diameter}: ${r.status} ${r.message ?? ''}`)
    }
    useCamStore.setState({ toolLibrary: library })

    expect(bad).toEqual([])
    const again = await generate(setup.id, structuredClone(original))
    expect(again.status).toBe('ready')
    expect(again.moves).toBe(baseMoves)
  }, 120_000)
})
