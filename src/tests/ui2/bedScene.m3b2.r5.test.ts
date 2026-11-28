// UI M3 lane B2, round 5 (UI-debt ratchet): the 3D view's keys run through the New UI's one
// shortcut listener as commands, not key listeners of the view's own. Escape clears the selected
// part or stock; Shift+F10 and the menu key open the selected part's right-click menu.
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined })
// a browser always has HTMLElement; the Escape command checks the focused element against it (A-03)
vi.stubGlobal('HTMLElement', class {})
vi.stubGlobal('document', { activeElement: null, body: null, documentElement: { setAttribute: () => undefined, removeAttribute: () => undefined }, querySelector: () => null })

const { useCamStore } = await import('../../store')
const { registration } = await import('../../ui2/view/registration')

const command = (shortcut: string) => (registration.commands ?? []).find(c => c.shortcut === shortcut)

describe('the view keys as commands (UI M3 B2)', () => {
  it('Escape clears the selected part in a workspace with the view, and not in Control', async () => {
    const escape = command('Escape')
    expect(escape?.id).toBe('view.clearSelection')
    useCamStore.setState(s => ({ viewer: { ...s.viewer, selectedGeometryId: 'bracket' } }))
    await escape!.run({ workspace: 'control' })
    expect(useCamStore.getState().viewer.selectedGeometryId).toBe('bracket')
    await escape!.run({ workspace: 'toolpath' })
    expect(useCamStore.getState().viewer.selectedGeometryId).toBeNull()
  })

  it('Shift+F10 and the menu key are commands; the view adds no key listener of its own', () => {
    expect(command('Shift+F10')?.id).toBe('view.selectionMenu')
    expect(command('ContextMenu')?.id).toBe('view.selectionMenuKey')
    const own = ['src/ui2/view/ViewMenuBridge.tsx', 'src/ui2/view/BedSceneSync.tsx']
      .map(f => readFileSync(f, 'utf8'))
      .join('\n')
    expect(own).not.toMatch(/addEventListener\(\s*['"]keydown['"]/)
  })
})
