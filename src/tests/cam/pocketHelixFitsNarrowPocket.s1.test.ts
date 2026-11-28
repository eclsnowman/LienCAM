// S1 / T3 (corpus 11-13, deep-pocket): a Pocket's helix entry was sized by the distance from the
// entry centre to the nearest CORNER of the tool-centre ring. In a narrow pocket the corners are far
// away while the sides are close, so an 8 mm wide slot cut with a 6 mm tool (1 mm of tool-centre
// room either side) got a 5.4 mm helix and cut 1.7 mm into each wall, 4 mm deep. The helix must stay
// inside the room the sides leave, or the entry falls back (E2) to one that fits.
//
// Production path: the store's computeOperationToolpath with the real toolpath worker.

import { describe, expect, it } from 'vitest'
import { useCamStore } from '../../store'
import { ensureClipperReady } from '../../lib/cam/face2d/clipperOffset'
import { toWork } from '../../lib/program/coords'
import { installRealToolpathWorker, rectLoop, runHeightScenario } from '../helpers/heightScenario'

await ensureClipperReady()
installRealToolpathWorker()

const TOOL_D = 6
const SLOT = rectLoop('slot', -4, -9, 4, 9)

describe('S1 a Pocket helix entry fits the narrow pocket it enters', () => {
  it('an 8 x 18 mm pocket with a 6 mm tool keeps every feed move inside the 2 mm of tool-centre room', async () => {
    await runHeightScenario({
      part: { kind: 'sketch_2d', z: 0, loops: [SLOT] },
      stock: { kind: 'auto', offsetXY: 5, offsetZTop: 6, offsetZBottom: 0 },
      operation: 'pocket_2d',
      loopIds: [SLOT.id],
      toolDiameter: TOOL_D,
    })
    const store = useCamStore.getState()
    const op0 = store.project.setups[0].operations[0]
    store.updateOperation(store.project.setups[0].id, op0.id, { linking: { ...op0.linking, entryType: 'ramp_helical' } })
    await useCamStore.getState().computeOperationToolpath(store.project.setups[0].id, op0.id)
    const setup = useCamStore.getState().project.setups[0]
    const op = setup.operations[0]
    expect(op.status, op.errorMessage).toBe('ready')
    const moves = (op.toolpathMoves ?? []).map(m => ({ ...m, ...toWork(m, setup.wcs) }))
    const below = moves.filter(m => m.type === 'feed')
    expect(below.length).toBeGreaterThan(0)
    // Tool-centre room across the slot: the 8 mm width less the 6 mm tool, 2 mm in all (work
    // coordinates move the origin, so the span is measured, not the distance from zero).
    const xs = below.map(m => m.x)
    expect(Math.max(...xs) - Math.min(...xs), 'no feed move leaves the 2 mm the walls allow the tool centre').toBeLessThanOrEqual(2 + 1e-3)
  })
})
