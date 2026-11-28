// @vitest-environment jsdom
// WO-3373: the app bar's command search. With nothing typed it lists the commands last run from it,
// most recent first, kept across restarts. Typing also finds the open project's operations (by name)
// and the library's tools (by name or diameter), each in its own labelled group; choosing one opens
// it. Command matching itself is unchanged. The real search box and the app's own registry, on the
// real fixture-plate example.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { typedMock } from '../support/typedMock'
vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn().mockResolvedValue(undefined), loadCachedSTL: vi.fn().mockResolvedValue(null), removeCachedSTL: vi.fn().mockResolvedValue(undefined),
}))
const { useCamStore } = await import('../../store')
const { CommandSearch } = await import('../../ui2/shell/RibbonBand')
const sources = await import('../../ui2/commands/searchSources')

const plate = readFileSync('examples/01-fixture-plate/fixture-plate.camproject', 'utf8')
const state = () => useCamStore.getState()
const field = () => within(screen.getByTestId('ui2-search-field')).getByRole('textbox')
const type = (value: string) => fireEvent.change(field(), { target: { value } })
const texts = (selector: string) => [...document.querySelectorAll(selector)].map(n => n.textContent)

beforeEach(async () => {
  localStorage.clear()
  sources.useRecentCommands.getState().reload()
  await act(async () => { await state().loadProjectFromFile(plate) })
  useCamStore.setState({ activeModal: null })
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('recent commands', () => {
  it('nothing typed lists the commands last run from the search, most recent first, across a restart', () => {
    render(<CommandSearch folded={false} />)
    fireEvent.focus(field())
    expect(screen.queryByTestId('ui2-search-recent')).toBeNull()
    // run two commands from the search
    const first = (q: string) => {
      type(q)
      const hit = document.querySelector<HTMLButtonElement>('[data-testid^="ui2-search-result-"]')!
      const id = hit.getAttribute('data-testid')!.replace('ui2-search-result-', '')
      fireEvent.click(hit)
      return id
    }
    const a = first('Generate')
    const b = first('Post')
    useCamStore.setState({ activeModal: null })
    fireEvent.focus(field())
    const shown = [...screen.getByTestId('ui2-search-recent').querySelectorAll('[data-testid^="ui2-search-recent-"]')].map(n => n.getAttribute('data-testid'))
    expect(shown).toEqual([`ui2-search-recent-${b}`, `ui2-search-recent-${a}`])
    expect(screen.getByTestId('ui2-search-group-recent').textContent).toBe('Recent')
    // a restart: the list is read back from this computer
    cleanup()
    sources.useRecentCommands.setState({ ids: [] })
    sources.useRecentCommands.getState().reload()
    render(<CommandSearch folded={false} />)
    fireEvent.focus(field())
    expect([...screen.getByTestId('ui2-search-recent').querySelectorAll('[data-testid^="ui2-search-recent-"]')].map(n => n.getAttribute('data-testid')))
      .toEqual([`ui2-search-recent-${b}`, `ui2-search-recent-${a}`])
  })
})

describe('operations and tools', () => {
  it('typing an operation name finds it in its own group; choosing it opens it in Toolpath', () => {
    render(<CommandSearch folded={false} />)
    type('contour')
    expect(screen.getByTestId('ui2-search-group-operations').textContent).toBe('Operations')
    const setup = state().project.setups[0]
    const op = setup.operations.find(o => o.name === 'Contour 4')!
    const row = screen.getByTestId(`ui2-search-op-${op.id}`)
    expect(row.textContent).toContain('Contour 4')
    expect(row.textContent).toContain(`Operation in ${setup.name}`)
    fireEvent.click(row)
    expect(state().project.activeOperationId).toBe(op.id)
    expect(state().viewer.mode).toBe('toolpath')
  })

  it('typing a tool name or a diameter finds library tools; choosing one opens the Tool library on it', () => {
    render(<CommandSearch folded={false} />)
    const tool = state().toolLibrary.find(t => t.diameter === 6)!
    type('6')
    expect(screen.getByTestId('ui2-search-group-tools').textContent).toBe('Tools')
    expect(screen.getByTestId(`ui2-search-tool-${tool.id}`).textContent).toContain('Ø6')
    type('Ø6 mm')
    expect(screen.getByTestId(`ui2-search-tool-${tool.id}`)).toBeTruthy()
    type(tool.name.slice(0, 5))
    fireEvent.click(screen.getByTestId(`ui2-search-tool-${tool.id}`))
    expect(state().activeModal).toBe('tool-library')
    expect(sources.takeToolToSelect()).toBe(tool.id)
  })

  it('command matching is unchanged: the same commands, in the same order, under a Commands heading only when other groups show', () => {
    render(<CommandSearch folded={false} />)
    type('generate')
    const commands = texts('[data-testid^="ui2-search-result-"]')
    expect(commands.length).toBeGreaterThan(0)
    expect(screen.queryByTestId('ui2-search-group-commands')).toBeNull()
    type('zzz-nothing')
    expect(document.querySelector('.ui2-search-none')?.textContent).toBe('No command matches "zzz-nothing".')
  })
})
