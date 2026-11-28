// @vitest-environment jsdom
//
// WO-3297 fix round 2: a rebuild that has frames starts the strip at the rebuilt initial position
// (time 0 and the tool's work position at the first frame); only a rebuild with no frames shows
// no position.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import type { Setup } from '../../types'
import { useCamStore } from '../../store'
import { SimulationPanel } from '../../components/simulation/SimulationPanel'
import { getSimSnapshot, publishSimPosition, resetSimController } from '../../components/simulation/simController'
import { makeOp, makeWcs } from '../post/helpers'


function seedToolpath(): void {
  const setup: Setup = {
    id: 'setup-wo3297',
    name: 'WO-3297 computed toolpath fixture',
    wcs: makeWcs(),
    stock: { type: 'rectangular', width: 50, height: 50, depth: 10, offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: 'aluminum' },
    operations: [makeOp({
      id: 'op-wo3297',
      toolId: 'missing-tool-is-safe-for-a-strip-fixture',
      toolpathMoves: [
        { type: 'feed', role: 'cut', x: 10, y: 4, z: -1, feed: 600 },
        { type: 'feed', role: 'cut', x: 20, y: 4, z: -1, feed: 600 },
      ],
    })],
    notes: '',
  }
  act(() => {
    useCamStore.setState(state => ({
      project: { ...state.project, setups: [setup], activeSetupId: setup.id, activeOperationId: 'op-wo3297' },
      viewer: { ...state.viewer, mode: 'simulation', stockSimEnabled: false },
      appSettings: { ...state.appSettings, displayUnits: 'mm', simulationEngine: 'heightmap' },
    }))
  })
}

beforeEach(() => {
  resetSimController()
  act(() => { useCamStore.getState().newProject() })
  vi.stubGlobal('requestAnimationFrame', (_callback: FrameRequestCallback) => 1)
  vi.stubGlobal('cancelAnimationFrame', (_id: number) => {})
  Object.defineProperty(window, '__cncViewport', {
    configurable: true,
    value: { clearScene: vi.fn(), setToolMarkerPosition: vi.fn(), showToolMarker: vi.fn(), disposeStockSim: vi.fn(), disposeVoxelSim: vi.fn(), setStockSimOpacity: vi.fn() },
  })
})
afterEach(() => {
  cleanup()
  localStorage.clear()

  resetSimController()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(window, '__cncViewport')
})

describe('WO-3297 the strip starts at the rebuilt initial position', () => {
  it('a rebuild with frames publishes time 0 and the tool position at the first frame', () => {
    seedToolpath()
    publishSimPosition(65_000, { x: 99, y: 99, z: 99 })
    render(<SimulationPanel />)
    const snap = getSimSnapshot()
    expect(snap.idle).toBe(false)
    expect(snap.positionMs).toBe(0)
    expect(snap.work).not.toBeNull()
    expect(snap.work).not.toEqual({ x: 99, y: 99, z: 99 })
    expect(Number.isFinite(snap.work?.x)).toBe(true)
  })

  it('a rebuild publishes one segment per operation with the operation name and its stretch of the timeline', () => {
    seedToolpath()
    render(<SimulationPanel />)
    const { ops, totalMs, contact } = getSimSnapshot()
    expect(ops).toHaveLength(1)
    expect(ops[0]).toMatchObject({ id: 'op-wo3297', startMs: 0 })
    expect(ops[0].endMs).toBeCloseTo(totalMs, 3)
    expect(ops[0].endMs).toBeGreaterThan(0)
    // repinned (rule 7): the contact report now carries its hits as a list (the Results collision list),
    // empty here, so the count still equals the list length
    expect(contact).toEqual({ checked: false, hits: 0, list: [] }) // no workholding in this project: nothing to check against
    act(() => useCamStore.getState().newProject())
    expect(getSimSnapshot().ops).toEqual([])
  })

  it('a rebuild with no frames publishes time 0 and no position', () => {
    publishSimPosition(65_000, { x: 99, y: 99, z: 99 })
    render(<SimulationPanel />)
    expect(getSimSnapshot()).toMatchObject({ idle: true, positionMs: 0, work: null })
  })
})
