// WO-3355 fix round 2: the sample machine's safe Z makes every post start
// `G53 G0 Z-5`. The reader refuses G53 while the active frame's offset is
// unknown, which took the run-time estimate away for every program on the
// sample machine. The estimate drives nothing, so an unknown frame stands at
// zero there; an offset the session knows still wins.
import { describe, expect, it } from 'vitest'
import { createSampleMachine } from '../../lib/machine/sampleMachine'
import { textProgramRunEstimate } from '../../lib/machine/programRunEstimate'
import { emitProgram } from '../../lib/post/emit'
import { GRBL_CONFIG } from '../../lib/post/dialects/grbl'
import { resolveFeedrates } from '../../lib/cam/feedrates'
import { resolveCoolant, resolveSpindle } from '../../lib/post/resolve'
import type { GcodeReaderOptions } from '../../lib/gcode/reader'
import type { PostInput } from '../../lib/post/types'
import type { ToolpathMove } from '../../types'
import { makeOp, makeTool, makeWcs, move } from '../post/helpers'

const MACHINE = createSampleMachine()

function postedText(): string {
  const moves: ToolpathMove[] = [
    move({ type: 'rapid', x: 10, y: 10, z: 5, role: 'rapid' }),
    move({ type: 'feed', x: 10, y: 10, z: -1, feed: 300, role: 'plunge' }),
    move({ type: 'feed', x: 30, y: 20, z: -1, feed: 1200, role: 'cut' }),
    move({ type: 'rapid', x: 30, y: 20, z: 5, role: 'rapid' }),
  ]
  const tool = makeTool({ id: 't1', toolNumber: 1 })
  const op = makeOp({ id: 'outline', name: 'Outline', toolId: tool.id, toolpathMoves: moves })
  const input: PostInput = {
    machine: MACHINE,
    setup: {
      wcs: makeWcs(),
      operations: [{
        op,
        tool,
        feeds: resolveFeedrates(tool, op.feedrateOverride, MACHINE.rapidRate),
        spindle: resolveSpindle(op, tool, MACHINE),
        coolant: resolveCoolant(tool, MACHINE),
        moves,
      }],
    },
  }
  return emitProgram(input, GRBL_CONFIG).lines.join('\n')
}

const BASE: GcodeReaderOptions = { dialect: 'grbl', sessionWcs: 'G54', initialPosition: { x: 0, y: 0, z: 0 } }

describe('WO-3355 the run-time estimate survives the safe Z start', () => {
  it('a sample-machine post starting G53 G0 Z-5 gets an estimate with no offsets known', () => {
    const text = postedText()
    expect(text).toContain('G53 G0 Z-5')
    const estimate = textProgramRunEstimate(text, MACHINE, BASE)
    expect(estimate).not.toBeNull()
    // 6 mm plunge at 300 plus ~22.4 mm cut at 1200 is over 2 s of feed alone;
    // the whole job is far under a minute.
    expect(estimate!.totalMs).toBeGreaterThan(2000)
    expect(estimate!.totalMs).toBeLessThan(60_000)
  })

  it('a known offset wins over the zero stand-in', () => {
    const text = postedText()
    const zero = textProgramRunEstimate(text, MACHINE, BASE)!
    // G54 Z 50 mm below machine zero: the lift lands at work Z45, so the
    // run from it down to the work is longer than from the stand-in's Z-5.
    const known = textProgramRunEstimate(text, MACHINE, { ...BASE, workOffsets: { G54: { x: 0, y: 0, z: -50 } } })!
    expect(known).not.toBeNull()
    expect(known.totalMs).toBeGreaterThan(zero.totalMs)
  })
})
