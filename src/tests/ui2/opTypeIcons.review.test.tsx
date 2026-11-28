// @vitest-environment jsdom
//
// Architect capture review (11-04) of icon audit item 4: in the New Operation dialog several
// operation types shared one glyph (Pocket, Bore and Scallop one circle; Engrave, Slot and Pencil one
// pen; Contour and V-Carve one triangle; Operator stop and Run macro one hand). In the New UI each
// type card now draws the icon the Toolpath ribbon and the operations list draw for that operation
// (ui2/toolpath/opTypes.ts, registration.tsx), so every type has its own picture. Classic keeps the
// stock icons.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { UI2_ICON_IDS } from '../../components/icons/ui2'
import { GRID_2D, GRID_3D } from '../../ui2/toolpath/opTypes'


const body = readFileSync(path.resolve('src/components/modals/NewOperationModalBody.tsx'), 'utf8')
const grid = body.slice(body.indexOf("tx('NewOperationModalBody.Operation_type')"), body.indexOf('{machineActionKind === \'run_macro\''))

afterEach(() => { cleanup();  })

describe('New Operation dialog: one icon per operation type', () => {
  it('every type card draws its own ribbon icon (no shared picture, no bare stock icon)', () => {
    const ids = [...grid.matchAll(/<OpTypeIcon id="([a-z0-9-]+)"/g)].map(m => m[1])
    expect(ids.length).toBe(17)
    expect(new Set(ids).size).toBe(ids.length)
    expect(grid).toContain("<OpTypeIcon id={kind === 'operator_stop' ? 'op-stop' : 'macro'}")
    // every stock icon in the grid sits inside an OpTypeIcon (the Classic fallback)
    expect(grid.match(/^\s*<[A-Z][A-Za-z]+ size=\{24\} \/>/gm) ?? []).toEqual([])
    for (const id of [...ids, 'op-stop', 'macro']) expect(UI2_ICON_IDS, id).toContain(id)
  })

  it('uses the ribbon icon of each operation the ribbon lists', () => {
    const at = (type: string) => {
      const m = new RegExp(`selectOperationType\\('${type}'\\)[\\s\\S]{0,200}?<OpTypeIcon id="([a-z0-9-]+)"`).exec(grid)
      return m?.[1]
    }
    // (the ribbon's pattern op is not a card in this dialog)
    const listed = [...GRID_2D, ...GRID_3D].filter(op => grid.includes(`selectOperationType('${op.type}')`))
    expect(listed.length).toBe(16)
    for (const op of listed) expect(at(op.type), op.type).toBe(op.icon)
  })

  it('draws the kit icon in the New UI', async () => {
    const { OpTypeIcon } = await import('../../components/modals/OpTypeIcon')

    const ui2 = render(<OpTypeIcon id="pocket" stock={<svg data-testid="stock" />} />)
    expect(ui2.container.querySelector('.kit-icon[data-icon="pocket"] svg')).not.toBeNull()
    expect(ui2.queryByTestId('stock')).toBeNull()

  })
})
