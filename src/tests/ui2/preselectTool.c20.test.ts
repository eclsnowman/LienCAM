// Workflow review C-20: every new operation started on "Choose a tool", one extra pick per
// operation (about 70 in the review). Now a new operation starts on a tool that suits it: the
// tool of its type the setup used last, else the library's first of that type. A Drill or V-bit
// operation never starts on an end mill.
import { describe, expect, it } from 'vitest'
import type { Tool } from '../../types'
import { newToolTypeFor, preselectedTool } from '../../ui2/operation-card/starterTools'

const tool = (id: string, type: string) => ({ id, name: id, type }) as unknown as Tool
const t1 = tool('t1', 'flat_end_mill'), t2 = tool('t2', 'flat_end_mill'), ball = tool('ball', 'ball_end_mill')
const vbit = tool('v', 'v_bit'), drill = tool('d', 'drill')
const library = [t1, t2, ball, vbit, drill]

describe('C-20 a new operation starts on a suited tool', () => {
  it('Face with T2, then Contour: the Contour starts on T2', () => {
    expect(preselectedTool('contour_2d', library, ['t2'])?.id).toBe('t2')
    expect(preselectedTool('contour_2d', library, ['t2', 'd', 't1'])?.id, 'the last flat used').toBe('t1')
  })
  it('with nothing used yet, the first tool of the wanted type', () => {
    expect(preselectedTool('pocket_2d', library, [])?.id).toBe('t1')
    expect(preselectedTool('drill', library, ['t2'])?.id).toBe('d')
    expect(preselectedTool('chamfer', library, [])?.id).toBe('v')
    expect(preselectedTool('engrave', library, [])?.id).toBe('v')
    expect(preselectedTool('parallel_3d', library, [])?.id).toBe('ball')
  })
  it('a Drill with no drill in the library is left for the person to pick', () => {
    expect(preselectedTool('drill', [t1, t2], ['t1'])).toBeUndefined()
  })
  it('the only tool is still the pick, whatever its type', () => {
    expect(preselectedTool('drill', [t1], [])?.id).toBe('t1')
  })
})

// QA 11-27: a Step plate's 5 mm holes and only a 6 mm drill; New tool on the Drill card opened as a
// flat end mill, one more wrong pick before the 5 mm drill could be added.
describe('New tool on the card starts as the type the operation wants', () => {
  it('a drill on Drill, a V-bit on Chamfer, a flat end mill on Contour', () => {
    expect(newToolTypeFor('drill')).toBe('drill')
    expect(newToolTypeFor('chamfer')).toBe('v_bit')
    expect(newToolTypeFor('contour_2d')).toBe('flat_end_mill')
    expect(newToolTypeFor('parallel_3d')).toBe('ball_end_mill')
  })
})
