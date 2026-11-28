import { describe, expect, it } from 'vitest'
import { openingTool } from '../../lib/machine/openingTool'

describe('the tool a program names before its first move (owner 11-20 M6 rule)', () => {
  it('reads T1 M6 at the top, before the first move', () => {
    expect(openingTool(['(x)', 'G90 G21', 'G54', 'T1 M6', 'G43 H1', 'G0 X0 Y0 Z15', 'T2 M6'].join('\n'))).toEqual({ tool: 1, line: 4 })
  })
  it('reads a GRBL post bare T2 (no M6) as the opening tool', () => {
    expect(openingTool(['G90', 'T2', 'M3 S10000', 'G0 X1 Y1'].join('\n'))).toEqual({ tool: 2, line: 2 })
  })
  it('ignores a T inside a comment and a tool named only after the first move', () => {
    expect(openingTool(['(T9 here)', 'G0 X0 Y0', 'T3 M6'].join('\n'))).toBeNull()
  })
  it('does not count G10 L2 or G92 axis words as a move', () => {
    expect(openingTool(['G10 L2 P1 X0 Y0 Z0', 'G92 X0', 'T4 M6', 'G1 X5 F100'].join('\n'))).toEqual({ tool: 4, line: 3 })
  })
  // P0-79: a file that turns on a tool length without naming the tool opens with that tool.
  it('reads G43 H3 with no T word before it as the opening tool', () => {
    expect(openingTool(['G21 G90 G54', 'G43 H3', 'G0 X0 Y0 Z10', 'G1 Z-1 F300'].join('\n'))).toEqual({ tool: 3, line: 2 })
  })
  it('reads G43 Z10 H3 after an XY move, with no T anywhere before it', () => {
    expect(openingTool(['G90 G54', 'G0 X0 Y0', 'G43 Z10 H3', 'G1 Z-1 F300'].join('\n'))).toEqual({ tool: 3, line: 3 })
  })
  it('a T before the G43 H still names the tool (LienCAM post shape)', () => {
    expect(openingTool(['G21 G90 G54', 'T3', 'G43 H3', 'G0 X0 Y0 Z10'].join('\n'))).toEqual({ tool: 3, line: 2 })
  })
  it('ignores G43.1, H0 and a G43 H inside a comment', () => {
    expect(openingTool(['G43.1 Z5', 'G43 H0', '(G43 H7)', 'G0 X0 Y0'].join('\n'))).toBeNull()
  })
  it('a T named only after the first move, with no G43 H before it, is still not an opening tool', () => {
    expect(openingTool(['G0 X0 Y0', 'T3 M6', 'G43 H3', 'G0 Z10'].join('\n'))).toBeNull()
  })
})
