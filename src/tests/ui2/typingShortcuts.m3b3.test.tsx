// @vitest-environment jsdom
//
// M3-B3 fix7 (new-user audit round 2, A7): a bare key never runs a shortcut while the operator is
// still typing. Tab out of a number field to the card's next button and type "0.2": the "2" stays
// in the card, it does not switch to Design. The same holds for any control of a card that holds a
// field, and for the page right after a field let go of focus, until a click or the next focus move.
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createCommandRegistry, createDialogStack, createShortcutManager, installShortcutListener, READY,
  type CommandId, type CommandSpec,
} from '../../commands'
import { Card } from '../../components/kit/surfaces'
import type { MessageKey } from '../../notices'

let uninstall = () => {}
afterEach(() => { uninstall(); uninstall = () => {}; cleanup(); document.body.innerHTML = '' })

function setup() {
  const reg = createCommandRegistry()
  const design = vi.fn(), search = vi.fn()
  const spec = (id: CommandId, run: () => void): CommandSpec => ({
    id, labelKey: `app-shell-settings-menus:${id}` as MessageKey, place: 'global', group: 'workspace', kind: 'momentary',
    availability: () => READY, run,
  })
  reg.register(spec('workspace.design', design))
  reg.register(spec('global.search', search))
  const keys = createShortcutManager({ registry: reg, dialogs: createDialogStack(), context: () => ({ workspace: 'toolpath' }) })
  keys.bind('2', 'workspace.design')
  keys.bind('Mod+K', 'global.search')
  uninstall = installShortcutListener(document, keys)
  return { design, search }
}

const press = (target: EventTarget, init: KeyboardEventInit) => {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(e)
  return e.defaultPrevented
}
const flush = async () => { for (let i = 0; i < 4; i++) await Promise.resolve() }
const byId = (id: string) => document.getElementById(id) as HTMLElement

function OperationCard() {
  return (
    <>
      <Card title="Pocket 1">
        <input id="depth" type="number" defaultValue="1" />
        <button id="help" type="button" aria-label="Help">?</button>
        <button id="apply" type="button">Apply</button>
      </Card>
      <Card title="Show">
        <button id="plain" type="button">Toggle</button>
      </Card>
      <button id="outside" type="button">Outside</button>
    </>
  )
}

describe('M3-B3 fix7: bare digit shortcuts never fire while typing', () => {
  it('Tab from a number field to the card help button, then "2", stays in the card', async () => {
    const { design } = setup()
    render(<OperationCard />)
    const help = byId('help')
    byId('depth').focus()
    expect(press(byId('depth'), { key: '2' })).toBe(false)
    help.focus()
    expect(document.activeElement).toBe(help)
    expect(press(help, { key: '2' })).toBe(false)
    await flush()
    expect(design).not.toHaveBeenCalled()
  })

  it('a control of a card that holds a field keeps bare keys; a card without a field and the page do not', async () => {
    const { design } = setup()
    render(<OperationCard />)
    byId('apply').focus()
    expect(press(byId('apply'), { key: '2' })).toBe(false)
    byId('plain').focus()
    expect(press(byId('plain'), { key: '2' })).toBe(true)
    byId('outside').focus()
    expect(press(byId('outside'), { key: '2' })).toBe(true)
    await flush()
    expect(design).toHaveBeenCalledTimes(2)
  })

  it('after a field lets go of focus, the next focus move or a click gives the keys back', async () => {
    const { design } = setup()
    render(<OperationCard />)
    byId('depth').focus()
    byId('outside').focus()
    expect(press(byId('outside'), { key: '2' })).toBe(false)
    byId('plain').focus()
    expect(press(byId('plain'), { key: '2' })).toBe(true)
    byId('depth').focus()
    byId('outside').focus()
    byId('outside').dispatchEvent(new Event('pointerdown', { bubbles: true }))
    expect(press(byId('outside'), { key: '2' })).toBe(true)
    byId('depth').focus()
    byId('depth').blur()
    expect(document.activeElement).toBe(document.body)
    expect(press(document.body, { key: '2' })).toBe(false)
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    expect(press(document.body, { key: '2' })).toBe(true)
    await flush()
    expect(design).toHaveBeenCalledTimes(3)
  })

  it('Escape and Mod chords still work from a card form; a tree row in a card with a filter field keeps its keys', async () => {
    const { design, search } = setup()
    render(
      <>
        <OperationCard />
        <Card title="Browser">
          <input id="filter" type="text" />
          <div data-kit="BrowserRow" role="treeitem" tabIndex={-1} id="row">Pocket 1</div>
        </Card>
      </>,
    )
    byId('apply').focus()
    expect(press(byId('apply'), { key: 'k', ctrlKey: true })).toBe(true)
    byId('row').focus()
    expect(press(byId('row'), { key: '2' })).toBe(true)
    await flush()
    expect(search).toHaveBeenCalledTimes(1)
    expect(design).toHaveBeenCalledTimes(1)
  })
})
