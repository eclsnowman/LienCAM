// The owner 11-14 (Post dialog audit): Post keeps the post-processing messages; an operation's own
// messages are said on its card in the post's words, and Post names the operations it refused or left out.
import { describe, expect, it } from 'vitest'
import { postDialogMessages } from '../../ui2/post/postMessages'
import { operationPostNotes } from '../../ui2/toolpath/operationPostNotes'
import type { MachineConfig, Operation, Tool } from '../../types'

describe('Post dialog audit: operation messages move to the operation card', () => {
  it('splits the post list and says the card notes', () => {
    const names: Record<string, string> = { a: 'Contour 1', b: 'Bore 1', c: 'Pocket 1' }
    const split = postDialogMessages([
      { level: 'warning', code: 'TOOL_NUMBER_ASSIGNED', message: 'T3 assigned.' },
      { level: 'info', code: 'SPINDLE_RPM_CLAMPED', message: 'clamped', opId: 'a' },
      { level: 'warning', code: 'MACHINE_TRAVEL_EXCEEDED', message: 'too big' },
      { level: 'warning', code: 'OP_FAILED_OMITTED', message: 'left out', opId: 'b' },
      { level: 'error', code: 'OP_OUTDATED', message: 'out of date', opId: 'c' },
      { level: 'error', code: 'OP_ERROR', message: 'an op we cannot name', opId: 'gone' },
    ], id => names[id])
    expect(split.shown.map(d => d.code)).toEqual(['TOOL_NUMBER_ASSIGNED', 'OP_ERROR'])
    expect(split.leftOut).toEqual(['Bore 1'])
    expect(split.blocked).toEqual(['Pocket 1'])

    const tool = { id: 't', type: 'flat_end_mill', diameter: 3, numberOfFlutes: 2, feedsAndSpeeds: { default: { rpm: 30000, feedRate: 600 } } } as unknown as Tool
    const machine = { name: 'Small', travel: { x: 30, y: 400, z: 100 }, maxSpindleRpm: 24000, minSpindleRpm: 0, spindleDirection: 'cw' } as unknown as MachineConfig
    const op = { id: 'a', name: 'Contour 1', type: 'contour_2d', status: 'ready', toolId: 't', params: {},
      toolpathMoves: [{ type: 'rapid', x: 0, y: 0, z: 5 }, { type: 'feed', x: 43, y: 0, z: -1, feed: 600 }] } as unknown as Operation
    expect(operationPostNotes(op, tool, machine)).toEqual([
      'Contour 1 asked 30000 rpm; this machine tops out at 24000, posted 24000.',
      expect.stringMatching(/^Contour 1: toolpath X extent 43 mm exceeds "Small" X travel 30 mm by 13 mm\./),
    ])
    expect(operationPostNotes({ ...op, toolpathMoves: [] } as Operation, tool, { ...machine, maxSpindleRpm: 30000 } as MachineConfig))
      .toEqual(['Operation "Contour 1" has no computed toolpath. Recompute it before posting.'])
  })

  // QA 11-27: Knob sample opened, Post pressed while 3D Finish 2 still generated: the dialog said
  // "Not posted until fixed" about an operation with nothing wrong on its card.
  it('says an operation still generating is waited for, not broken', () => {
    const names: Record<string, string> = { r: '3D Rough 1', f: '3D Finish 2' }
    const split = postDialogMessages([
      { level: 'error', code: 'OP_COMPUTING', message: 'still computing', opId: 'f' },
      { level: 'error', code: 'OP_ERROR', message: 'broken', opId: 'r' },
    ], id => names[id])
    expect(split.generating).toEqual(['3D Finish 2'])
    expect(split.blocked).toEqual(['3D Rough 1'])
    expect(split.shown).toEqual([])
  })
})
