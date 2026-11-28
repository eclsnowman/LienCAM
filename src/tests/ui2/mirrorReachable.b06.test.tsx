// @vitest-environment jsdom
//
// Workflow review B-06 (step 1): body Mirror (WO-3244/3245) was registered by the runtime as
// model.mirror but had no Model tools row, so the Modify group never drew it and command search,
// which lists the ribbon's places, said 'No command matches'. It is a Modify button now.
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { READY, type CommandSpec } from '../../commands/types'
import { resolveMessage } from '../../notices'
import { createWorkspaceRegistry, WorkspaceRegistryProvider } from '../../ui2/registry'
import { shellRegistration } from '../../ui2/registry/builtin'
import { workspaceRegistry } from '../../ui2/registry/default'
import { CommandSearch } from '../../ui2/shell/RibbonBand'
import { MODEL_TOOLS, modelCommandId, toolWordKey } from '../../ui2/model/modelTools'
import { registration } from '../../ui2/model/registration'
import { MODEL_TOOL_COMMANDS } from '../../components/model3d/runtime/modelRuntimeCommands'
import { RIBBON_LOOK } from '../../ui2/shell/ribbonLook'

afterEach(cleanup)

describe('B-06: Mirror is reachable from the Model ribbon', () => {
  it('the app registry places Mirror as a Modify button over the runtime\'s model.mirror', () => {
    const place = workspaceRegistry.ribbonPlaces().find(p => p.action.commandId === 'model.mirror')
    expect(place, 'Mirror has no ribbon place').toBeDefined()
    expect(place?.workspace).toBe('model')
    expect(place?.group.id).toBe('model-modify')
    expect(place?.action.form).not.toBe('menu')
    expect(MODEL_TOOL_COMMANDS.some(c => c.id === 'model.mirror')).toBe(true)
    expect(resolveMessage(toolWordKey('mirror'))).toBe('Mirror')
    // full size with its icon, last of Modify's less used tools (a bare label sat among the main ones)
    // Repinned (rule 7, 11-04): its icon is the solid body-mirror, not the sketch flat 'mirror'
    // (WO-3383: one register per band, no drawing shared with Sketch's Mirror)
    expect(RIBBON_LOOK.get('model.mirror')).toEqual({ icon: 'body-mirror', more: true })
  })

  it('command search finds "Mirror" and runs model.mirror', () => {
    const registry = createWorkspaceRegistry()
    registry.register(shellRegistration)
    registry.register(registration)
    const ran: string[] = []
    const commands: CommandSpec[] = MODEL_TOOLS.map(t => ({
      id: modelCommandId(t.id), labelKey: toolWordKey(t.word), icon: t.icon, place: 'model', group: t.group, kind: 'momentary',
      availability: () => READY, run: () => { ran.push(modelCommandId(t.id)) },
    }))
    registry.register({ owner: 'mirror-test', commands })
    render(<WorkspaceRegistryProvider registry={registry}><CommandSearch folded={false} /></WorkspaceRegistryProvider>)
    fireEvent.change(screen.getByTestId('ui2-search-field').querySelector('input') ?? screen.getByTestId('ui2-search-field'), { target: { value: 'mirror' } })
    const hit = screen.getByTestId('ui2-search-result-mirror')
    expect(hit.textContent).toContain('Mirror')
    fireEvent.click(hit)
    expect(ran).toEqual(['model.mirror'])
  })

  it("Pattern's unavailable reason names the Steps list the New UI shows, and what to press", () => {
    const reason = resolveMessage('feature-pattern.wo3247:railNeedsHole')
    expect(reason).toContain(resolveMessage('ui2-design.s5:sectionSteps'))
    expect(reason).toContain(resolveMessage(toolWordKey('featurePattern')))
    expect(reason).not.toContain('feature tree')
  })
})
