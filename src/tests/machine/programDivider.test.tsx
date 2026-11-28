// @vitest-environment jsdom
// Owner 2026-10-28 F6 / WO-3463: the New UI owns the preview/list split in px per machine.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ControlRunLayout, type ControlRunModules } from '../../ui2/control/ControlRunLayout'
import { useControlLayout } from '../../ui2/control-arrange/useControlLayout'
import { useControlRunWidths } from '../../store/slices/control'

const MACHINE = 'divider-fixture'
const modules = {} as ControlRunModules
function Harness() {
  return <ControlRunLayout hidden={false} machineId={MACHINE} api={useControlLayout(MACHINE)} modules={modules} />
}
const width = () => Number(screen.getByTestId('ui2-control-width-gcode').getAttribute('aria-valuenow'))
beforeEach(() => {
  localStorage.clear()
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1920 })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 1080 })
  useControlRunWidths.setState({ machines: {} })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('WO-117 preview/list divider in the New UI', () => {
  it('exposes its limits, supports keyboard resizing and restores the automatic width', () => {
    render(<Harness />)
    const divider = screen.getByTestId('ui2-control-width-gcode')
    const initial = width()
    expect(divider.getAttribute('role')).toBe('separator')
    expect(divider.getAttribute('aria-orientation')).toBe('vertical')
    expect(Number(divider.getAttribute('aria-valuemin'))).toBeGreaterThan(0)
    expect(Number(divider.getAttribute('aria-valuemax'))).toBeGreaterThan(initial)
    fireEvent.keyDown(divider, { key: 'ArrowLeft' })
    expect(width()).toBe(initial + 16)
    fireEvent.keyDown(divider, { key: 'ArrowRight', shiftKey: true })
    expect(width()).toBe(initial - 48)
    fireEvent.keyDown(divider, { key: 'Home' })
    expect(width()).toBe(initial)
  })

  it('writes measured Control geometry only when a dimension changes', () => {
    const frames = new Map<number, FrameRequestCallback>()
    let nextFrame = 0
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.set(++nextFrame, cb); return nextFrame })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
    const observers: Array<{ callback: (entries: ResizeObserverEntry[]) => void; elements: Set<Element> }> = []
    vi.stubGlobal('ResizeObserver', class {
      readonly entry: { callback: (entries: ResizeObserverEntry[]) => void; elements: Set<Element> }
      constructor(callback: (entries: ResizeObserverEntry[]) => void) { this.entry = { callback, elements: new Set() }; observers.push(this.entry) }
      observe(el: Element) { this.entry.elements.add(el) }
      unobserve(el: Element) { this.entry.elements.delete(el) }
      disconnect() { this.entry.elements.clear() }
    })
    function Measured() {
      return <ControlRunLayout hidden={false} machineId={MACHINE} api={useControlLayout(MACHINE)}
        modules={{ ...modules,
          console: <div className="control-console-panel" />,
          program: <><div className="control-program-source">42</div><div className="ui2-control-gcode-toggle" /><div className="control-transport" /></> }} />
    }
    const { container } = render(<Measured />)
    const root = screen.getByTestId('ui2-control-run')
    const source = container.querySelector('.control-program-source')!
    const observer = observers.find(item => item.elements.has(source))!
    const flush = () => act(() => { const pending = [...frames.values()]; frames.clear(); pending.forEach(cb => cb(0)) })
    flush()
    const target = container.querySelector<HTMLElement>('.ui2-control-gcode-toggle')!
    const writes = vi.spyOn(target.style, 'setProperty')
    const broadcast = vi.spyOn(root.style, 'setProperty')
    // Owner 2026-11-17: geometry consumes the browser's measured border boxes.
    const notify = () => observer.callback([...observer.elements].map(target => {
      const size = { blockSize: (target as HTMLElement).offsetHeight, inlineSize: (target as HTMLElement).offsetWidth }
      return { target, borderBoxSize: [size], contentBoxSize: [size], devicePixelContentBoxSize: [size],
        contentRect: target.getBoundingClientRect() }
    }))
    for (let i = 0; i < 40; i++) notify()
    flush()
    expect(writes).not.toHaveBeenCalled()
    Object.defineProperty(source, 'offsetHeight', { configurable: true, value: 60 })
    notify()
    flush()
    expect(writes.mock.calls).toEqual([['--control-load-height', '60px']])
    expect(broadcast).not.toHaveBeenCalled()
    const consolePanel = container.querySelector<HTMLElement>('.ui2-control-centre .control-console-panel')!
    const progress = container.querySelector<HTMLElement>('.control-transport')!
    const progressWrites = vi.spyOn(progress.style, 'setProperty')
    Object.defineProperty(consolePanel, 'offsetHeight', { configurable: true, value: 120 })
    notify()
    flush()
    expect(progress.style.getPropertyValue('--control-console-height')).toBe('120px')
    expect(progressWrites.mock.calls).toEqual([['--control-console-height', '120px']])
    notify()
    flush()
    expect(progressWrites).toHaveBeenCalledTimes(1)
  })

  it('drags the split and reads the saved per-machine width after a module reload', async () => {
    render(<Harness />)
    const divider = screen.getByTestId('ui2-control-width-gcode')
    const initial = width()
    fireEvent.pointerDown(divider, { button: 0, clientX: 600 })
    fireEvent.pointerMove(window, { clientX: 550 })
    fireEvent.pointerUp(window)
    expect(width()).toBe(initial + 50)
    const saved = JSON.parse(localStorage.getItem('liencam.ui2.controlRunWidths')!)
    expect(saved[MACHINE].gcode).toBe(initial + 50)
    cleanup()
    vi.resetModules()
    const reloaded = await import('../../store/slices/control')
    expect(reloaded.useControlRunWidths.getState().machines[MACHINE].gcode).toBe(initial + 50)
  })
})
