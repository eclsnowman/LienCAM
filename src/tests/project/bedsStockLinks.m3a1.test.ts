// UI M3 lane A1: a setup with no saved part links lists the parts in its own stock, as the old
// UI's stock member list and box do, not every part in the project. Checked on the shipped Full
// Suite example: five stocks, each setup bound to one of them.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { Project } from '../../types'
import { partLinksOf, setupsLinkingPart } from '../../lib/project/beds'
import { derivedStockMembers } from '../../store/stockAssignment'

const project = JSON.parse(readFileSync('Example Projects/Full Suite.camproject', 'utf8')) as Project
const setup = (name: string) => project.setups.find(s => s.name === name)!
const names = (ids: string[]) => ids.map(id => project.geometry.find(g => g.id === id)!.name)
const linked = (name: string) => names(partLinksOf(project, setup(name)).map(l => l.partId))

describe('a setup reads the parts in its own stock (UI M3 A1)', () => {
  it('Setup 1 on Auto Stock 1 lists its three parts, not the parts in the other stocks', () => {
    expect(linked('Setup 1')).toEqual(['BootL', 'Leadscrew_Stepper_Mount', 'Plate'])
  })

  it('every setup lists exactly the members its stock shows', () => {
    for (const s of project.setups) {
      const stock = project.stocks!.find(x => x.id === s.wcs.stockId)!
      expect(linked(s.name), s.name).toEqual(derivedStockMembers(stock, project.geometry, project.stocks).map(g => g.name))
    }
    expect(linked('Setup 2')).toEqual(['Part 1'])
    expect(linked('Setup 4')).toEqual(['Extrude F1'])
  })

  it('a part is chipped only with the setups whose stock holds it', () => {
    expect(setupsLinkingPart(project, project.geometry.find(g => g.name === 'Part 1')!.id).map(s => s.name)).toEqual(['Setup 2'])
    expect(setupsLinkingPart(project, project.geometry.find(g => g.name === 'Plate')!.id).map(s => s.name)).toEqual(['Setup 1'])
  })
})
