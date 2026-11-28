// @vitest-environment jsdom
//
// M3 Help (H2): What's this? The Help menu's row (or Shift+F1) turns on a pick mode. The control
// under the pointer is outlined with a "<section> · click for Help" chip; a click opens that section
// and runs nothing; Escape leaves. A registry button carries its command's help key, a Properties
// card its card's, and a field with its own help glyph opens that glyph's help. The stop controls
// (E-STOP, Stop, Feed hold) still take the press. docs/ui/RULES.md, "Help".
import { describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createElement as h, Fragment } from 'react'
import '../../ui2/registry'
import { useHelpOpen } from '../../help/helpOpen'
import { helpFor } from '../../help/topicMap'
import { Button, FieldHelp, PropRow } from '../../components/kit'
import { HelpMenu } from '../../ui2/home/HelpMenu'
import { useCamStore } from '../../store'
import { workspaceRegistry } from '../../ui2/registry'
import { dialogStack } from '../../commands'

const requested = () => useHelpOpen.getState().requested
const KEY = 'operation.create.adaptive3d'

function openMenuRow(testId: string): HTMLElement | null {
  fireEvent.click(screen.getByTestId('ui2-help-menu'))
  return within(screen.getByTestId('ui2-help-menu-list')).queryByTestId(testId)
}

describe("M3 Help (H2): What's this?", () => {
  it('the Help menu offers it with Shift+F1, and Shift+F1 is the registered shortcut', () => {
    render(h(HelpMenu))
    const row = openMenuRow('ui2-help-whatsthis')
    expect(row).not.toBeNull()
    expect(row?.textContent).toContain("What's this?")
    expect(row?.textContent).toContain('Shift+F1')
    expect(workspaceRegistry.commandRegistry.get('help.whatsThis')?.shortcut).toBe('Shift+F1')
    cleanup()
  })

  it('a pick outlines the control, names its section, opens it on click and runs nothing; Escape leaves', async () => {
    act(() => { useCamStore.getState().closeModal(); useHelpOpen.getState().clearRequest() })
    const pressed = vi.fn()
    const stopped = vi.fn()
    const fieldHelp = vi.fn()
    render(h(Fragment, null,
      h(HelpMenu),
      h(Button, { kind: 'momentary', testId: 'probe-adaptive', label: 'Adaptive', commandId: KEY, onPress: pressed }),
      h('button', { type: 'button', 'data-testid': 'control-estop', onClick: stopped }, 'E-STOP'),
      h(PropRow, { label: 'Optimal load', testId: 'probe-row', help: { text: 'How much of the tool engages.', label: 'Help: Optimal load', onPress: fieldHelp },
        children: h('input', { 'data-testid': 'probe-field' }) }),
    ))
    // a registry button says which command it runs
    expect(screen.getByTestId('probe-adaptive').getAttribute('data-help-key')).toBe(`command:${KEY}`)

    // on from the menu
    fireEvent.click(openMenuRow('ui2-help-whatsthis') ?? document.body)
    expect(screen.queryByTestId('ui2-whatsthis-hint')).not.toBeNull()

    // hover: the chip names the section; a click opens it and the button does not run
    fireEvent.pointerMove(screen.getByTestId('probe-adaptive'))
    const topic = helpFor(`command:${KEY}`)?.topic
    expect(topic).toBe('adaptive-3d')
    expect(screen.getByTestId('ui2-whatsthis-chip').textContent).toBe('3D adaptive roughing · click for Help')
    expect(screen.getByTestId('ui2-whatsthis-outline')).toBeTruthy()
    fireEvent.pointerDown(screen.getByTestId('probe-adaptive'))
    fireEvent.click(screen.getByTestId('probe-adaptive'))
    expect(pressed).not.toHaveBeenCalled()
    expect(requested()?.topicId).toBe('adaptive-3d')
    expect(screen.queryByTestId('ui2-whatsthis-hint')).toBeNull()
    // off again: the button works
    fireEvent.click(screen.getByTestId('probe-adaptive'))
    expect(pressed).toHaveBeenCalledTimes(1)

    // a field with its own help glyph opens that help
    await act(async () => { await workspaceRegistry.commandRegistry.run('help.whatsThis', { workspace: 'toolpath' }) })
    expect(screen.queryByTestId('ui2-whatsthis-hint')).not.toBeNull()
    fireEvent.pointerMove(screen.getByTestId('probe-field'))
    expect(screen.getByTestId('ui2-whatsthis-chip').textContent).toBe('Optimal load · click for Help')
    fireEvent.click(screen.getByTestId('probe-field'))
    expect(fieldHelp).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('ui2-whatsthis-hint')).toBeNull()

    // Escape leaves without opening anything
    await act(async () => { await workspaceRegistry.commandRegistry.run('help.whatsThis', { workspace: 'toolpath' }) })
    act(() => { useHelpOpen.getState().clearRequest() })
    act(() => { dialogStack.handleEscape() })
    expect(screen.queryByTestId('ui2-whatsthis-hint')).toBeNull()
    expect(requested()).toBeNull()

    // E-STOP takes the press as always, and the mode ends
    await act(async () => { await workspaceRegistry.commandRegistry.run('help.whatsThis', { workspace: 'toolpath' }) })
    fireEvent.click(screen.getByTestId('control-estop'))
    expect(stopped).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('ui2-whatsthis-hint')).toBeNull()
    expect(requested()).toBeNull()
    cleanup()
  })

  it('a field help glyph says whether it opens help of its own', () => {
    render(h(PropRow, { label: 'Name', testId: 'plain-row', help: { text: 'The name.', label: 'Help: Name' }, children: h('input') }))
    const glyph = screen.getByTestId('plain-row').querySelector('[data-kit="FieldHelp"]')
    expect(glyph?.getAttribute('data-opens')).toBeNull()
    render(h(FieldHelp, { text: 'x', label: 'Help: x', onPress: () => {}, testId: 'opens-glyph' }))
    expect(screen.getByTestId('opens-glyph').getAttribute('data-opens')).toBe('true')
    cleanup()
  })
})
