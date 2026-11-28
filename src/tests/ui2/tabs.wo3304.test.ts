// WO-3304 (lane B5): the four tabs over the registry's workspaces. A registration may name 'design' and
// it appears in both of Design's workspaces (Sketch and Model); every other scope is as it was.
import { describe, expect, it } from 'vitest'
import { TABS, TAB_WORKSPACES, WORKSPACES, tabOf } from '../../commands'
import { createDefaultRegistry, scopeIncludes } from '../../ui2/registry'

describe('WO-3304 four tabs', () => {
  it('names Setup, Design, Toolpath and Control, and every workspace belongs to exactly one tab', () => {
    expect([...TABS]).toEqual(['setup', 'design', 'toolpath', 'control'])
    const owned = TABS.flatMap(t => TAB_WORKSPACES[t])
    expect([...owned].sort()).toEqual([...WORKSPACES].sort())
    expect(new Set(owned).size).toBe(WORKSPACES.length)
    expect(tabOf('sketch')).toBe('design')
    expect(tabOf('model')).toBe('design')
    expect(tabOf('simulate')).toBe('toolpath')
    expect(tabOf('control')).toBe('control')
  })

  it("a 'design' scope reaches Sketch and Model and nothing else", () => {
    const reached = WORKSPACES.filter(w => scopeIncludes('design', w))
    expect(reached).toEqual(['sketch', 'model'])
    expect(WORKSPACES.filter(w => scopeIncludes(['setup', 'design'], w))).toEqual(['setup', 'sketch', 'model'])
    expect(WORKSPACES.filter(w => scopeIncludes('toolpath', w))).toEqual(['toolpath'])
  })

  it("a ribbon group registered for 'design' shows in the Sketch and Model ribbons", () => {
    const registry = createDefaultRegistry({ modules: {} })
    registry.register({
      owner: 'design',
      ribbonGroups: [{ id: 'design-group', workspace: 'design', order: 300, captionKey: 'ui2-shell.wo3285:groupOutput', actions: [] }],
    })
    for (const w of ['sketch', 'model'] as const) expect(registry.ribbonGroups(w).map(g => g.id)).toContain('design-group')
    for (const w of ['setup', 'toolpath', 'simulate', 'control'] as const) expect(registry.ribbonGroups(w).map(g => g.id)).not.toContain('design-group')
  })
})
