// @vitest-environment jsdom
// WO-3304 (B5): the Quick access group and hover-to-open folded groups.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() { return mem.size },
    clear: () => mem.clear(),
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    key: (i: number) => Array.from(mem.keys())[i] ?? null,
    removeItem: (k: string) => { mem.delete(k) },
    setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  } satisfies Storage,
})

const { createWorkspaceRegistry, WorkspaceRegistryProvider } = await import('../../ui2/registry')
const { Ribbon, QUICK_GROUP_ID } = await import('../../ui2/shell/RibbonBand')
const { quickAccessPins } = await import('../../ui2/context-menu/quickAccessPins')

function make(ran = vi.fn()) {
  const registry = createWorkspaceRegistry()
  const group = (n: number) => ({
    id: `probe.g${n}`, workspace: 'setup' as const, order: 100 + n, captionKey: 'ui2-sketch.wo3299:project' as const,
    actions: [0, 1].map(i => ({ id: `probe.a${n}${i}`, labelKey: 'ui2-sketch.wo3299:glyphs' as const, run: ran })),
  })
  registry.register({ owner: 'probe', ribbonGroups: [1, 2].map(group) })
  return { registry, ran }
}

describe('WO-3304 Quick access', () => {
  beforeEach(() => { mem.clear(); quickAccessPins.reload() })
  afterEach(() => { cleanup(); vi.useRealTimers() })

  it('draws no group while nothing is pinned, then one small button per pin, after the primary groups', () => {
    const { registry } = make()
    render(<WorkspaceRegistryProvider registry={registry}><Ribbon active="setup" captions /></WorkspaceRegistryProvider>)
    expect(screen.queryByTestId(`ui2-group-${QUICK_GROUP_ID}`)).toBeNull()
    act(() => { quickAccessPins.pin('setup', 'probe.a11'); quickAccessPins.pin('setup', 'probe.a20') })
    const group = screen.getByTestId(`ui2-group-${QUICK_GROUP_ID}`)
    expect(within(group).getAllByRole('button').map(b => b.getAttribute('data-testid'))).toEqual(['ui2-ribbon-quick.probe.a11', 'ui2-ribbon-quick.probe.a20'])
    // the pinned tool keeps its own button where it was
    expect(screen.getByTestId('ui2-ribbon-probe.a11')).toBeTruthy()
    const groups = [...screen.getByTestId('ui2-ribbon').querySelectorAll('[role="group"]')].map(g => g.getAttribute('data-testid'))
    expect(groups[groups.length - 1]).toBe(`ui2-group-${QUICK_GROUP_ID}`)
  })

  it('a pinned button runs its tool; unpinning removes the group; a pin that no tool answers to is not drawn', () => {
    const { registry, ran } = make()
    quickAccessPins.pin('setup', 'probe.a10')
    quickAccessPins.pin('setup', 'nobody.registered')
    render(<WorkspaceRegistryProvider registry={registry}><Ribbon active="setup" captions /></WorkspaceRegistryProvider>)
    fireEvent.click(screen.getByTestId('ui2-ribbon-quick.probe.a10'))
    expect(ran).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('ui2-ribbon-quick.nobody.registered')).toBeNull()
    act(() => { quickAccessPins.unpin('setup', 'probe.a10') })
    expect(screen.queryByTestId(`ui2-group-${QUICK_GROUP_ID}`)).toBeNull()
  })

  it('pins belong to a workspace', () => {
    const { registry } = make()
    quickAccessPins.pin('model', 'probe.a10')
    render(<WorkspaceRegistryProvider registry={registry}><Ribbon active="setup" captions /></WorkspaceRegistryProvider>)
    expect(screen.queryByTestId(`ui2-group-${QUICK_GROUP_ID}`)).toBeNull()
  })

  it('a folded group opens when the pointer rests on it, stays while the pointer crosses to the menu, and closes after it leaves', async () => {
    const { registry } = make()
    const sw = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('ui2-band') ? [...this.querySelectorAll('[role="group"]')].reduce((w, g) => w + (g.querySelector('[data-testid^="ui2-group-fold-"]') !== null ? 40 : 100), 0) : 0
    })
    const cw = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.classList.contains('ui2-band') ? 150 : 0 })
    try {
      render(<WorkspaceRegistryProvider registry={registry}><Ribbon active="setup" captions /></WorkspaceRegistryProvider>)
      await waitFor(() => expect(screen.queryByTestId('ui2-group-fold-probe.g2')).not.toBeNull())
      const fold = screen.getByTestId('ui2-group-fold-probe.g2')
      expect(screen.queryByTestId('ui2-group-fold-probe.g2-menu')).toBeNull()
      vi.useFakeTimers()
      fireEvent.pointerEnter(fold, { pointerType: 'mouse' })
      await act(async () => { await vi.advanceTimersByTimeAsync(200) })
      const menu = screen.getByTestId('ui2-group-fold-probe.g2-menu')
      // leaving the button for the menu does not close it
      fireEvent.pointerLeave(fold, { pointerType: 'mouse' })
      fireEvent.pointerEnter(menu, { pointerType: 'mouse' })
      await act(async () => { await vi.advanceTimersByTimeAsync(500) })
      expect(screen.queryByTestId('ui2-group-fold-probe.g2-menu')).not.toBeNull()
      fireEvent.pointerLeave(menu, { pointerType: 'mouse' })
      await act(async () => { await vi.advanceTimersByTimeAsync(500) })
      expect(screen.queryByTestId('ui2-group-fold-probe.g2-menu')).toBeNull()
    } finally {
      sw.mockRestore()
      cw.mockRestore()
    }
  })
})
