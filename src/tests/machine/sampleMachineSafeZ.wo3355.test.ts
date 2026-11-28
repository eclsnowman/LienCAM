// WO-3355 (owner's ruling 11-01, card O6: "ship the sample machine with a safe
// Z"): the sample profile main ships carries an authored machine safe Z, so a
// company-fresh project posts its start up and out of the way (`G53 G0 Z-5`)
// instead of the "safe Z is missing" comment and a move at the work clearance
// height. WO-3353 proved the same value on ui/m2; this pins it on main.
import { describe, expect, it } from 'vitest'
import { createSampleMachine } from '../../lib/machine/sampleMachine'
import { machineSafeZ } from '../../types'
import { emitProgram } from '../../lib/post/emit'
import { GRBL_CONFIG } from '../../lib/post/dialects/grbl'
import { resolveFeedrates } from '../../lib/cam/feedrates'
import { resolveCoolant, resolveSpindle } from '../../lib/post/resolve'
import type { PostInput, PostOperation } from '../../lib/post/types'
import type { ToolpathMove } from '../../types'
import { makeOp, makeTool, makeWcs, move } from '../post/helpers'

const MACHINE = createSampleMachine()

/** Rapid in at clearance, plunge, cut, rapid out - the shape CAM streams open with. */
function cutAt(x: number, clearance = 5, bottom = -1): ToolpathMove[] {
  return [
    move({ type: 'rapid', x, y: 10, z: clearance, role: 'rapid' }),
    move({ type: 'feed', x, y: 10, z: bottom, feed: 300, role: 'plunge' }),
    move({ type: 'feed', x: x + 20, y: 20, z: bottom, feed: 1200, role: 'cut' }),
    move({ type: 'rapid', x: x + 20, y: 20, z: clearance, role: 'rapid' }),
  ]
}

function postOp(moves: ToolpathMove[]): PostOperation {
  const tool = makeTool({ id: 't1', toolNumber: 1 })
  const op = makeOp({ id: 'outline', name: 'Outline', toolId: tool.id, toolpathMoves: moves })
  return {
    op,
    tool,
    feeds: resolveFeedrates(tool, op.feedrateOverride, MACHINE.rapidRate),
    spindle: resolveSpindle(op, tool, MACHINE),
    coolant: resolveCoolant(tool, MACHINE),
    moves,
  }
}

function input(): PostInput {
  return { machine: MACHINE, setup: { wcs: makeWcs(), operations: [postOp(cutAt(10))] } }
}

const MISSING_SAFE_Z = 'Machine safe Z is missing'

describe('WO-3355 the sample machine ships with an authored machine safe Z', () => {
  it('the sample profile states 5 mm under the top of its 95 mm travel', () => {
    expect(MACHINE.safeZMachine).toBe(-5)
    // The same number the post reads, through the one resolver both use: top of
    // Z travel is machine Z0 because GRBL homes every axis to its max end.
    expect(machineSafeZ(MACHINE)?.z).toBe(-5)
  })

  it('a program posted for the sample starts at G53 G0 Z-5, then travels XY', () => {
    const { lines } = emitProgram(input(), GRBL_CONFIG)
    expect(lines.some((l) => l.includes(MISSING_SAFE_Z))).toBe(false)
    const spindle = lines.indexOf('M3 S12000')
    expect(lines.slice(spindle + 1, spindle + 3)).toEqual(['G53 G0 Z-5', 'G0 X10 Y10'])
    // Nothing else moves before that lift: the start is not preceded by a
    // clearance-height move the operator would have to trust.
    const firstMotion = lines.findIndex((l) => /(^|\s)[XYZ]-?\d/.test(l))
    expect(lines[firstMotion]).toBe('G53 G0 Z-5')
  })

  it('a machine that already states its own safe Z posts exactly as before', () => {
    // Byte-identical control: the profile value is the only change, so a
    // machine with a safe Z set by the operator is untouched by this order.
    const stated = { ...MACHINE, safeZMachine: 30 }
    const { lines } = emitProgram(
      { machine: stated, setup: { wcs: makeWcs(), operations: [postOp(cutAt(10))] } },
      GRBL_CONFIG,
    )
    expect(lines.some((l) => l.includes(MISSING_SAFE_Z))).toBe(false)
    const spindle = lines.indexOf('M3 S12000')
    expect(lines.slice(spindle + 1, spindle + 3)).toEqual(['G53 G0 Z30', 'G0 X10 Y10'])
  })
})
