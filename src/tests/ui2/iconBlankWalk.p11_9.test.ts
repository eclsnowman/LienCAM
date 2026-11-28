// P11-9 (WO-3484/3485): no blank icon anywhere a ribbon or menu draws one. The older check
// (ribbonIcons.everyButton) skips Design and every mode's band; this one walks every workspace, every
// mode's band and its Exit group, and every command a menu row can show, and fails on an icon slot that
// would draw the kit placeholder square (an id outside both icon sets) or nothing at all.
import { describe, expect, it } from 'vitest'
import { UI2_ICON_IDS } from '../../components/icons/ui2'
import { CHROME_GLYPHS } from '../../components/kit/actions/chromeGlyphs'

const { workspaceRegistry } = await import('../../ui2/registry/default')
const { ribbonLook } = await import('../../ui2/shell/ribbonLook')
const { WORKSPACES } = await import('../../commands/types')

const drawable = (id: string | undefined): boolean =>
  id !== undefined && (UI2_ICON_IDS.includes(id) || Object.hasOwn(CHROME_GLYPHS, id))

function walkRibbon(): { place: string; icon: string | undefined }[] {
  const out: { place: string; icon: string | undefined }[] = []
  for (const workspace of WORKSPACES) {
    const modes = [undefined, ...workspaceRegistry.modes(workspace)]
    for (const mode of modes) {
      if (mode !== undefined) workspaceRegistry.enterMode(mode.id)
      try {
        for (const group of workspaceRegistry.ribbonGroups(workspace)) {
          for (const action of group.actions) {
            const command = action.commandId === undefined ? undefined : workspaceRegistry.commandRegistry.get(action.commandId)
            out.push({ place: `${workspace}${mode ? `[${mode.id}]` : ''}/${group.id}/${action.id}`, icon: ribbonLook(action, command).icon })
          }
        }
      } finally {
        if (mode !== undefined) workspaceRegistry.exitMode(workspace)
      }
    }
  }
  return out
}

describe('P11-9: no blank icon in any band or menu', () => {
  it('draws an icon on every ribbon button, Design and every mode included', () => {
    const places = walkRibbon()
    expect(places.length).toBeGreaterThan(150)
    expect(places.filter(p => !drawable(p.icon)).map(p => p.place)).toEqual([])
  })

  it('names a drawable icon on every registered command that names one (a menu row draws it at 16 px)', () => {
    const bad = workspaceRegistry.commandRegistry.list()
      .filter(c => c.icon !== undefined && !drawable(c.icon))
      .map(c => `${c.id}: ${c.icon}`)
    expect(bad).toEqual([])
  })
})
