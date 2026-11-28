// Owner 11-13 (c): a Pocket whose corners overload the cutter shows one line and an optional switch.
import { describe, expect, it } from 'vitest'
import { CORNER_HINT_MIN_WIDTH, adaptiveParamsFromPocket, cornerLoadText, switchPocketToAdaptive } from '../../ui2/operation-card/cornerLoadHint'
import { defaultPocketParams } from '../../kernel/parameterDefaults'
import { useCamStore } from '../../store'
import { ensureClipperReady } from '../../lib/cam/face2d/clipperOffset'
import { installRealToolpathWorker, rectLoop, runHeightScenario } from '../helpers/heightScenario'

await ensureClipperReady()
installRealToolpathWorker()

describe('pocket corner-load hint', () => {
  it('shows only on a ready Pocket over the hint load, and carries the pocket region into Adaptive', () => {
    // A 2.9x-wide corner slowed to the feed floor reads under 2x load; it still earns the hint.
    expect(cornerLoadText({ type: 'pocket_2d', status: 'ready', cornerLoad: { maxRatio: 1.0, maxWidthRatio: 2.86 } })).toContain('2.9x')
    expect(cornerLoadText({ type: 'pocket_2d', status: 'ready', cornerLoad: { maxRatio: 1.0, maxWidthRatio: CORNER_HINT_MIN_WIDTH - 0.01 } })).toBeNull()
    expect(cornerLoadText({ type: 'pocket_2d', status: 'ready' })).toBeNull()
    expect(cornerLoadText({ type: 'pocket_2d', status: 'outdated', cornerLoad: { maxRatio: 2, maxWidthRatio: 3 } })).toBeNull()
    expect(cornerLoadText({ type: 'adaptive_clearing_2d', status: 'ready', cornerLoad: { maxRatio: 2, maxWidthRatio: 3 } })).toBeNull()
    const ac = adaptiveParamsFromPocket({ ...defaultPocketParams, geometryId: 'g', loopIds: ['g~a'], direction: 'conventional', finishContour: true, planeOffset: -2 })
    // Owner 2026-11-18 / DI1: the compatibility bit must preserve physical conventional cutting.
    expect(ac).toMatchObject({ geometryId: 'g', loopIds: ['g~a'], climb: true, wallFinish: true, planeOffset: -2 })
  })

  it('Switch to Adaptive preserves a climb Pocket on the material side of the generated wall cut', async () => {
    const boundary = rectLoop('pocket', -15, -12, 15, 12)
    await runHeightScenario({
      part: { kind: 'sketch_2d', z: 0, loops: [boundary] },
      stock: { kind: 'auto', offsetXY: 5, offsetZTop: 2 },
      operation: 'pocket_2d', loopIds: [boundary.id], toolDiameter: 6,
    })
    const setup = useCamStore.getState().project.setups[0]
    const pocket = setup.operations[0]
    useCamStore.getState().updateOperation(setup.id, pocket.id, {
      params: { ...pocket.params, direction: 'climb', finishContour: true },
      passes: { ...pocket.passes, stockToLeave: 0.5 },
    })
    switchPocketToAdaptive(setup.id, useCamStore.getState().project.setups[0].operations[0])
    await useCamStore.getState().computeOperationToolpath(setup.id, pocket.id)
    const adaptive = useCamStore.getState().project.setups[0].operations[0]
    expect(adaptive.status, adaptive.errorMessage).toBe('ready')
    const moves = adaptive.toolpathMoves ?? []
    // DI3: M3 climb keeps standing wall material on the RIGHT. Read straight
    // wall-cut moves at the 3 mm tool radius + 0.5 mm allowance from the
    // authored boundary; entry, links and corner arcs do not establish a side.
    const sides: number[] = []
    for (let i = 1; i < moves.length; i++) {
      const a = moves[i - 1], b = moves[i]
      if (b.role !== 'finish' || b.type !== 'feed' || Math.abs(b.z - a.z) > 1e-6) continue
      const dx = b.x - a.x, dy = b.y - a.y
      const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2
      if (Math.hypot(dx, dy) < 1) continue
      if (Math.abs(Math.abs(x) - 11.5) < 0.1 && Math.abs(y) < 7 && Math.abs(dx) < 1e-6) {
        sides.push(Math.sign(-dy * Math.sign(x)))
      } else if (Math.abs(Math.abs(y) - 8.5) < 0.1 && Math.abs(x) < 10 && Math.abs(dy) < 1e-6) {
        sides.push(Math.sign(dx * Math.sign(y)))
      }
    }
    expect(sides.length, 'generated straight cuts beside the standing pocket walls').toBeGreaterThan(0)
    console.log('Converted climb Pocket: wall cuts', sides.length, 'material left', sides.filter(s => s > 0).length,
      'material right', sides.filter(s => s < 0).length)
    expect(sides, 'M3 climb must keep standing material right (negative heading/material cross product)').toEqual(sides.map(() => -1))
  }, 120_000)
})
