// @vitest-environment jsdom
//
// Workflow review B-06 (a): linear Body copies (WO-3246) was a button of the old Model rail only.
// The runtime registered no model.* command for it, so the New UI ribbon never drew it and command
// search said 'No command matches'. It is a Create button now, with its own solid icon, over the
// same rail tool (so the press, availability and dialog are WO-3246's).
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
import { UI2_ICON_IDS } from '../../components/icons/ui2'

afterEach(cleanup)

describe('B-06 (a): Body copies is reachable from the Model ribbon', () => {
  it('the app registry places Body copies as a Create button over the runtime\'s model.bodyCopies', () => {
    const place = workspaceRegistry.ribbonPlaces().find(p => p.action.commandId === 'model.bodyCopies')
    expect(place, 'Body copies has no ribbon place').toBeDefined()
    expect(place?.workspace).toBe('model')
    expect(place?.group.id).toBe('model-create')
    expect(place?.action.form).not.toBe('menu')
    const command = MODEL_TOOL_COMMANDS.find(c => c.id === 'model.bodyCopies')
    expect(command, 'the runtime registers model.bodyCopies over the rail tool').toBeDefined()
    expect(resolveMessage(command!.labelKey)).toBe('Body copies')
    expect(resolveMessage(toolWordKey('bodyCopies'))).toBe('Body copies')
    expect(RIBBON_LOOK.get('model.bodyCopies')).toEqual({ icon: 'body-copies', more: true })
    expect(UI2_ICON_IDS).toContain('body-copies')
  })

  it('command search finds "copies" and runs model.bodyCopies', () => {
    const registry = createWorkspaceRegistry()
    registry.register(shellRegistration)
    registry.register(registration)
    const ran: string[] = []
    const commands: CommandSpec[] = MODEL_TOOLS.map(t => ({
      id: modelCommandId(t.id), labelKey: toolWordKey(t.word), icon: t.icon, place: 'model', group: t.group, kind: 'momentary',
      availability: () => READY, run: () => { ran.push(modelCommandId(t.id)) },
    }))
    registry.register({ owner: 'body-copies-test', commands })
    render(<WorkspaceRegistryProvider registry={registry}><CommandSearch folded={false} /></WorkspaceRegistryProvider>)
    fireEvent.change(screen.getByTestId('ui2-search-field').querySelector('input') ?? screen.getByTestId('ui2-search-field'), { target: { value: 'copies' } })
    const hit = screen.getByTestId('ui2-search-result-bodyCopies')
    expect(hit.textContent).toContain('Body copies')
    fireEvent.click(hit)
    expect(ran).toEqual(['model.bodyCopies'])
  })
})
