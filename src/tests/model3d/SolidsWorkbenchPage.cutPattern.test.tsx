// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { waitForLoadedModel3d as waitFor } from './loadTolerantWaitFor'
import { SolidsWorkbenchPage, type SolidsWorkbenchHooks } from '../../components/model3d'
import { createLocalGeomService } from '../../geom'
import { createFeatureCommand } from '../../components/model3d/dialogs/createFeatureCommand'
import { EditFeaturePayloadCommand } from '../../components/model3d/dialogs/EditFeaturePayloadCommand'
import { createFakeSceneRuntime } from './fakeSceneRuntime'
import { stubCanvas2d } from './stubCanvas2d'
import { mintRectangleSketch } from './mintRectangleSketch'
import { cutProfile } from '../fixtures/WO-3248/fixture'

let restore: () => void
beforeEach(() => { restore = stubCanvas2d() })
afterEach(() => { cleanup(); restore() })
function hooks(): SolidsWorkbenchHooks { return window.__solidsWorkbenchHooks! }
const volume = async (id: string) => (await hooks().client.measure(hooks().getBodyHandle(id)!, 'volume')).value
function field(id: string, value: string) {
  const input = screen.getByTestId(id).querySelector('input')!
  fireEvent.change(input, { target: { value } }); fireEvent.blur(input)
}

it('WO-3248 previews, applies, edits and undoes rectangular cuts through the Model command', async () => {
  render(<SolidsWorkbenchPage createClient={createLocalGeomService} createSceneRuntime={createFakeSceneRuntime} />)
  await waitFor(() => expect(screen.getByTestId('solids-workbench-status').textContent).toMatch(/ready/i), { timeout: 30_000 })
  await mintRectangleSketch({ width: '100', height: '40', offset: '0' })
  const h = hooks()
  h.history.execute(createFeatureCommand(h.dag, { id: 'F1', kind: 'feature', consumes: ['SK1'], payload: { opType: 'extrude', sketchId: 'SK1', distance: 8, boolMode: 'newBody', name: 'Plate' } }))
  await h.fullResync(['F1'])
  const profile = cutProfile()
  h.history.execute(createFeatureCommand(h.dag, { id: 'SK-CUT', kind: 'sketch', payload: { regions: [profile] } }))
  h.history.execute(createFeatureCommand(h.dag, { id: 'F2', kind: 'feature', consumes: ['F1', 'SK-CUT'], payload: { opType: 'extrude', sketchId: 'SK-CUT', distance: 3, direction: 'down', boolMode: 'remove', targetFeatureIds: ['F1'], name: 'Blind cut' } }))
  await h.fullResync(['F2'])
  await waitFor(() => expect(screen.getByTestId('feature-row-F2')).toBeTruthy())
  const neighbour = { ...profile, sketchId: 'SK-FOREIGN', plane: { ...profile.plane, origin: { x: 120, y: 0, z: 0 } } }
  h.history.execute(createFeatureCommand(h.dag, { id: 'SK-FOREIGN', kind: 'sketch', payload: { regions: [neighbour] } }))
  h.history.execute(createFeatureCommand(h.dag, { id: 'FOREIGN', kind: 'feature', consumes: ['SK-FOREIGN'], payload: { opType: 'extrude', sketchId: 'SK-FOREIGN', distance: 3, boolMode: 'newBody', name: 'Neighbour' } }))
  await h.fullResync(['FOREIGN'])
  expect(await volume('FOREIGN')).toBeCloseTo(72, 6)
  fireEvent.click(screen.getByTestId('feature-row-F2'))
  await waitFor(() => expect((screen.getByTestId('workbench-feature-pattern') as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByTestId('workbench-feature-pattern'))
  expect(screen.getByTestId('feature-pattern-seed').textContent).toBe('Blind cut')
  field('feature-pattern-spacing', '15'); field('feature-pattern-count', '4')
  await waitFor(() => expect(screen.getByTestId('feature-pattern-preview-status').getAttribute('data-state')).toBe('ready'), { timeout: 30_000 })
  expect(screen.getByTestId('feature-pattern-preview-status').textContent).toMatch(/3 more cuts/)
  expect(h.dag.has('F3')).toBe(false)
  fireEvent.click(screen.getByTestId('dialog-shell-apply'))
  await waitFor(async () => expect(await volume('F3')).toBeCloseTo(31712, 6), { timeout: 30_000 })
  const seed = h.dag.getNode('F2')!
  h.history.execute(new EditFeaturePayloadCommand('F2', { ...seed.payload, distance: 5 }, seed.consumes))
  await h.fullResync(['F2'])
  await waitFor(async () => expect(await volume('F3')).toBeCloseTo(31520, 6), { timeout: 30_000 })
  fireEvent.contextMenu(screen.getByTestId('feature-row-F3'))
  fireEvent.click(screen.getByTestId('tree-context-menu-edit'))
  fireEvent.click(screen.getByTestId('feature-pattern-suppress-2'))
  field('feature-pattern-spacing', '12')
  fireEvent.click(screen.getByTestId('dialog-shell-apply'))
  await waitFor(async () => expect(await volume('F3')).toBeCloseTo(31640, 6), { timeout: 30_000 })
  expect(await volume('FOREIGN')).toBeCloseTo(72, 6)
  expect(h.dag.getNode('F3')!.payload.suppressedSlots).toEqual([2])
  fireEvent.click(screen.getByTestId('workbench-undo'))
  await waitFor(() => expect(h.dag.getNode('F3')!.payload.suppressedSlots).toEqual([]))
}, 180_000)
