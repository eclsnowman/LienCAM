// @vitest-environment jsdom
//
// P1-91 (the owner 11-22 18:20Z: "select the edges, then click the fillet tool and it automatically
// presumes ... and pre-fills. You could always escape or cancel those selections"): edges or faces
// clicked in Design with no tool open (Shift adds) are the first picks of the Fillet, Chamfer, Shell,
// Draft or Push/pull opened next; a selection of the wrong kind is left out with a one-line reason;
// Escape on the tool closes it with nothing left selected. Real page, real in-process kernel, the
// box of SolidsWorkbenchPage.dressUp.test.tsx (x 10..50, y 0..20, z 0..20).
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { waitForLoadedModel3d as waitFor } from './loadTolerantWaitFor'
import { SolidsWorkbenchPage, type SolidsWorkbenchHooks } from '../../components/model3d'
import { createLocalGeomService } from '../../geom'
import { createFakeSceneRuntime, type FakeSceneRuntime } from './fakeSceneRuntime'
import { mintRectangleSketch } from './mintRectangleSketch'
import { useCamStore } from '../../store'
import { useDesignPick } from '../../store/designPick'
import { preselectionFor } from '../../components/model3d/runtime/preselection'

let lines: string[] = []
const realAdd = useCamStore.getState().addConsoleEvent
beforeEach(() => {
  lines = []
  useCamStore.getState().addConsoleEvent = (event) => { lines.push(event.message) }
})
afterEach(() => { cleanup(); useCamStore.getState().addConsoleEvent = realAdd })

const hooks = (): SolidsWorkbenchHooks => {
  const h = window.__solidsWorkbenchHooks
  if (h === undefined) throw new Error('__solidsWorkbenchHooks not installed')
  return h
}
const TOP_EDGE_FRONT = { origin: { x: 30, y: 0, z: 100 }, direction: { x: 0, y: 0, z: -1 } }
const TOP_EDGE_RIGHT = { origin: { x: 50, y: 10, z: 100 }, direction: { x: 0, y: 0, z: -1 } }
const TOP_FACE = { origin: { x: 30, y: 10, z: 100 }, direction: { x: 0, y: 0, z: -1 } }
const BOTTOM_FACE = { origin: { x: 30, y: 10, z: -100 }, direction: { x: 0, y: 0, z: 1 } }

async function box(): Promise<FakeSceneRuntime> {
  const runtime = createFakeSceneRuntime()
  render(<SolidsWorkbenchPage createClient={createLocalGeomService} createSceneRuntime={() => runtime} />)
  await waitFor(() => expect(screen.getByTestId('solids-workbench-status').textContent).toMatch(/ready/i), { timeout: 20_000 })
  await mintRectangleSketch({ width: '40', height: '20', offset: '10' })
  await waitFor(() => expect(screen.getByTestId('feature-row-SK1')).toBeTruthy())
  fireEvent.click(screen.getByTestId('workbench-extrude'))
  const input = screen.getByTestId('extrude-distance').querySelector('input') as HTMLInputElement
  fireEvent.change(input, { target: { value: '20' } }); fireEvent.blur(input)
  fireEvent.click(screen.getByTestId('dialog-shell-apply'))
  await waitFor(() => expect(hooks().getBodyHandle('F1')).not.toBeUndefined(), { timeout: 20_000 })
  return runtime
}

/** Click the view with no tool open at this ray (Shift adds). */
async function selectAt(runtime: FakeSceneRuntime, ray: FakeSceneRuntime['rayOverride'], shift = false): Promise<void> {
  runtime.rayOverride = ray
  const before = useDesignPick.getState().pick
  fireEvent.click(screen.getByTestId('solids-workbench-canvas'), { shiftKey: shift })
  await waitFor(() => expect(useDesignPick.getState().pick).not.toBe(before))
}

const selectedPicks = (): string[] => [...(hooks().getBodyEdgeIds('F1') ?? []), ...(hooks().getBodyFaceIds('F1') ?? [])]
  .filter((id) => hooks().getPickHighlightState(id) === 'selected')

describe('a selection made before a tool pre-fills it (P1-91)', () => {
  it('Fillet: two edges selected first (Shift adds the second) are its edges; Escape leaves nothing selected', async () => {
    const runtime = await box()
    await selectAt(runtime, TOP_EDGE_FRONT)
    await selectAt(runtime, TOP_EDGE_RIGHT, true)
    expect(useDesignPick.getState().pick).toMatchObject({ kind: 'edge', count: 2 })
    fireEvent.click(screen.getByTestId('workbench-fillet'))
    await waitFor(() => expect(screen.getByTestId('fillet-edge-count').textContent).toMatch(/2 edges/))
    expect(selectedPicks()).toHaveLength(2)
    expect(useDesignPick.getState().pick).toBeNull() // the tool took the selection over
    fireEvent.keyDown(screen.getByTestId('workbench-fillet'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('fillet-radius')).toBeNull())
    expect(selectedPicks()).toHaveLength(0)
    expect(useDesignPick.getState().pick).toBeNull()
  }, 90_000)

  it('Chamfer: a selected face is the wrong kind, left out with one line; the tool opens empty', async () => {
    const runtime = await box()
    await selectAt(runtime, TOP_FACE)
    fireEvent.click(screen.getByTestId('workbench-chamfer'))
    await waitFor(() => expect(screen.getByTestId('chamfer-edge-count').textContent).toMatch(/0 edges/))
    expect(lines).toContain('Chamfer takes edges, not faces.')
    expect(selectedPicks()).toHaveLength(0)
  }, 90_000)

  it('Shell: a selected face is the face to open', async () => {
    const runtime = await box()
    await selectAt(runtime, TOP_FACE)
    fireEvent.click(screen.getByTestId('workbench-shell'))
    await waitFor(() => expect(screen.getByTestId('shell-face-count').textContent).toMatch(/1 face to open/i))
  }, 90_000)

  it('Draft: a selected face is its fixed (neutral) face', async () => {
    const runtime = await box()
    await selectAt(runtime, BOTTOM_FACE)
    fireEvent.click(screen.getByTestId('workbench-draft'))
    await waitFor(() => expect(screen.getByTestId('draft-neutral-face-role').textContent).toMatch(/confirm this role/i))
  }, 90_000)

  it('Push/pull: a selected face starts the push', async () => {
    const runtime = await box()
    await selectAt(runtime, TOP_FACE)
    runtime.rayOverride = { origin: { x: 200, y: 200, z: 100 }, direction: { x: 0, y: 0, z: -1 } } // aim off the part
    runtime.projectToCanvasResult = { x: 200, y: 200 } // the value entry draws beside its anchor
    fireEvent.click(screen.getByTestId('workbench-push-pull'))
    await waitFor(() => expect(screen.getByTestId('pushpull-delta-entry')).toBeTruthy(), { timeout: 20_000 })
  }, 90_000)

  it('control: nothing selected, Fillet opens with no edges as before', async () => {
    await box()
    fireEvent.click(screen.getByTestId('workbench-fillet'))
    expect(screen.getByTestId('fillet-edge-count').textContent).toMatch(/0 edges/)
    expect(lines.some((l) => l.includes('takes edges'))).toBe(false)
  }, 90_000)
})

describe('what a tool takes from the selection (P1-91)', () => {
  const kinds: Record<string, { kind: 'face' | 'edge'; bodyId: string }> = {
    e1: { kind: 'edge', bodyId: 'A' }, e2: { kind: 'edge', bodyId: 'A' }, eB: { kind: 'edge', bodyId: 'B' },
    f1: { kind: 'face', bodyId: 'A' }, f2: { kind: 'face', bodyId: 'A' },
  }
  const of = (id: string) => kinds[id] ?? null
  it('edges for Fillet and Chamfer, faces for Shell, one face for Draft and Push/pull', () => {
    expect(preselectionFor('fillet', ['e1', 'e2'], of)).toEqual({ kind: 'fill', ownerId: 'A', ids: ['e1', 'e2'], dropped: 0 })
    expect(preselectionFor('chamfer', ['e1', 'f1'], of)).toEqual({ kind: 'fill', ownerId: 'A', ids: ['e1'], dropped: 1 })
    expect(preselectionFor('shell', ['f1', 'f2'], of)).toEqual({ kind: 'fill', ownerId: 'A', ids: ['f1', 'f2'], dropped: 0 })
    expect(preselectionFor('draft', ['f1'], of)).toEqual({ kind: 'fill', ownerId: 'A', ids: ['f1'], dropped: 0 })
  })
  it('the wrong kind, two bodies or too many faces fill nothing and say why', () => {
    expect(preselectionFor('fillet', ['f1'], of)).toEqual({ kind: 'ignored', reason: 'wants-edges' })
    expect(preselectionFor('shell', ['e1'], of)).toEqual({ kind: 'ignored', reason: 'wants-faces' })
    expect(preselectionFor('fillet', ['e1', 'eB'], of)).toEqual({ kind: 'ignored', reason: 'two-bodies' })
    expect(preselectionFor('push-pull', ['f1', 'f2'], of)).toEqual({ kind: 'ignored', reason: 'wants-one-face' })
    expect(preselectionFor('fillet', [], of)).toEqual({ kind: 'none' })
    expect(preselectionFor('fillet', ['gone'], of)).toEqual({ kind: 'none' })
  })
})
