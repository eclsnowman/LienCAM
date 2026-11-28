import { describe, it, expect } from 'vitest'
import type { Operation, Setup } from '../../types'
import { setupDiffersOnlyInProgress, stableSimSetup } from '../../lib/simulation/simSetupIdentity'

// P4-23 (issue #1667): Simulate rebuilt the whole simulation on every progress write
// of an operation regenerating as it opened (about 100 rebuilds in a minute on the
// knob's 3D Rough 1). The setup it rebuilds from keeps its identity through those.

const op = (id: string, extra: Partial<Operation> = {}): Operation =>
  ({ id, name: id, status: 'computing', enabled: true, toolpathMoves: [], params: {}, ...extra }) as unknown as Operation
const setup = (ops: Operation[], extra: Partial<Setup> = {}): Setup =>
  ({ id: 's1', name: 'Setup 1', wcs: {}, stock: {}, notes: '', operations: ops, ...extra }) as unknown as Setup

describe('P4-23 Simulate setup identity ignores live progress', () => {
  const rough = op('rough', { progress: 0.1, progressPhase: 'Z level 1/4' })
  const finish = op('finish', { status: 'ready' })
  const base = setup([rough, finish])

  it('keeps the old setup when only progress and its label moved', () => {
    const ticked = { ...base, operations: [{ ...rough, progress: 0.6, progressPhase: 'Z level 3/4' }, finish] }
    expect(setupDiffersOnlyInProgress(base, ticked)).toBe(true)
    expect(stableSimSetup(base, ticked)).toBe(base)
  })

  it('keeps it when progress is cleared or first set', () => {
    const { progress: _p, progressPhase: _ph, ...noProgress } = rough
    const cleared = { ...base, operations: [noProgress as Operation, finish] }
    expect(stableSimSetup(base, cleared)).toBe(base)
    expect(stableSimSetup(cleared, base)).toBe(cleared)
  })

  it('takes the new setup when the toolpath, status or any other field changes', () => {
    const moves = [{ type: 'rapid', x: 0, y: 0, z: 5 }] as unknown as Operation['toolpathMoves']
    for (const changed of [
      { ...rough, toolpathMoves: moves },
      { ...rough, status: 'ready' as const },
      { ...rough, params: { stepdown: 2 } },
    ]) {
      const next = { ...base, operations: [changed, finish] }
      expect(stableSimSetup(base, next)).toBe(next)
    }
  })

  it('takes the new setup when the stock, WCS or operation list changes', () => {
    for (const next of [
      { ...base, stock: {} as Setup['stock'] },
      { ...base, wcs: {} as Setup['wcs'] },
      { ...base, operations: [rough] },
      { ...base, operations: [finish, rough] },
    ]) expect(stableSimSetup(base, next)).toBe(next)
  })

  it('follows a different setup, and passes through a missing one', () => {
    const other = setup([finish], { id: 's2' })
    expect(stableSimSetup(base, other)).toBe(other)
    expect(stableSimSetup(base, undefined)).toBeUndefined()
    expect(stableSimSetup(undefined, base)).toBe(base)
  })
})
