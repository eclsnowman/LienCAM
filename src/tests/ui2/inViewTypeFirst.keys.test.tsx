// @vitest-environment jsdom
//
// In-view handles, type-first: while a tool shows a value box in the view, a digit typed with no
// field focused starts a value in that box instead of running the digit's shortcut. The key comes
// through the one shortcut manager (the app's type-ahead); the handles add no keydown listener.
import { cleanup, render } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createCommandRegistry, createDialogStack, createShortcutManager, createTypeAhead, installShortcutListener, READY,
  useTypeAhead, type CommandId, type CommandSpec, type TypeAhead,
} from '../../commands'
import type { MessageKey } from '../../notices'

let uninstall = () => {}
afterEach(() => { uninstall(); uninstall = () => {}; cleanup(); document.body.innerHTML = '' })

function setup() {
  const reg = createCommandRegistry()
  const design = vi.fn()
  const spec = (id: CommandId, run: () => void): CommandSpec => ({
    id, labelKey: `app-shell-settings-menus:${id}` as MessageKey, place: 'global', group: 'workspace', kind: 'momentary',
    availability: () => READY, run,
  })
  reg.register(spec('workspace.design', design))
  const dialogs = createDialogStack()
  const typeAhead = createTypeAhead()
  const keys = createShortcutManager({ registry: reg, dialogs, typeAhead, context: () => ({ workspace: 'model' }) })
  keys.bind('2', 'workspace.design')
  uninstall = installShortcutListener(document, keys)
  return { design, dialogs, typeAhead }
}

/** The in-view box: claims digits while shown and puts them into its field. */
function Box({ typeAhead, shown }: { typeAhead: TypeAhead; shown: boolean }) {
  useTypeAhead(shown, key => {
    if (!/^[0-9.,-]$/.test(key)) return false
    const input = document.getElementById('box') as HTMLInputElement
    input.focus()
    input.value = key
    return true
  }, typeAhead)
  return <input id="box" defaultValue="15" />
}

const press = (init: KeyboardEventInit) => {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  document.body.dispatchEvent(e)
  return e.defaultPrevented
}
const flush = async () => { for (let i = 0; i < 4; i++) await Promise.resolve() }
const box = () => document.getElementById('box') as HTMLInputElement

describe('in-view type-first through the one shortcut manager', () => {
  it('a digit typed with a box up starts the value there and switches no workspace', async () => {
    const { design, typeAhead } = setup()
    render(<Box typeAhead={typeAhead} shown />)
    expect(press({ key: '2' })).toBe(true)
    await flush()
    expect(box().value).toBe('2')
    expect(document.activeElement).toBe(box())
    expect(design).not.toHaveBeenCalled()
  })

  it('with no box up the digit runs its shortcut as before', async () => {
    const { design, typeAhead } = setup()
    render(<Box typeAhead={typeAhead} shown={false} />)
    press({ key: '2' })
    await flush()
    expect(design).toHaveBeenCalledTimes(1)
    expect(box().value).toBe('15')
  })

  it('a dialog on top, a Mod chord or a letter is never taken by the box', async () => {
    const { design, dialogs, typeAhead } = setup()
    render(<Box typeAhead={typeAhead} shown />)
    press({ key: 'g' })
    press({ key: '2', ctrlKey: true })
    const close = dialogs.push('confirm', () => {})
    press({ key: '2' })
    close()
    await flush()
    expect(box().value).toBe('15')
    expect(design).not.toHaveBeenCalled()
  })

  it('the handles add no keydown listener of their own', () => {
    const source = readFileSync('src/components/model3d/inview/InViewHandles.tsx', 'utf8')
    expect(source).not.toMatch(/addEventListener\(\s*['"]keydown['"]/)
    expect(source).toMatch(/useTypeAhead\(/)
  })
})
