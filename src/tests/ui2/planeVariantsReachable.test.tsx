// @vitest-environment jsdom
//
// 11-03 (restore lane): Plane at angle had no way in from the New UI. Its tool (and Midplane, Plane
// through and Tangent plane) was declared in the Model tools with the ribbon off, so the Construct
// group drew no entry for it and command search, which lists the ribbon's places, could not find it
// either; the in-view angle arc (#358) was out of reach. Each plane variant is now an entry of the
// Construct caption's ▾ menu, which keeps it in the ribbon's places and so in command search.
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

const VARIANTS = ['anglePlane', 'midplane', 'planeThrough', 'tangentPlane'] as const

afterEach(cleanup)

describe('plane variants are reachable from the New UI', () => {
  it('the app registry places every plane variant in Model > Construct, under the Plane button', () => {
    const places = workspaceRegistry.ribbonPlaces()
    for (const id of VARIANTS) {
      const place = places.find(p => p.action.commandId === modelCommandId(id))
      expect(place, `${id} has no ribbon place`).toBeDefined()
      expect(place?.workspace).toBe('model')
      expect(place?.group.id).toBe('model-construct')
      // repinned LATER-6 (rule 7, the owner's 11-22 tryout found only Plane): every variant is a row of
      // the one Plane button's drop-down (a stack), no longer hidden in the caption menu
      expect(place?.action.stack).toBe('plane')
    }
    // the runtime registers each one, so the entry runs a real command
    const registered = new Set(MODEL_TOOL_COMMANDS.map(c => c.id))
    for (const id of VARIANTS) expect(registered.has(modelCommandId(id)), id).toBe(true)
  })

  it('command search finds "Plane at angle" and runs model.anglePlane', () => {
    const registry = createWorkspaceRegistry()
    registry.register(shellRegistration)
    registry.register(registration)
    const ran: string[] = []
    const commands: CommandSpec[] = MODEL_TOOLS.map(t => ({
      id: modelCommandId(t.id), labelKey: toolWordKey(t.word), icon: t.icon, place: 'model', group: t.group, kind: 'momentary',
      availability: () => READY, run: () => { ran.push(modelCommandId(t.id)) },
    }))
    registry.register({ owner: 'plane-test', commands })
    expect(resolveMessage(toolWordKey('anglePlane'))).toBe('Plane at angle')

    render(<WorkspaceRegistryProvider registry={registry}><CommandSearch folded={false} /></WorkspaceRegistryProvider>)
    fireEvent.change(screen.getByTestId('ui2-search-field').querySelector('input') ?? screen.getByTestId('ui2-search-field'), { target: { value: 'angle' } })
    const hit = screen.getByTestId('ui2-search-result-anglePlane')
    expect(hit.textContent).toContain('Plane at angle')
    fireEvent.click(hit)
    expect(ran).toEqual(['model.anglePlane'])
  })
})
