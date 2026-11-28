// @vitest-environment jsdom
// P2-11 (the owner 11-21: "we still have the assets bleeding through modals"): a window opened from
// inside a panel must leave that panel's stacking context, or the 3D view's buttons and view
// cube paint over its backdrop. ModalHost moves the outermost scrim up to the New UI shell,
// wrapped in box-less copies of the panels it came from (so it looks the same), keeps a window
// opened inside another window in place, and renders in place without a shell.
import { describe, expect, it, afterEach } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { ModalHost } from '../../components/kit/surfaces/modalHost'

afterEach(() => { cleanup(); document.body.innerHTML = '' })

function shell() {
  const root = document.createElement('div')
  root.setAttribute('data-ui2', '')
  const frame = document.createElement('div')
  frame.className = 'ui2-shell'
  root.appendChild(frame)
  document.body.appendChild(root)
  return { root, frame, container: frame.appendChild(document.createElement('div')) }
}

describe('ModalHost', () => {
  it('moves a modal opened inside a stacked panel out of it, to the shell', () => {
    const { frame, container } = shell()
    render(
      <div className="panel" data-testid="panel" style={{ position: 'relative', zIndex: 2 }}>
        <ModalHost><div className="modal-backdrop" data-testid="outer" /></ModalHost>
      </div>,
      { container },
    )
    const outer = document.querySelector('[data-testid="outer"]')!
    const panel = document.querySelector('[data-testid="panel"]')!
    expect(panel.contains(outer)).toBe(false)
    const layers = [...frame.querySelectorAll(':scope > [data-modal-host-layer], [data-modal-host-layer]')]
    expect(layers[0].parentElement).toBe(frame)
    expect(outer.parentElement!.getAttribute('class')).toBe('panel')
  })

  it('keeps the look of the panel it was opened from: classes, data attributes, custom properties, no ids', () => {
    const { container } = shell()
    render(
      <div className="ui2-control" data-ui2-width="wide" id="ctl" data-testid="ctl" style={{ ['--fc-body' as string]: '14px', position: 'relative', zIndex: 2 }}>
        <section className="ui2-control-module" data-module="macros">
          <ModalHost><div className="modal-backdrop" data-testid="outer"><button className="modal-btn">Help</button></div></ModalHost>
        </section>
      </div>,
      { container },
    )
    const outer = document.querySelector('[data-testid="outer"]')!
    expect(document.querySelectorAll('[data-testid="ctl"]').length).toBe(1)
    expect(document.querySelectorAll('#ctl').length).toBe(1)
    const module = outer.parentElement as HTMLElement
    expect(module.matches('.ui2-control-module[data-module="macros"][data-modal-host-layer]')).toBe(true)
    expect(module.style.display).toBe('contents')
    const scope = module.parentElement as HTMLElement
    expect(scope.matches('.ui2-control[data-ui2-width="wide"]')).toBe(true)
    expect(scope.style.getPropertyValue('--fc-body')).toBe('14px')
    expect(scope.style.display).toBe('contents')
    expect(document.querySelector('[data-ui2] .ui2-control [data-module="macros"] .modal-btn')).not.toBeNull()
  })

  it('keeps a window opened inside another window in place, above its parent', () => {
    const { container } = shell()
    render(
      <div className="panel">
        <ModalHost>
          <div className="modal-backdrop" data-testid="outer">
            <ModalHost><div className="kit-scrim" data-testid="inner" /></ModalHost>
          </div>
        </ModalHost>
      </div>,
      { container },
    )
    const outer = document.querySelector('[data-testid="outer"]')!
    expect(document.querySelector('[data-testid="inner"]')!.parentElement).toBe(outer)
  })

  it('renders in place when there is no New UI shell', () => {
    const { container } = render(<div className="panel"><ModalHost><div data-testid="m" /></ModalHost></div>)
    expect(container.querySelector('.panel [data-testid="m"]')).not.toBeNull()
  })
})
