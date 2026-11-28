// @vitest-environment jsdom
// WO-3249: circular pattern through the mounted production Model page.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { waitForLoadedModel3d as waitFor } from './loadTolerantWaitFor'
import type { SolidsWorkbenchHooks } from '../../components/model3d'
import { SolidsWorkbenchPage } from '../../components/model3d'
import { createLocalGeomService, type GeomClient } from '../../geom'
import type { HoleRequest, OpResult } from '../../geom/geom-service'
import { createFeatureCommand } from '../../components/model3d/dialogs/createFeatureCommand'
import { createFakeSceneRuntime } from './fakeSceneRuntime'
import { stubCanvas2d } from './stubCanvas2d'
import { mintRectangleSketch } from './mintRectangleSketch'

afterEach(cleanup)
let restoreCanvas2d: (() => void) | null = null
beforeEach(() => { restoreCanvas2d = stubCanvas2d() })
afterEach(() => { restoreCanvas2d?.(); restoreCanvas2d = null })

function hooks(): SolidsWorkbenchHooks {
  const value = window.__solidsWorkbenchHooks
  if (value === undefined) throw new Error('__solidsWorkbenchHooks not installed')
  return value
}

const holeCalls: HoleRequest[] = []
function realClient(): GeomClient {
  const client = createLocalGeomService()
  const makeHole = client.makeHole.bind(client)
  client.makeHole = async (req: HoleRequest): Promise<OpResult> => {
    holeCalls.push(req)
    return makeHole(req)
  }
  return client
}

const memberCalls = (patternId: string): HoleRequest[] => holeCalls.filter((c) => c.featureId.startsWith(`${patternId}:PAT:`))

async function bootWithHole(): Promise<void> {
  holeCalls.length = 0
  render(<SolidsWorkbenchPage createClient={realClient} createSceneRuntime={createFakeSceneRuntime} />)
  await waitFor(() => expect(screen.getByTestId('solids-workbench-status').textContent).toMatch(/ready/i), { timeout: 30_000 })
  await mintRectangleSketch()
  hooks().history.execute(createFeatureCommand(hooks().dag, {
    id: 'F1', kind: 'feature', consumes: ['SK1'],
    payload: { opType: 'extrude', sketchId: 'SK1', distance: 5, direction: 'up', boolMode: 'newBody', name: 'Block' },
  }))
  await hooks().fullResync(['F1'])
  await waitFor(() => expect(hooks().getBodyHandle('F1')).not.toBeUndefined(), { timeout: 30_000 })
  const snaps = await hooks().client.snapshotsFor(hooks().getBodyHandle('F1')!)
  const top = Object.keys(snaps).find((id) => snaps[id].type === 'plane' && Math.abs(snaps[id].centroid[2] - 5) < 1e-9)!
  const point = { x: 15, y: 10, z: 5 }
  hooks().history.execute(createFeatureCommand(hooks().dag, {
    id: 'F2', kind: 'feature', consumes: ['F1'],
    payload: { opType: 'hole', ownerId: 'F1', faceId: top, points: [point], style: { kind: 'simple', diameter: 4 }, depth: { kind: 'throughAll' }, seed: point, normal: { x: 0, y: 0, z: 1 }, placement: { kind: 'single' }, name: 'Hole F2' },
  }))
  await hooks().fullResync(['F2'])
  await waitFor(() => expect(hooks().getBodyHandle('F2')).not.toBeUndefined(), { timeout: 30_000 })
  // The tree row renders a moment after the body handle exists; wait for it before clicking it.
  await waitFor(() => expect(screen.getByTestId('feature-row-F2')).toBeTruthy(), { timeout: 30_000 })
}

function commitField(testId: string, raw: string): void {
  const input = screen.getByTestId(testId).querySelector('input') as HTMLInputElement
  fireEvent.change(input, { target: { value: raw } }); fireEvent.blur(input)
}
async function volumeOf(id: string) { return (await hooks().client.measure(hooks().getBodyHandle(id)!, 'volume')).value }
async function openPattern() {
  fireEvent.click(screen.getByTestId('feature-row-F2'))
  await waitFor(() => expect((screen.getByTestId('workbench-feature-pattern') as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByTestId('workbench-feature-pattern'))
  fireEvent.change(screen.getByTestId('feature-pattern-kind'), { target: { value: 'circular' } })
  commitField('feature-pattern-origin-x', '20')
  commitField('feature-pattern-origin-y', '10')
  commitField('feature-pattern-count', '4')
}
describe('WO-3249 circular pattern on Model screen', () => {
  it('previews, applies, reloads edits, suppresses with stable ids and undoes atomically', async () => {
    await bootWithHole(); await openPattern()
    expect(screen.getByTestId('feature-pattern-member-1').textContent).toMatch(/20, 5, 5/)
    await waitFor(() => expect(screen.getByTestId('feature-pattern-preview-status').getAttribute('data-state')).toBe('ready'), { timeout: 30_000 })
    expect(hooks().dag.has('F3')).toBe(false)
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    await waitFor(() => expect(hooks().getBodyHandle('F3')).not.toBeUndefined(), { timeout: 30_000 })
    expect(hooks().dag.getNode('F3')!.payload.distribution).toMatchObject({ kind: 'circular', count: 4, extent: 'fullCircle', axis: { origin: { x: 20, y: 10, z: 0 } } })
    expect(await volumeOf('F3')).toBeCloseTo(4000 - 80 * Math.PI, 6)
    fireEvent.contextMenu(screen.getByTestId('feature-row-F3'))
    fireEvent.click(screen.getByTestId('tree-context-menu-edit'))
    expect((screen.getByTestId('feature-pattern-kind') as HTMLSelectElement).value).toBe('circular')
    expect(screen.getByTestId('feature-pattern-origin-x').querySelector('input')!.value).toBe('20')
    fireEvent.click(screen.getByTestId('feature-pattern-suppress-2'))
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    await waitFor(async () => expect(await volumeOf('F3')).toBeCloseTo(4000 - 60 * Math.PI, 6), { timeout: 30_000 })
    expect(memberCalls('F3').slice(-2).map(c => c.featureId)).toEqual(['F3:PAT:i1:F2', 'F3:PAT:i3:F2'])
    fireEvent.click(screen.getByTestId('workbench-undo'))
    await waitFor(() => expect(hooks().dag.getNode('F3')?.payload.suppressedSlots).toEqual([]))
  }, 180_000)
  it('arc controls include both ends and oblique axes disable Apply and preview', async () => {
    await bootWithHole(); await openPattern()
    // Radius 6 keeps D4 holes separate at a 45-degree step.
    commitField('feature-pattern-origin-x', '21')
    fireEvent.change(screen.getByTestId('feature-pattern-extent'), { target: { value: 'arc' } })
    commitField('feature-pattern-angle', '90'); commitField('feature-pattern-count', '3')
    expect(screen.getByTestId('feature-pattern-member-1').textContent).toMatch(/16.757, 5.757, 5/)
    expect(screen.getByTestId('feature-pattern-member-2').textContent).toMatch(/21, 4, 5/)
    commitField('feature-pattern-axis-x', '1')
    expect(screen.getByTestId('feature-pattern-circular-problem').textContent).toMatch(/parallel to the host face normal/)
    expect((screen.getByTestId('dialog-shell-apply') as HTMLButtonElement).disabled).toBe(true)
    commitField('feature-pattern-axis-x', '0')
    await waitFor(() => expect(screen.getByTestId('feature-pattern-preview-status').getAttribute('data-state')).toBe('ready'), { timeout: 30_000 })
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    await waitFor(() => expect(hooks().getBodyHandle('F3')).not.toBeUndefined(), { timeout: 30_000 })
    expect(await volumeOf('F3')).toBeCloseTo(4000 - 60 * Math.PI, 6)
  }, 180_000)
})
