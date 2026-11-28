// @vitest-environment jsdom
// P1-85 (functional walk #1864): under the New UI a tool's dialog stays mounted but hidden while
// its feature card stands in for it (ModelSceneRuntime's `model-runtime-dialogs` wrapper). Since
// P2-11 the dialog's scrim moves to the shell through ModalHost, out of that hidden wrapper, so a
// second Extrude window covered the Extrude card and blocked its buttons. A window opened inside a
// hidden panel must stay hidden where it moves to, and show again when the panel shows.
import { describe, expect, it, afterEach } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { ModalHost } from '../../components/kit/surfaces/modalHost'

afterEach(() => { cleanup(); document.body.innerHTML = '' })

function shell() {
  const root = document.createElement('div')
  root.setAttribute('data-ui2', '')
  const frame = document.createElement('div')
  frame.className = 'ui2-shell'
  root.appendChild(frame)
  document.body.appendChild(root)
  return frame.appendChild(document.createElement('div'))
}

function Panels({ hidden }: { hidden: boolean }) {
  return (
    <div className="ui2-model">
      <div className="model-runtime-dialogs" data-testid="dialogs" hidden={hidden}>
        <section className="tool">
          <ModalHost><div className="modal-backdrop" data-testid="scrim" /></ModalHost>
        </section>
      </div>
    </div>
  )
}

/** Whether the moved scrim is drawn: no box-less copy above it is display: none. */
function drawn(): boolean {
  for (let e = document.querySelector<HTMLElement>('[data-testid="scrim"]')!.parentElement; e !== null; e = e.parentElement) {
    if (e.style.display === 'none') return false
  }
  return true
}

describe('P1-85 a window opened inside a hidden panel', () => {
  it('stays hidden after it moves to the shell', () => {
    const container = shell()
    render(<Panels hidden />, { container })
    const dialogs = document.querySelector('[data-testid="dialogs"]')!
    expect(dialogs.contains(document.querySelector('[data-testid="scrim"]'))).toBe(false)
    expect(drawn()).toBe(false)
  })

  it('shows when the panel shows, and hides again when it hides', async () => {
    const container = shell()
    const view = render(<Panels hidden={false} />, { container })
    expect(drawn()).toBe(true)
    await act(async () => { view.rerender(<Panels hidden />) })
    expect(drawn()).toBe(false)
    await act(async () => { view.rerender(<Panels hidden={false} />) })
    expect(drawn()).toBe(true)
  })
})
