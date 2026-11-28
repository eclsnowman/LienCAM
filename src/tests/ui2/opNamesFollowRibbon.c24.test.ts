// Review C-24: a 3D operation is named as the ribbon button that made it ("Parallel 1", not
// "3D Finish 1"), so the button, the card and the tree say the same word.
import { describe, expect, it } from 'vitest'
import { defaultOperationName } from '../../store/slices/toolpaths'
import type { Setup } from '../../types'

const setup = (types: string[] = []) => ({ operations: types.map((type, i) => ({ id: `o${i}`, type, name: '' })) }) as unknown as Setup

describe('C-24: default operation names follow the ribbon', () => {
  it('names each 3D type after its ribbon button', () => {
    expect(defaultOperationName('parallel_3d', setup())).toBe('Parallel 1')
    expect(defaultOperationName('waterline_3d', setup())).toBe('Waterline 1')
    expect(defaultOperationName('scallop_3d', setup())).toBe('Scallop 1')
    expect(defaultOperationName('pencil_3d', setup())).toBe('Pencil 1')
    expect(defaultOperationName('steep_shallow_3d', setup())).toBe('Steep and shallow 1')
    expect(defaultOperationName('adaptive_3d', setup())).toBe('3D rough 1')
  })
  it('counts the setup operations of that type', () => {
    expect(defaultOperationName('parallel_3d', setup(['parallel_3d', 'face']))).toBe('Parallel 2')
  })
})
