// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
const mem = new Map<string, string>()
const memStorage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k: string) => { mem.delete(k) },
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true })


import { makeMachine, makeOp, makeStock, makeTool, makeWcs, stampGenerationCurrent } from '../post/helpers'
import type { Setup } from '../../types'
const { PostProcessModal } = await import('../support/newUiSurfaces')
const { useCamStore } = await import('../../store')
function offsets() {
  return screen.getByTestId('post-wcs-label').textContent
}
beforeEach(() => act(() => {
  useCamStore.getState().newProject()
  const tool = makeTool()
  const setups: Setup[] = [54, 55].map(n => ({ id: `setup-${n}`, name: `Setup G${n}`, wcs: makeWcs({ id: `wcs-${n}`, label: `G${n}`, fixtureOffset: n }), stock: makeStock(), operations: [makeOp({ id: `op-${n}`, name: `Cut G${n}` })], notes: '' }))
  const project = { ...useCamStore.getState().project, machine: makeMachine(), setups, activeSetupId: setups[0].id, toolLibrary: [tool] }
  for (const setup of setups) stampGenerationCurrent(project, setup, setup.operations[0], tool)
  useCamStore.setState({ project, toolLibrary: [tool] })
  useCamStore.getState().closeModal()
}))
afterEach(cleanup)
describe('WO-2703 Post export scope', () => {
  it('summarises chosen work offsets rather than the active setup and handles all/empty scopes', () => {
    render(<PostProcessModal />)
    openPostCard()
    const rows = document.querySelectorAll('.ui2-post-scope-row')
    fireEvent.click(rows[1].querySelector('input')!)
    expect(offsets()).toContain('G54, G55')
    fireEvent.click(rows[0].querySelector('input')!)
    expect(offsets()).toContain('G55')
    expect(offsets()).not.toContain('G54')
    expect(screen.getByTestId('post-scope').querySelector('.kit-section-summary')?.textContent).toContain('1 setup, 1 operation')
    expect(screen.getByTestId('post-gcode-preview').textContent).toContain('G55')
    fireEvent.click(rows[1].querySelector('input')!)
    expect(offsets()).toContain('—')
    fireEvent.click(screen.getByRole('checkbox', { name: /^All operations/ }))
    expect(offsets()).toContain('G54, G55')
  })
  it('unticks excluded children while retaining partial operation choices on reselect', () => {
    act(() => useCamStore.setState(s => ({ project: { ...s.project, setups: s.project.setups.map((setup, index) => index ? setup : { ...setup, operations: [...setup.operations, makeOp({ id: 'op-extra', name: 'Extra cut' })] }) } })))
    render(<PostProcessModal />)
    openPostCard()
    const op = screen.getByRole('checkbox', { name: 'Extra cut' }) as HTMLInputElement
    fireEvent.click(op)
    // Rule 7 repin (11-05 kit move): the scope box is the kit Toggle, so the class sits on its wrapper and the test reads the checkbox inside.
    const setup = document.querySelector('.ui2-post-scope-row input[type="checkbox"]')!
    fireEvent.click(setup)
    const cut = screen.getByRole('checkbox', { name: 'Cut G54' }) as HTMLInputElement
    // Rule 7 repin (11-05 kit move): the kit Toggle stays focusable and says why it cannot change
    // (aria-disabled plus a reason) instead of the native disabled attribute.
    expect(cut.getAttribute('aria-disabled')).toBe('true')
    expect(cut.checked).toBe(false)
    expect(op.checked).toBe(false)
    fireEvent.click(setup)
    expect(cut.checked).toBe(true)
    expect(cut.getAttribute('aria-disabled')).toBeNull()
    expect(op.checked).toBe(false)
  })
  it('preserves seeded choices through progress and reopen, and keeps children ticked when their setup is included', () => {
    render(<PostProcessModal />)
    openPostCard()
    fireEvent.click(screen.getByRole('button', { name: 'Expand operations' }))
    const rows = document.querySelectorAll('.ui2-post-scope-row input[type="checkbox"]')
    const first = screen.getByRole('checkbox', { name: 'Cut G54' }) as HTMLInputElement
    const second = screen.getByRole('checkbox', { name: 'Cut G55' }) as HTMLInputElement
    expect((rows[0] as HTMLInputElement).checked).toBe(true)
    expect((rows[1] as HTMLInputElement).checked).toBe(false)
    expect(first.checked).toBe(true)
    expect(second.checked).toBe(false)

    fireEvent.click(rows[1])
    expect(second.checked).toBe(true) // Excluding the setup did not erase its seed.
    fireEvent.click(first)
    act(() => {
      for (let index = 0; index < 200; index++) {
        useCamStore.getState().updateOperation('setup-54', 'op-54', {
          progress: (index + 1) / 200, progressPhase: `WO-2703 progress ${index}`,
        })
      }
    })
    expect((rows[0] as HTMLInputElement).checked).toBe(true)
    expect((rows[1] as HTMLInputElement).checked).toBe(true)
    expect(first.checked).toBe(false)
    expect(second.checked).toBe(true)

    act(() => useCamStore.getState().closeModal())
    act(() => useCamStore.getState().updateOperation('setup-55', 'op-55', { progress: 0.5 }))
    openPostCard()
    // WO-2898 retains both the chosen scope and its expanded rows on reopen.
    expect((document.querySelectorAll('.ui2-post-scope-row input[type="checkbox"]')[0] as HTMLInputElement).checked).toBe(true)
    expect((document.querySelectorAll('.ui2-post-scope-row input[type="checkbox"]')[1] as HTMLInputElement).checked).toBe(true)
    expect((screen.getByRole('checkbox', { name: 'Cut G54' }) as HTMLInputElement).checked).toBe(false)
    expect((screen.getByRole('checkbox', { name: 'Cut G55' }) as HTMLInputElement).checked).toBe(true)

    // A selectable-tree change retains the existing all-setup reseed behavior.
    act(() => useCamStore.getState().updateOperation('setup-54', 'op-54', { enabled: false }))
    expect(screen.queryByRole('checkbox', { name: 'Cut G54' })).toBeNull()
    for (const row of document.querySelectorAll('.ui2-post-scope-row input[type="checkbox"]')) {
      expect((row as HTMLInputElement).checked).toBe(true)
    }
    expect((screen.getByRole('checkbox', { name: 'Cut G55' }) as HTMLInputElement).checked).toBe(true)
  })
  it('omits a checked setup when every enabled child is unchecked', () => {
    render(<PostProcessModal />)
    openPostCard()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Cut G54' }))
    expect((document.querySelector('.ui2-post-scope-row input[type="checkbox"]') as HTMLInputElement).checked).toBe(true)
    expect(offsets()).toContain('—')
    expect(offsets()).not.toContain('G54')
  })
  it('uses resolved stock offsets and lists a shared offset only once', () => {
    act(() => useCamStore.setState(s => ({ project: {
      ...s.project,
      stocks: [{ id: 'shared-stock', name: 'Shared stock', mode: 'explicit', fixtureOffset: 57,
        position: { x: 0, y: 0, z: 0 },
        bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 20, z: 10 }, size: { x: 20, y: 20, z: 10 }, center: { x: 10, y: 10, z: 5 } } }],
      setups: s.project.setups.map(setup => ({ ...setup, wcs: { ...setup.wcs, stockId: 'shared-stock' } })),
    } })))
    render(<PostProcessModal />)
    openPostCard()
    fireEvent.click(screen.getByRole('checkbox', { name: /^All operations/ }))
    expect(offsets()?.match(/G57/g)).toHaveLength(1)
    expect(offsets()).not.toContain('G54')
    expect(offsets()).not.toContain('G55')
  })
  it('omits pending-only setups from the work offset summary', () => {
    act(() => useCamStore.setState(s => ({ project: { ...s.project, setups: s.project.setups.map((setup, index) => index ? { ...setup, operations: setup.operations.map(op => ({ ...op, status: 'pending' as const })) } : setup) } })))
    render(<PostProcessModal />)
    openPostCard()
    fireEvent.click(screen.getByRole('checkbox', { name: /^All operations/ }))
    expect(offsets()).toContain('G54')
    expect(offsets()).not.toContain('G55')
  })
})

const { openPostCard } = await import('../support/newUiPost')
