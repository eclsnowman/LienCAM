// Shop-job QA 11-27 finding 5: the GRBL post paused for a tool change at G0 Z15,
// 15 mm over the part, and only went to the machine's safe top after the M0.
// A face -> drill job on the sample GRBL router must reach the machine's safe
// top BEFORE the stop, on every built-in post that knows the machine's safe Z.
import { describe, expect, it } from 'vitest'
import { BUILT_IN_DIALECTS, postProgram } from '../../lib/post'
import { resolveFeedrates } from '../../lib/cam/feedrates'
import { resolveCoolant, resolveSpindle } from '../../lib/post/resolve'
import { createSampleMachine } from '../../lib/machine/sampleMachine'
import type { PostConfig, PostInput, PostOperation } from '../../lib/post/types'
import type { MachineConfig } from '../../types'
import { makeOp, makeTool, makeWcs, move } from './helpers'

function op(machine: MachineConfig, name: string, toolNumber: number): PostOperation {
  const tool = makeTool({ id: `t${toolNumber}`, toolNumber })
  const moves = [move({ type: 'rapid', x: 10, y: 10, z: 15 }),
    move({ x: 10, y: 10, z: -1, feed: 300, role: 'plunge' }),
    move({ x: 60, y: 10, z: -1, feed: 1000 }),
    move({ type: 'rapid', x: 60, y: 10, z: 15 })]
  const o = makeOp({ id: name, name, toolId: tool.id, toolpathMoves: moves })
  return { op: o, tool, moves, feeds: resolveFeedrates(tool, undefined, machine.rapidRate),
    spindle: resolveSpindle(o, tool, machine), coolant: resolveCoolant(tool, machine) }
}

function job(controller: MachineConfig['controller']): PostInput {
  const machine = { ...createSampleMachine(), controller }
  return { machine, setup: { wcs: makeWcs(), operations: [op(machine, 'Face', 1), op(machine, 'Drill', 2)] } }
}

const stopLine = (config: PostConfig) => (l: string) =>
  config.capabilities.toolChange === 'm6' ? /^T2 M6$/.test(l) : l === 'M0'

describe('a tool change stops at the machine safe top, not over the part', () => {
  it('GRBL: M5, M9, lift clear, machine top, then the change message and M0', () => {
    const grbl = BUILT_IN_DIALECTS.find(c => c.id === 'grbl')!
    const result = postProgram(job('grbl'), grbl)
    expect(result.ok, JSON.stringify(result.diagnostics)).toBe(true)
    const lines = result.gcode.split('\n')
    const at = lines.indexOf('( Drill )')
    expect(lines.slice(at, at + 7), result.gcode).toEqual(
      ['( Drill )', 'M5', 'M9', 'G0 Z15', 'G53 G0 Z-5', '( change tool to T2 )', 'M0'])
  })
  for (const config of BUILT_IN_DIALECTS.filter(c => c.builtin && c.id !== 'generic')) {
    it(`${config.id}: the move to the machine top comes before the tool-change stop`, () => {
      const result = postProgram(job(config.id as MachineConfig['controller']), config)
      expect(result.ok, JSON.stringify(result.diagnostics)).toBe(true)
      const lines = result.gcode.split('\n')
      const stop = lines.findIndex(stopLine(config))
      expect(stop, result.gcode).toBeGreaterThan(0)
      const before = lines.slice(lines.findIndex(l => /Drill/.test(l)), stop)
      expect(before.some(l => /^G53 G0 Z/.test(l)), result.gcode).toBe(true)
    })
  }
})
