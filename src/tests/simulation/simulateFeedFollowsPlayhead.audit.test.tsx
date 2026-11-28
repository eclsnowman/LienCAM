// @vitest-environment jsdom
//
// Simulate audit (11-04): with the setup picked in the tree (as on entering Simulate), the Simulation
// card's Cycle time and feed said "Generate an operation to estimate real feed and cycle time" over
// a job that was generated and had just been played. The estimate now reads the operation under the
// playhead when no operation is picked; a picked operation still wins.
import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(), getItem: (k: string) => mem.get(k) ?? null,
  key: (i: number) => [...mem.keys()][i] ?? null, removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const { useCamStore } = await import('../../store')
const { useToolpathFeedEstimate } = await import('../../components/toolpath/ToolpathFeedEstimatePanel')
const { operationSegmentAt } = await import('../../ui2/simulate/SimulationCard')

const moves = (n: number) => Array.from({ length: n }, (_, i) => ({ type: 'linear', x: i * 10, y: 0, z: -1, role: 'cut' }))
const op = (id: string, name: string) => ({ id, name, toolId: 't1', toolpathMoves: moves(6) })

beforeEach(() => {
  const s = useCamStore.getState()
  const tool = { ...(s.toolLibrary[0] ?? {}), id: 't1', numberOfFlutes: 2 }
  useCamStore.setState({
    toolLibrary: [tool, ...s.toolLibrary.filter(t => t.id !== 't1')],
    project: { ...s.project, activeSetupId: 's1', activeOperationId: null, setups: [{ id: 's1', name: 'Setup 1', operations: [op('a', 'Recesses'), op('b', 'Profiles')] }] },
  } as never)
})

describe('Simulate audit: Cycle time and feed follows the playhead', () => {
  it('with no operation picked, reads the operation under the playhead', () => {
    const { result } = renderHook(() => useToolpathFeedEstimate('b'))
    expect(result.current?.operation.name).toBe('Profiles')
  })

  it('a picked operation still wins; nothing picked and nothing playing stays empty', () => {
    useCamStore.setState({ project: { ...useCamStore.getState().project, activeOperationId: 'a' } } as never)
    expect(renderHook(() => useToolpathFeedEstimate('b')).result.current?.operation.name).toBe('Recesses')
    useCamStore.setState({ project: { ...useCamStore.getState().project, activeOperationId: null } } as never)
    expect(renderHook(() => useToolpathFeedEstimate()).result.current).toBeNull()
  })

  it('the playhead names its operation, and the last one past the end', () => {
    const ops = [{ id: 'a', name: 'Recesses', startMs: 0, endMs: 100 }, { id: 'b', name: 'Profiles', startMs: 100, endMs: 400 }]
    expect(operationSegmentAt({ ops, positionMs: 50 })?.id).toBe('a')
    expect(operationSegmentAt({ ops, positionMs: 150 })?.id).toBe('b')
    expect(operationSegmentAt({ ops, positionMs: 400 })?.id).toBe('b')
    expect(operationSegmentAt({ ops: [], positionMs: 0 })).toBeUndefined()
  })
})
