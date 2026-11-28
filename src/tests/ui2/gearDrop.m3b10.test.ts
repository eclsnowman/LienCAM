// M3 (B10): a dragged piece of table gear lands on its kind of mate: the nearest grid hole (of the
// table, or of the plate it sits on), the nearest T-slot at the dropped distance along it, or the
// nearest table corner. Gear with no mate, typed numbers, or a hold-down is left where it was put.
import { describe, expect, it } from 'vitest'
import type { Project, WorkholdingInstance } from '../../types'
import type { TableMate } from '../../types/beds'
import { gearDrop, snapTarget } from '../../lib/workholding/gearDrop'
import { holeName, tableLayoutOf } from '../../lib/workholding/tableMates'

const table = tableLayoutOf({ travel: { x: 600, y: 400, z: 100 } } as never)
const at = (x: number, y: number) => ({ position: { x, y, z: 0 }, rotation: { x: 0, y: 0, z: 0 } })

function project(mate: TableMate | undefined, kind: 'vise' | 'clamp' = 'vise'): { project: Project; vise: WorkholdingInstance } {
  const vise = { id: 'vise-1', definitionId: 'd', definitionRevision: 1, setupScope: { kind: 'all' }, worldPose: at(0, 0), jointValuesMm: {}, ...(mate ? { tableMate: mate } : {}) } as WorkholdingInstance
  const p = {
    geometry: [], setups: [{ id: 's1' }], activeSetupId: 's1', machine: { travel: { x: 600, y: 400, z: 100 } },
    beds: [{ id: 'bed-1', name: 'Bed 1', setupIds: ['s1'], tableItemIds: kind === 'vise' ? ['vise-1'] : [] }],
    workholding: { definitions: [{ id: 'd', revision: 1, name: 'Vise 1', kind, components: [] }], instances: [vise] },
  } as unknown as Project
  return { project: p, vise }
}

describe('where dragged table gear lands (M3 B10)', () => {
  it('gear on a grid hole goes to the hole nearest the drop', () => {
    const { project: p, vise } = project({ target: { kind: 'grid-hole', hole: 'A1' }, locked: true })
    // holes from (25, 25) every 50 mm: (128, 73) is nearest column 2, row 1
    expect(snapTarget(p, vise, at(128, 73), table)).toEqual({ kind: 'grid-hole', hole: holeName(2, 1) })
  })

  it('gear on a T-slot goes to the nearest slot, at the dropped distance along it', () => {
    const { project: p, vise } = project({ target: { kind: 't-slot', slot: 0, alongMm: 10 }, locked: true })
    const nearest = table.slots.reduce((b, s) => (Math.abs(s.y - 290) < Math.abs(b.y - 290) ? s : b))
    expect(snapTarget(p, vise, at(212.4, 290), table)).toEqual({ kind: 't-slot', slot: nearest.index, alongMm: 212 })
  })

  it('gear in a table corner goes to the nearest corner', () => {
    const { project: p, vise } = project({ target: { kind: 'table-corner', corner: 'x-min-y-min' }, locked: true })
    expect(snapTarget(p, vise, at(550, 350), table)).toEqual({ kind: 'table-corner', corner: 'x-max-y-max' })
    expect(snapTarget(p, vise, at(40, 380), table)).toEqual({ kind: 'table-corner', corner: 'x-min-y-max' })
  })

  it('gear with no mate or typed numbers stays where it is dropped; so does a hold-down', () => {
    expect(gearDrop(project(undefined).project, 'vise-1', at(128, 73), () => table)).toBeNull()
    expect(gearDrop(project({ target: { kind: 'typed' }, locked: true }).project, 'vise-1', at(128, 73), () => table)).toBeNull()
    expect(gearDrop(project({ target: { kind: 'grid-hole', hole: 'A1' }, locked: true }, 'clamp').project, 'vise-1', at(128, 73), () => table)).toBeNull()
  })

  it('a drop names the mate, the active setup and the bed the gear is on', () => {
    const drop = gearDrop(project({ target: { kind: 'grid-hole', hole: 'A1' }, locked: true }).project, 'vise-1', at(128, 73), () => table)
    expect(drop).toEqual({ target: { kind: 'grid-hole', hole: holeName(2, 1) }, setupId: 's1', bedId: 'bed-1' })
  })
})
