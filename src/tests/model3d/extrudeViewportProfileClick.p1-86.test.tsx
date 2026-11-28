// @vitest-environment jsdom
//
// P1-86 (functional walk #1864): with Extrude open, a click inside a sketch's rectangle in the view
// selected the body under it and left Extrude's profile where it started. The owner's ruling (11-22:
// what a click does "depends upon the operation") makes that click the profile pick: Extrude's
// sketch and profile follow the clicked region. Drives the real SolidsWorkbenchPage (real kernel).
import { stubCanvas2d } from './stubCanvas2d'
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { waitForLoadedModel3d as waitFor } from './loadTolerantWaitFor'
import { SolidsWorkbenchPage } from '../../components/model3d'
import { createLocalGeomService } from '../../geom'
import { createFakeSceneRuntime, type FakeSceneRuntime } from './fakeSceneRuntime'
import type { CreateSceneRuntime } from '../../components/model3d/sceneRuntime'
import { mintRectangleSketch } from './mintRectangleSketch'

let restoreCanvas2d: (() => void) | null = null
beforeEach(() => { restoreCanvas2d = stubCanvas2d() })
afterEach(() => { restoreCanvas2d?.(); restoreCanvas2d = null; vi.restoreAllMocks(); cleanup() })

const profileSketch = () => (screen.getByTestId('extrude-profile-select') as HTMLSelectElement).value

describe('P1-86 a click inside a sketch region picks Extrude\'s profile', () => {
  it('with Extrude open on the first sketch, clicking inside the second sketch\'s rectangle moves Extrude to it', async () => {
    let runtime: FakeSceneRuntime | null = null
    const create: CreateSceneRuntime = () => { runtime = createFakeSceneRuntime(); return runtime }
    render(<SolidsWorkbenchPage createClient={createLocalGeomService} createSceneRuntime={create} />)
    await waitFor(() => expect(screen.getByTestId('solids-workbench-status').textContent).toMatch(/ready/i), { timeout: 20_000 })

    await mintRectangleSketch({ width: '40', height: '20', offset: '10' }) // x 10..50
    await mintRectangleSketch({ width: '30', height: '20', offset: '100' }) // x 100..130
    await waitFor(() => expect(screen.getByTestId('feature-row-SK2')).toBeTruthy())
    // nothing selected, so Extrude opens on its default, the first sketch
    ;(runtime as unknown as FakeSceneRuntime).rayOverride = { origin: { x: 500, y: 500, z: 1000 }, direction: { x: 0, y: 0, z: 1 } }
    fireEvent.click(screen.getByTestId('solids-workbench-canvas'))
    fireEvent.click(screen.getByTestId('workbench-extrude'))
    expect(profileSketch()).toBe('SK1')

    // a click straight down inside the second rectangle
    ;(runtime as unknown as FakeSceneRuntime).rayOverride = { origin: { x: 115, y: 10, z: 1000 }, direction: { x: 0, y: 0, z: -1 } }
    fireEvent.click(screen.getByTestId('solids-workbench-canvas'))
    await waitFor(() => expect(profileSketch()).toBe('SK2'))

    // a click outside every region leaves the pick alone
    ;(runtime as unknown as FakeSceneRuntime).rayOverride = { origin: { x: 75, y: 10, z: 1000 }, direction: { x: 0, y: 0, z: -1 } }
    fireEvent.click(screen.getByTestId('solids-workbench-canvas'))
    expect(profileSketch()).toBe('SK2')
  }, 60_000)
})
