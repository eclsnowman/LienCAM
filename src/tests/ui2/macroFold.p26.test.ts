// Plan P2-6: Control macros - a long name gets the cells it needs, the column shows the rows it has
// room for, and the rest wait behind "N more".
import { describe, expect, it } from 'vitest'
import { fitRows, layoutMacros, macroSpan } from '../../ui2/control/macroFold'

describe('macroSpan', () => {
  it('gives a name that fits one cell one cell, a longer one as many as it needs, never past the row', () => {
    expect(macroSpan(70, 80, 6, 3)).toBe(1)
    expect(macroSpan(120, 80, 6, 3)).toBe(2)
    expect(macroSpan(200, 80, 6, 3)).toBe(3)
    expect(macroSpan(900, 80, 6, 3)).toBe(3)
  })
})

describe('layoutMacros', () => {
  it('shows every macro with no toggle when they fit', () => {
    const l = layoutMacros([1, 1, 1, 1, 1, 1], 3, 2, false)
    expect(l.shown).toEqual([0, 1, 2, 3, 4, 5])
    expect(l.toggle).toBeNull()
    expect(l.rows).toBe(2)
  })

  it('folds the last macros behind "more" in the last cell when the rows run out', () => {
    const l = layoutMacros([1, 1, 1, 1, 1, 1, 1, 1], 3, 2, false)
    expect(l.shown).toEqual([0, 1, 2, 3, 4])
    expect(l.toggle).toEqual({ row: 2, col: 3, span: 1 })
  })

  it('lets a later short name fill the hole a long one leaves rather than leave a cell empty', () => {
    // a 2-wide name second: [0][1 1] / [2 2][more] would leave nothing empty
    const l = layoutMacros([1, 2, 2, 2, 1], 3, 2, false)
    expect(l.toggle).toEqual({ row: 2, col: 3, span: 1 })
    const used = l.cells.reduce((n, c) => n + c.span, 0) + 1
    expect(used).toBe(6)
    expect(l.shown).toEqual([0, 1, 2])
  })

  it('opened, shows every macro with "Less" in the last cell', () => {
    const l = layoutMacros([1, 1, 1, 1, 1, 1, 1, 1], 3, 2, true)
    expect(l.shown).toHaveLength(8)
    expect(l.toggle).toEqual({ row: 3, col: 3, span: 1 })
  })

  it('always shows the kept buttons (Stop while a macro runs)', () => {
    const l = layoutMacros([1, 1, 1, 1, 1, 1, 1, 1], 3, 1, false, 1)
    expect(l.shown).toContain(7)
    expect(l.shown).toHaveLength(2)
  })

  it('never places two buttons in one cell', () => {
    const spans = [1, 3, 2, 1, 2, 1, 1, 2, 1, 3, 1]
    for (const open of [false, true]) {
      const l = layoutMacros(spans, 3, 3, open)
      const seen = new Set<string>()
      for (const c of [...l.cells, ...(l.toggle ? [l.toggle] : [])]) {
        for (let k = c.col; k < c.col + c.span; k++) {
          const key = `${c.row}:${k}`
          expect(seen.has(key)).toBe(false)
          seen.add(key)
        }
        expect(c.col + c.span - 1).toBeLessThanOrEqual(3)
      }
    }
  })
})

describe('fitRows', () => {
  it('adds whole rows of spare height and takes rows off when the column runs over', () => {
    expect(fitRows(2, 30, 36)).toBe(2)
    expect(fitRows(2, 80, 36)).toBe(4)
    expect(fitRows(4, -10, 36)).toBe(3)
    expect(fitRows(1, -200, 36)).toBe(1)
  })
})
