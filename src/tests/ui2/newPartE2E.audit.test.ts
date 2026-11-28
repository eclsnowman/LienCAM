// E2E audit (11-04), a new 2D part walked from Design home to Done:
//  1 it was named "Part 1" in a project that already had an imported "Part 1": the next free number
//    only skipped parts made in Design. It now skips every part's name.
//  2 after Done its own 2D row showed in the parts library a second time, as "Layer 1".
import { describe, it, expect } from 'vitest'
import { freePartName } from '../../ui2/model/newPart'
import { partsLibrary } from '../../ui2/model/partsLibraryModel'

describe('a new part gets a free name', () => {
  it('skips names other parts already use', () => {
    expect(freePartName('Part 1', new Set(['Part 1']))).toBe('Part 2')
    expect(freePartName('Part 1', new Set(['Part 1', 'Part 2', 'Part 3']))).toBe('Part 4')
    expect(freePartName('Part 1', new Set(['Plate']))).toBe('Part 1')
    expect(freePartName('Bracket', new Set(['Bracket']))).toBe('Bracket 1')
  })
})

describe('a part\'s own 2D row is not a second card', () => {
  it('lists the part once, not again as its layer', () => {
    const zero = { x: 0, y: 0, z: 0 }
    const project = {
      setups: [], workholding: undefined,
      modelItems: [{ id: 'mi', name: 'Part 2' }],
      geometry: [{ id: 'row', name: 'Part 2', format: 'sketch', partItemId: 'mi', position: zero, rotation: zero,
        layers2d: [{ id: 'L1', name: 'Layer 1', color: '#fff', visible: true }] }],
    }
    const names = partsLibrary(project as never).map(p => p.name)
    expect(names).toEqual(['Part 2'])
  })
})

describe('a setup bound to a stock lists only the parts in that stock', () => {
  it('Design home and the part bar read the same setup membership as Setup', () => {
    const zero = { x: 0, y: 0, z: 0 }
    const row = (id: string, stockId?: string) => ({ id, name: id, format: 'dxf', position: zero, rotation: zero, layers2d: [], stockId })
    const project = {
      workholding: undefined, modelItems: [],
      stocks: [{ id: 'st1', name: 'Stock 1' }],
      geometry: [row('inStock', 'st1'), row('elsewhere')],
      setups: [{ id: 's1', name: 'Setup 1', wcs: { label: 'G54', stockId: 'st1' }, operations: [] }],
    }
    const lib = partsLibrary(project as never)
    expect(lib.find(p => p.id === 'inStock')?.usedIn.map(c => c.setupId)).toEqual(['s1'])
    // before: without the project's stocks, every part read as in Setup 1
    expect(lib.find(p => p.id === 'elsewhere')?.usedIn).toEqual([])
  })
})
