// Release blocker (beta-rc1): the bundled UCCNC example programs were refused
// on a stock UCCNC machine at `G53 G0 Z-5` - the examples' GRBL machine safe Z.
// A machine-coordinate Z belongs to its own controller family; another built-in
// dialect retracts in work coordinates instead and says why in the header.
import { describe, expect, it } from 'vitest'
import { GRBL_CONFIG, GRBLHAL_CONFIG, UCCNC_CONFIG, LINUXCNC_CONFIG, GENERIC_CONFIG, postProgram } from '../../lib/post'
import type { PostConfig } from '../../lib/post/types'
import { resolveFeedrates } from '../../lib/cam/feedrates'
import { resolveSpindle, resolveCoolant } from '../../lib/post/resolve'
import { makeMachine, makeOp, makeTool, makeWcs } from './helpers'
import type { ControllerType } from '../../types'

function post(controller: ControllerType, config: PostConfig): string {
  const machine = makeMachine({ controller, safeZMachine: -5 })
  const tool = makeTool({ id: 't1', name: 'Flat', type: 'flat_end_mill', diameter: 6, toolNumber: 1 })
  const moves = [
    { type: 'rapid' as const, x: 0, y: 0, z: 10 },
    { type: 'feed' as const, x: 0, y: 0, z: -1, role: 'cut' as const },
    { type: 'feed' as const, x: 20, y: 0, z: -1, role: 'cut' as const },
    { type: 'rapid' as const, x: 20, y: 0, z: 10 },
  ]
  const op = makeOp({ id: 'op', name: 'Cut', type: 'pocket_2d', toolId: tool.id, status: 'ready', toolpathMoves: moves })
  const result = postProgram({ machine, setup: { wcs: makeWcs(), operations: [{ op, tool, moves,
    feeds: resolveFeedrates(tool, op.feedrateOverride, machine.rapidRate), spindle: resolveSpindle(op, tool, machine), coolant: resolveCoolant(tool, machine),
  }] } }, config)
  expect(result.ok, JSON.stringify(result.diagnostics)).toBe(true)
  return result.gcode
}

describe('machine safe Z only in its own controller family', () => {
  it('keeps G53 in the machine\'s own dialect family and drops it from every other built-in dialect', () => {
    expect(post('grbl', GRBL_CONFIG)).toContain('G53 G0 Z-5')
    expect(post('grbl', GRBLHAL_CONFIG)).toContain('G53 G0 Z-5')
    for (const config of [UCCNC_CONFIG, LINUXCNC_CONFIG, GENERIC_CONFIG]) {
      const gcode = post('grbl', config)
      expect(gcode, config.id).not.toMatch(/G53/)
      expect(gcode, config.id).toContain('No machine safe Z for this controller; using work clearance for start/restart')
      expect(gcode, config.id).not.toMatch(/set for grbl/)
      expect(gcode, config.id).toMatch(/\nG0 Z10\b/)
    }
    expect(post('uccnc', UCCNC_CONFIG)).toContain('G53 G0 Z-5')
  })
})
