// @vitest-environment jsdom
//
// WO-3247: Model > Create > Feature pattern on the mounted Model screen with
// the REAL geometry kernel. The route under test is the application's own: a
// Hole selected in the feature tree -> the rail's Feature pattern button ->
// FeaturePatternDialog (preview) -> createFeatureCommand / tree Edit ->
// EditFeaturePayloadCommand -> handleDialogApplied's regen ->
// makeReplayExecutor's featurePattern branch -> the shared
// src/doc/features/featurePattern.ts adapter -> makeHole per member.
//
// The body: the rectangle sketch [10,50]x[0,20] on XY extruded 5 mm (4000
// mm3). The seed: a through D4 hole at (15, 10, 5) (20 pi mm3 each). +X
// spacing 10 count 4 puts members at x = 25, 35, 45; suppressing member 2
// leaves 25 and 45 under the same ids.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { waitForLoadedModel3d as waitFor } from './loadTolerantWaitFor'
import type { SolidsWorkbenchHooks } from '../../components/model3d'
import { SolidsWorkbenchPage } from '../../components/model3d'
import { createLocalGeomService, type GeomClient } from '../../geom'
import type { HoleRequest, OpResult } from '../../geom/geom-service'
import { createFeatureCommand } from '../../components/model3d/dialogs/createFeatureCommand'
import { createFakeSceneRuntime } from './fakeSceneRuntime'
import { stubCanvas2d } from './stubCanvas2d'
import { mintRectangleSketch } from './mintRectangleSketch'
import { getRunningCard } from '../../components/model3d/runtime/runningCard'
import { handleTip } from '../../components/model3d/inview/handleSpec'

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

const preset = (label: string): HTMLElement => within(screen.getByTestId('feature-pattern-dir')).getByRole('radio', { name: label })

function commitField(testId: string, raw: string): void {
  const input = screen.getByTestId(testId).querySelector('input') as HTMLInputElement
  fireEvent.change(input, { target: { value: raw } })
  fireEvent.blur(input)
}

async function volumeOf(id: string): Promise<number> {
  return (await hooks().client.measure(hooks().getBodyHandle(id)!, 'volume')).value
}

describe('WO-3247: Feature pattern on the Model screen', () => {
  it('patterns the selected Hole: preview, Apply, member suppression through tree Edit, out-of-plane refused, undo', async () => {
    await bootWithHole()

    // Nothing selected: the button says to select a Hole and stays off.
    const button = screen.getByTestId('workbench-feature-pattern') as HTMLButtonElement
    expect(button.disabled).toBe(true)
    fireEvent.click(screen.getByTestId('feature-row-F2'))
    await waitFor(() => expect((screen.getByTestId('workbench-feature-pattern') as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByTestId('workbench-feature-pattern'))

    expect(screen.getByTestId('feature-pattern-seed').textContent).toBe('Hole F2')
    expect((screen.getByTestId('feature-pattern-target') as HTMLSelectElement).value).toBe('F2')
    // the face is XY, so +X is the first in-plane preset
    expect(preset('+X').getAttribute('aria-checked')).toBe('true')
    commitField('feature-pattern-spacing', '10')
    commitField('feature-pattern-count', '4')
    await waitFor(() => expect(screen.getByTestId('feature-pattern-member-3').textContent).toMatch(/Member 3 at 45, 10, 5/))

    // A direction out of the face's plane is refused here, Apply stays off.
    fireEvent.click(preset('+Z'))
    expect(screen.getByTestId('feature-pattern-problem').textContent).toMatch(/must lie in the face the hole is drilled in/)
    expect((screen.getByTestId('dialog-shell-apply') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(preset('+X'))
    expect(screen.queryByTestId('feature-pattern-problem')).toBeNull()

    await waitFor(() => expect(screen.getByTestId('feature-pattern-preview-status').getAttribute('data-state')).toBe('ready'), { timeout: 30_000 })
    expect(screen.getByTestId('feature-pattern-preview-status').textContent).toMatch(/Preview: 3 more holes/)
    // the preview never enters history
    expect(hooks().dag.has('F3')).toBe(false)

    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    await waitFor(() => expect(hooks().getBodyHandle('F3')).not.toBeUndefined(), { timeout: 30_000 })
    const node = hooks().dag.getNode('F3')!
    expect(node.payload).toMatchObject({
      opType: 'featurePattern', version: 1, seedFeatureId: 'F2', targetBodyId: 'F2',
      distribution: { kind: 'linear', direction: { x: 1, y: 0, z: 0 }, spacingMm: 10, count: 4 }, suppressedSlots: [],
    })
    expect([...node.consumes].sort()).toEqual(['F2'])
    await waitFor(() => expect(memberCalls('F3').map((c) => c.points[0].x)).toEqual([25, 35, 45]))
    expect(Math.abs((await volumeOf('F3')) - (4000 - 80 * Math.PI)) / 4000).toBeLessThan(1e-6)

    // Edit from the tree: suppress member 2; members 1 and 3 keep their ids.
    holeCalls.length = 0
    fireEvent.contextMenu(screen.getByTestId('feature-row-F3'))
    fireEvent.click(screen.getByTestId('tree-context-menu-edit'))
    expect((screen.getByTestId('feature-pattern-target') as HTMLSelectElement).value).toBe('F2')
    fireEvent.click(screen.getByTestId('feature-pattern-suppress-2'))
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    await waitFor(() => expect(hooks().dag.getNode('F3')?.payload.suppressedSlots).toEqual([2]))
    await waitFor(() => expect(memberCalls('F3').slice(-2).map((c) => c.featureId)).toEqual(['F3:PAT:i1:F2', 'F3:PAT:i3:F2']), { timeout: 30_000 })
    await waitFor(async () => expect(Math.abs((await volumeOf('F3')) - (4000 - 60 * Math.PI)) / 4000).toBeLessThan(1e-6), { timeout: 30_000 })

    // Undo puts member 2 back.
    fireEvent.click(screen.getByTestId('workbench-undo'))
    await waitFor(() => expect(hooks().dag.getNode('F3')?.payload.suppressedSlots).toEqual([]))
  }, 180_000)

  it('In-view handles B9: the dialog publishes its New UI card, and the spacing is an arrow to the last member', async () => {
    await bootWithHole()
    fireEvent.click(screen.getByTestId('feature-row-F2'))
    await waitFor(() => expect((screen.getByTestId('workbench-feature-pattern') as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByTestId('workbench-feature-pattern'))
    commitField('feature-pattern-spacing', '10')
    commitField('feature-pattern-count', '4')
    await waitFor(() => expect(getRunningCard()?.kind).toBe('feature-pattern'))
    const card = getRunningCard()!
    expect(card.needsDialog).toBe(false)
    expect(card.sections.flatMap((s) => s.fields.map((f) => f.id))).toEqual(['seed', 'target', 'direction', 'spacing', 'count', 'member-1', 'member-2', 'member-3'])
    const [h, ...rest] = card.handles ?? []
    expect(rest).toHaveLength(0)
    expect(h.fieldId).toBe('spacing')
    // the grip is the last member: seed (15,10,5) + 3 x 10 along +X
    expect(handleTip(h, 10)).toEqual([45, 10, 5])

    // card edits are the dialog's edits
    card.setField('count', 3)
    await waitFor(() => expect((screen.getByTestId('feature-pattern-count').querySelector('input') as HTMLInputElement).value).toBe('3'))
    getRunningCard()!.setField('member-2', false)
    await waitFor(() => expect((screen.getByTestId('feature-pattern-suppress-2') as HTMLInputElement).checked).toBe(true))
    getRunningCard()!.setField('spacing', 12)
    await waitFor(() => expect(screen.getByTestId('feature-pattern-member-1').textContent).toMatch(/Member 1 at 27, 10, 5/))
    // a direction off the face blocks OK on the card in the dialog's own words
    getRunningCard()!.setField('direction', 'pz')
    await waitFor(() => expect(getRunningCard()?.applyBlocked).toBe('feature-pattern.wo3247:problemOutOfPlane'))
  }, 180_000)

  it('a seed diameter edit carries every member', async () => {
    await bootWithHole()
    fireEvent.click(screen.getByTestId('feature-row-F2'))
    await waitFor(() => expect((screen.getByTestId('workbench-feature-pattern') as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByTestId('workbench-feature-pattern'))
    commitField('feature-pattern-spacing', '10')
    commitField('feature-pattern-count', '3')
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    await waitFor(() => expect(hooks().getBodyHandle('F3')).not.toBeUndefined(), { timeout: 30_000 })

    holeCalls.length = 0
    const seed = hooks().dag.getNode('F2')!
    const { EditFeaturePayloadCommand } = await import('../../components/model3d/dialogs/EditFeaturePayloadCommand')
    hooks().history.execute(new EditFeaturePayloadCommand('F2', { ...seed.payload, style: { kind: 'simple', diameter: 6 } }, seed.consumes))
    await hooks().fullResync(['F2'])
    await waitFor(() => expect(memberCalls('F3').map((c) => c.style)).toEqual([{ kind: 'simple', diameter: 6 }, { kind: 'simple', diameter: 6 }]), { timeout: 30_000 })
    await waitFor(async () => expect(Math.abs((await volumeOf('F3')) - (4000 - 135 * Math.PI)) / 4000).toBeLessThan(1e-6), { timeout: 30_000 })
  }, 180_000)
})
