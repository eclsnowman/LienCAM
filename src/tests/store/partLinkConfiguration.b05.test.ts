// B-05 slice 2: a placed copy's configuration is saved on its part link (PartLink.configurationId,
// Architect YES on #474 with this condition: "Keep the literal old-fingerprint test that proves a
// one-configuration project is byte-identical").
import * as fs from 'node:fs'
import * as path from 'node:path'
import { describe, expect, it } from 'vitest'

import { withPartLinkPatched } from '../../lib/project/partLinks'
import { migrateProjectData } from '../../store/migrations/projectMigrations'
import type { Project } from '../../types'

function fullSuite(): Project {
  const raw = JSON.parse(fs.readFileSync(path.resolve('Example Projects/Full Suite.camproject'), 'utf8'))
  return migrateProjectData(raw.project ?? raw) as Project
}


describe('B-05 slice 2: PartLink.configurationId', () => {
  it('a link keeps its configuration; going back to the default removes the key again', () => {
    const project = fullSuite()
    const setup = project.setups[0]
    // Full Suite's links are derived (not saved); an empty patch gives them as saved links
    const links = withPartLinkPatched(project, setup, '', {})
    expect(links.length).toBeGreaterThan(0)
    const linkId = links[0].id
    const before = JSON.stringify(links)
    const short = withPartLinkPatched(project, setup, linkId, { configurationId: 'short' })
    expect(short.find(l => l.id === linkId)?.configurationId).toBe('short')
    const back = withPartLinkPatched(project, { ...setup, partLinks: short }, linkId, { configurationId: null })
    expect(back.find(l => l.id === linkId)).not.toHaveProperty('configurationId')
    expect(JSON.stringify(back)).toBe(before)
  })

  it('a saved choice survives a save and reopen (the load boundary keeps the key)', () => {
    const project = fullSuite()
    const setup = project.setups[0]
    const links = withPartLinkPatched(project, setup, '', {})
    const saved = { ...project, setups: [{ ...setup, partLinks: withPartLinkPatched(project, setup, links[0].id, { configurationId: 'short' }) }, ...project.setups.slice(1)] }
    const reopened = migrateProjectData(JSON.parse(JSON.stringify(saved))) as Project
    expect(reopened.setups[0].partLinks?.[0].configurationId).toBe('short')
  })
})
