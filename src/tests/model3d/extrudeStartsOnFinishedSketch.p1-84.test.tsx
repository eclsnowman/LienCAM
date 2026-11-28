// @vitest-environment jsdom
//
// P1-84 (functional walk #1864): after finishing a sketch on a part face, Extrude started on the
// FIRST sketch (the dialog's default is the first sketch in the list) unless the operator also
// selected the new sketch in the tree. Extrude right after Finish must start on the sketch just
// finished. Drives the real SolidsWorkbenchPage (real occt-wasm kernel), as the sketch-on-face test does.
import { stubCanvas2d } from './stubCanvas2d'
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { waitForLoadedModel3d as waitFor } from './loadTolerantWaitFor'
import { SolidsWorkbenchPage, type SolidsWorkbenchHooks } from '../../components/model3d'
import { createLocalGeomService } from '../../geom'
import { createFakeSceneRuntime, type FakeSceneRuntime } from './fakeSceneRuntime'
import type { CreateSceneRuntime } from '../../components/model3d/sceneRuntime'
import { mintRectangleSketch } from './mintRectangleSketch'

let restoreCanvas2d: (() => void) | null = null
beforeEach(() => { restoreCanvas2d = stubCanvas2d() })
afterEach(() => { restoreCanvas2d?.(); restoreCanvas2d = null; vi.restoreAllMocks(); cleanup() })

function hooks(): SolidsWorkbenchHooks {
  const h = window.__solidsWorkbenchHooks
  if (h === undefined) throw new Error('__solidsWorkbenchHooks not installed')
  return h
}

function commitField(testId: string, raw: string): void {
  const input = screen.getByTestId(testId).querySelector('input') as HTMLInputElement
  fireEvent.change(input, { target: { value: raw } })
  fireEvent.blur(input)
}

const profileSketch = () => (screen.getByTestId('extrude-profile-select') as HTMLSelectElement).value

describe('P1-84 Extrude starts on the sketch just finished', () => {
  it('after Finish on a face sketch, Extrude opens on that sketch, not the first one', async () => {
    let runtime: FakeSceneRuntime | null = null
    const create: CreateSceneRuntime = () => { runtime = createFakeSceneRuntime(); return runtime }
    render(<SolidsWorkbenchPage createClient={createLocalGeomService} createSceneRuntime={create} />)
    await waitFor(() => expect(screen.getByTestId('solids-workbench-status').textContent).toMatch(/ready/i), { timeout: 20_000 })

    await mintRectangleSketch({ width: '40', height: '20', offset: '10' })
    await waitFor(() => expect(screen.getByTestId('feature-row-SK1')).toBeTruthy())
    fireEvent.click(screen.getByTestId('workbench-extrude'))
    expect(profileSketch()).toBe('SK1')
    commitField('extrude-distance', '20')
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    await waitFor(() => expect(hooks().getBodyHandle('F1')).not.toBeUndefined(), { timeout: 20_000 })

    // a sketch on the top face the way the walk makes it: New sketch, then click the face, Finish
    ;(runtime as unknown as FakeSceneRuntime).rayOverride = { origin: { x: 30, y: 10, z: 1000 }, direction: { x: 0, y: 0, z: -1 } }
    fireEvent.click(screen.getByTestId('workbench-new-sketch'))
    fireEvent.click(screen.getByTestId('solids-workbench-canvas'))
    await waitFor(() => expect(screen.getByTestId('feature-row-sketch3d:SK2')).toBeTruthy(), { timeout: 20_000 })
    fireEvent.click(screen.getByTestId('workbench-finish-package-sketch'))
    await waitFor(() => expect(screen.queryByTestId('workbench-finish-package-sketch')).toBeNull())
    // the operator clicks empty space (or closes a card) before Extrude: nothing is selected now
    ;(runtime as unknown as FakeSceneRuntime).rayOverride = { origin: { x: 500, y: 500, z: 1000 }, direction: { x: 0, y: 0, z: 1 } }
    fireEvent.click(screen.getByTestId('solids-workbench-canvas'))

    fireEvent.click(screen.getByTestId('workbench-extrude'))
    await waitFor(() => expect(profileSketch()).toBe('sketch3d:SK2'))
  }, 60_000)
})
