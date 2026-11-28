// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { ModelSceneRuntime, getModelRuntimeState } from '../../components/model3d/runtime'
import { createLocalGeomService } from '../../geom'
import { createFakeSceneRuntime } from '../model3d/fakeSceneRuntime'
import { mintRectangleSketch } from '../model3d/mintRectangleSketch'
import { waitForLoadedModel3d as waitFor } from '../model3d/loadTolerantWaitFor'
import { modelPort } from '../../ui2/model/modelPort'
import { clearViewSelection } from '../../ui2/view/registration'
import { takeEscapeKey } from '../../ui2/shell/standardKeys'
import { useCamStore } from '../../store'
import { runModelRuntimeTool } from '../../components/model3d/runtime/modelRuntimeTools'

const escape = () => act(() => {
  if (!takeEscapeKey({ key: 'Escape' })) void clearViewSelection.run({ workspace: 'model' })
})
afterEach(cleanup)
it('Design: Escape and empty click clear body/feature selection; a drag preserves it; picks exit on a miss', async () => {
  window.history.replaceState(null, '', '/?newui=1')
  useCamStore.setState({ workspace: 'part' })
  const runtime = createFakeSceneRuntime()
  render(<ModelSceneRuntime createClient={createLocalGeomService} createSceneRuntime={() => runtime} />)
  await waitFor(() => expect(getModelRuntimeState().status).toMatch(/ready/i))
  const sketch = await act(() => mintRectangleSketch({ width: 40, height: 20 }))
  const port = modelPort()
  act(() => port.actions.select?.(sketch))
  await waitFor(() => expect(port.snapshot().selectedId).toBe(sketch))
  escape()
  await waitFor(() => expect(port.snapshot().selectedId).toBeNull())
  // Use the actual feature command and runtime to make the body the selection acts on.
  act(() => runModelRuntimeTool('extrude'))
  await waitFor(() => expect(port.snapshot().running?.kind).toBe('extrude'))
  await act(async () => { await port.actions.apply?.() })
  await waitFor(() => expect(port.snapshot().bodies.length).toBeGreaterThan(0))
  const body = port.snapshot().bodies[0].id
  act(() => port.actions.select?.(body))
  escape()
  await waitFor(() => expect(port.snapshot().selectedId).toBeNull())
  act(() => port.actions.select?.(body))
  const canvas = screen.getByTestId('solids-workbench-canvas')
  canvas.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, toJSON: () => ({}) })
  runtime.rayOverride = { origin: { x: 10000, y: 10000, z: 10000 }, direction: { x: 0, y: 0, z: -1 } }
  // PointerEvent fields need a MouseEvent in jsdom, whose PointerEvent constructor is absent.
  const pointer = (type: string, x: number, y: number) => fireEvent(canvas, new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y }))
  pointer('pointerdown', 50, 50); pointer('pointermove', 80, 50); pointer('pointermove', 50, 50)
  fireEvent.click(canvas, { clientX: 50, clientY: 50 })
  expect(port.snapshot().selectedId).toBe(body)
  pointer('pointerdown', 50, 50); pointer('pointerup', 50, 50)
  fireEvent.click(canvas, { clientX: 50, clientY: 50 })
  await waitFor(() => expect(port.snapshot().selectedId).toBeNull())
  for (const via of ['Escape', 'empty click']) {
    act(() => runModelRuntimeTool('new-sketch'))
    await waitFor(() => expect(getModelRuntimeState().picking).toBe(true))
    if (via === 'Escape') act(() => fireEvent.keyDown(window, { key: 'Escape' }))
    else { pointer('pointerdown', 50, 50); fireEvent.click(canvas, { clientX: 50, clientY: 50 }) }
    await waitFor(() => expect(getModelRuntimeState().picking).toBe(false))
  }
  for (const tool of ['fillet', 'chamfer', 'shell', 'draft', 'hole', 'push-pull', 'resize-hole']) {
    for (const via of ['Escape', 'empty click']) {
      act(() => runModelRuntimeTool(tool))
      await waitFor(() => expect(getModelRuntimeState().picking, `${tool} armed`).toBe(true))
      if (via === 'Escape') { act(() => (document.activeElement as HTMLElement | null)?.blur()); escape() }
      else { pointer('pointerdown', 50, 50); fireEvent.click(canvas, { clientX: 50, clientY: 50 }) }
      await waitFor(() => expect(getModelRuntimeState().picking, `${tool}: ${via}`).toBe(false))
      await waitFor(() => expect(port.snapshot().running, `${tool}: ${via} closes its card`).toBeNull())
    }
  }

}, 60_000)

// Owner report 11-22: with two Fillet edges picked, the click on a third (lit by the hover) closed
// the tool. FAILS-IF a click on a lit edge exits the tool, or a missed click drops a tool that
// already holds a pick. Escape still ends it.
it('Design: Fillet holding a pick keeps going on a lit-edge click and on a missed click; Escape ends it', async () => {
  window.history.replaceState(null, '', '/?newui=1')
  useCamStore.setState({ workspace: 'part' })
  const runtime = createFakeSceneRuntime()
  render(<ModelSceneRuntime createClient={createLocalGeomService} createSceneRuntime={() => runtime} />)
  await waitFor(() => expect(getModelRuntimeState().status).toMatch(/ready/i))
  await act(() => mintRectangleSketch({ width: 40, height: 20 }))
  const port = modelPort()
  act(() => runModelRuntimeTool('extrude'))
  await waitFor(() => expect(port.snapshot().running?.kind).toBe('extrude'))
  await act(async () => { await port.actions.apply?.() })
  await waitFor(() => expect(port.snapshot().bodies.length).toBeGreaterThan(0))
  const canvas = screen.getByTestId('solids-workbench-canvas')
  canvas.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, toJSON: () => ({}) })
  const pointer = (type: string) => fireEvent(canvas, new MouseEvent(type, { bubbles: true, button: 0, clientX: 50, clientY: 50 }))
  // The hover and the click are separate events, as in the app: the click sees what the hover lit.
  const clickAt = (x: number, y: number) => {
    runtime.rayOverride = { origin: { x, y, z: 1000 }, direction: { x: 0, y: 0, z: -1 } }
    act(() => { pointer('pointermove') })
    act(() => { pointer('pointerdown'); pointer('pointerup'); fireEvent.click(canvas, { clientX: 50, clientY: 50 }) })
  }
  act(() => runModelRuntimeTool('fillet'))
  await waitFor(() => expect(getModelRuntimeState().picking).toBe(true))
  clickAt(30, 0) // first top edge
  await waitFor(() => expect(port.snapshot().running?.kind).toBe('fillet'))
  const edgeCount = (): unknown => (port.snapshot().running as { sections?: { fields?: { id?: string; count?: number }[] }[] } | null)?.sections?.[0]?.fields?.[0]?.count
  await waitFor(() => expect(edgeCount()).toBe(1))
  // Second edge, clicked 0.05 mm OUTSIDE the solid's outline: the ray misses the solid, the hover
  // still lights the edge, and the click must take it.
  clickAt(9.95, 10)
  await new Promise((resolve) => setTimeout(resolve, 500))
  expect(port.snapshot().running?.kind, 'a lit edge click keeps Fillet').toBe('fillet')
  expect(edgeCount(), 'the lit edge was added').toBe(2)
  clickAt(10000, 10000) // far from the part
  await new Promise((resolve) => setTimeout(resolve, 500))
  expect(port.snapshot().running?.kind, 'a missed click keeps Fillet').toBe('fillet')
  act(() => (document.activeElement as HTMLElement | null)?.blur())
  escape()
  await waitFor(() => expect(port.snapshot().running).toBeNull())
}, 60_000)
