// @vitest-environment jsdom
//
// WO-3302 (Tool library matches M1): the additive kit pieces the M1 Tool library needs. The footer
// takes a second ghost action (M1 shows Import… and Export…), a Card header can carry a tag pill
// beside its title, its own header content and header tools, a Card icon draws its glyph, and a
// Window can be full screen with header content and a Help button. Cards, Dialogs and Windows that
// use none of these render byte for byte as before.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Card, Window } from '../../components/kit'

afterEach(cleanup)

// Owner 2026-11-08: shared surface frames reserve space for in-view edits.
// Preserve the existing markup, with the shared collision marker on every Card frame.
const CARD_BEFORE = '<section class="kit-card" data-kit="Card" data-view-obstacle="" aria-label="Edit"><header class="kit-card-header"><span class="kit-card-title">Edit</span><span class="kit-pill" data-kit="Pill" data-tone="ok">Ready</span><span class="kit-card-menuwrap"><button type="button" class="kit-card-more" aria-label="More" aria-haspopup="menu" aria-expanded="false"></button></span></header><div class="kit-card-body"><p>b</p></div><footer class="kit-card-footer"><button type="button" class="kit-card-ghost">Reset</button><button type="button" class="kit-card-cancel">Cancel</button><button type="button" class="kit-card-primary">Go</button></footer></section>'
const WINDOW_BEFORE = '<div class="kit-window" role="dialog" aria-modal="true" aria-label="Win" tabindex="-1" data-kit="Window" data-testid="w" style="--kit-x: 0px; --kit-y: 0px;"><section class="kit-card" data-kit="Card" data-view-obstacle="" aria-label="Win"><header class="kit-card-header" data-testid="w-handle" tabindex="0"><span class="kit-card-title">Win</span><button type="button" class="kit-card-close" data-kit-close="" aria-label="Close"></button></header><div class="kit-card-body"><div class="kit-window-split"><div class="kit-window-page"><p>b</p></div></div></div><footer class="kit-card-footer"><button type="button" class="kit-card-ghost">Import</button><button type="button" class="kit-card-cancel">Close</button></footer></section></div>'
const noop = () => {}

describe('WO-3302 kit: what existed renders as before', () => {
  it('draws a Card with a footer, status and menu byte for byte as before', () => {
    const { container } = render(
      <Card title="Edit" status={{ tone: 'ok', label: 'Ready' }} menu={<button type="button">x</button>} menuLabel="More"
        footer={{ ghost: { label: 'Reset', onPress: noop }, cancel: { label: 'Cancel', onPress: noop }, primary: { label: 'Go', onPress: noop } }}>
        <p>b</p>
      </Card>,
    )
    expect(container.innerHTML).toBe(CARD_BEFORE)
  })

  it('draws a Window with one footer ghost byte for byte as before', () => {
    render(<Window open title="Win" closeLabel="Close" onClose={noop} testId="w" footer={{ ghost: { label: 'Import', onPress: noop }, cancel: { label: 'Close', onPress: noop } }}><p>b</p></Window>)
    expect(screen.getByTestId('w').outerHTML).toBe(WINDOW_BEFORE)
  })
})

describe('WO-3302 kit: footer second ghost', () => {
  it('draws two ghosts, then Cancel and the primary, and each ghost runs its own action', () => {
    const first = vi.fn()
    const second = vi.fn()
    render(<Card title="Lib" footer={{ ghost: { label: 'Import…', onPress: first }, ghost2: { label: 'Export…', onPress: second }, cancel: { label: 'Close', onPress: noop }, primary: { label: 'Save tool', onPress: noop } }} />)
    const buttons = [...document.querySelectorAll('.kit-card-footer button')]
    expect(buttons.map(b => `${b.className}:${b.textContent}`)).toEqual(['kit-card-ghost:Import…', 'kit-card-ghost:Export…', 'kit-card-cancel:Close', 'kit-card-primary:Save tool'])
    expect(buttons[1].getAttribute('data-ghost2')).toBe('')
    fireEvent.click(buttons[1])
    expect(second).toHaveBeenCalledTimes(1)
    expect(first).not.toHaveBeenCalled()
  })

  it('says why an unavailable second ghost does nothing', () => {
    const second = vi.fn()
    render(<Card title="Lib" footer={{ ghost2: { label: 'Export…', onPress: second, availability: { ready: false, reason: 'app-shell-settings-menus:closeHelp' } } }} />)
    const button = screen.queryByRole('button', { name: 'Export…' })
    expect(button, 'the second ghost is drawn').not.toBeNull()
    expect(button?.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(button as HTMLElement)
    expect(second).not.toHaveBeenCalled()
  })
})

describe('WO-3302 kit: Card header pieces', () => {
  it('puts a tag pill beside the title, before the status at the far end', () => {
    render(<Card title="Tool" testId="c" tag={{ tone: 'accent', label: 'T3' }} status={{ tone: 'ok', label: 'Used' }} />)
    const header = screen.getByTestId('c').querySelector('.kit-card-header') as HTMLElement
    const order = [...header.children].map(n => n.className.split(' ')[0])
    expect(order).toEqual(['kit-card-title', 'kit-pill', 'kit-card-spacer', 'kit-pill'])
    expect(header.querySelector('.kit-card-tag')?.textContent).toBe('T3')
    expect(header.querySelector('.kit-card-title')?.getAttribute('data-fit')).toBe('')
  })

  it('shows header content in place of the title text, keeps the title as the name, and adds header tools before the menu', () => {
    render(
      <Card title="Library" testId="c" headerContent={<span data-testid="seg">Tools | Holders</span>}
        headerTools={<button type="button" aria-label="Search">s</button>} menu={<button type="button">m</button>} menuLabel="Library actions" />,
    )
    expect(screen.getByRole('region', { name: 'Library' })).toBeTruthy()
    const header = screen.getByTestId('c').querySelector('.kit-card-header') as HTMLElement
    expect(header.querySelector('.kit-card-title')).toBeNull()
    expect(within(header).queryByTestId('seg')).not.toBeNull()
    const names = within(header).getAllByRole('button').map(b => b.getAttribute('aria-label'))
    expect(names).toEqual(['Search', 'Library actions'])
  })

  it('draws the glyph of a known icon id in a Card header', () => {
    render(<Card title="Tool" testId="c" icon="show-tool" />)
    const icon = screen.getByTestId('c').querySelector('.kit-icon[data-icon="show-tool"]') as HTMLElement
    expect(icon.getAttribute('data-glyph')).toBe('true')
    expect(icon.querySelector('svg')).not.toBeNull()
  })
})

describe('WO-3302 kit: full-screen Window header', () => {
  it('is full screen when asked, with its icon, header content after the title and a Help button before Close', () => {
    const help = vi.fn()
    render(
      <Window open size="full" icon="show-tool" title="Tool library" closeLabel="Close window" onClose={noop} testId="w"
        headerExtra={<span data-testid="extra">Shop library</span>} help={{ label: 'Help', onPress: help }}>
        <p>b</p>
      </Window>,
    )
    expect(screen.getByTestId('w').getAttribute('data-size')).toBe('full')
    const header = screen.getByTestId('w-handle')
    expect(header.querySelector('.kit-icon[data-icon="show-tool"]')).not.toBeNull()
    expect(within(header).queryByTestId('extra')).not.toBeNull()
    const names = within(header).getAllByRole('button').map(b => b.getAttribute('aria-label'))
    expect(names).toEqual(['Help', 'Close window'])
    fireEvent.click(within(header).getAllByRole('button')[0])
    expect(help).toHaveBeenCalledTimes(1)
  })
})
