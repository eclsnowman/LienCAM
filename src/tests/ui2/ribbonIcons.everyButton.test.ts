// The owner 11-02 ("one design language"): every ribbon button draws an icon. Toolpath's Post showed its
// word alone between the icon tiles of Generate and Export G-code. Design (sketch, model) is held for
// the one-part-editor plan, so this covers the other workspaces; extend it when Design reopens.
import { describe, expect, it } from 'vitest'

const { workspaceRegistry } = await import('../../ui2/registry/default')
const { ribbonLook } = await import('../../ui2/shell/ribbonLook')

describe('every ribbon button has an icon', () => {
  it('resolves an icon for each action in Setup, Toolpath, Simulate and Control, every mode', () => {
    const DESIGN = new Set(['sketch', 'model', 'design', 'part'])
    const bare = workspaceRegistry.ribbonPlaces()
      .filter(({ workspace }) => !DESIGN.has(workspace))
      .filter(({ action }) => ribbonLook(action, action.commandId === undefined ? undefined : workspaceRegistry.commandRegistry.get(action.commandId)).icon === undefined)
      .map(({ workspace, group, action }) => `${workspace}/${group.id}/${action.id}`)
    expect(bare).toEqual([])
  })
})
