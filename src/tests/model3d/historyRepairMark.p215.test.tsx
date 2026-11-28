// @vitest-environment jsdom
//
// P2-15 (owner 11-22, issue #1860): break a rolled-back step on purpose and prove the Design history
// repair mark. His words: the step "doesn't throw an error until you roll it back down ... it notices
// that that face ID or edge ID that it is using for its definition no longer exists and asks the user
// to rectify it ... we don't throw up a bunch of weird text all over the place. We have a good clean
// indication that that needs to be fixed through coloration or something else."
//
// Real SolidsWorkbenchPage + real occt-wasm kernel. Block (40x20x20) + Hole on its top face; roll the
// bar above the Hole; add a Shell that opens (removes) that top face; drag the bar down.
//   (1) nothing is refused or shown while the bar is above the Hole;
//   (2) on drag-down the Hole row shows the needs-repair mark (the same amber mark a sketch whose face
//       is gone shows), its row text stays its name, one console line, no on-screen text stack;
//   (3) the operator re-picks a face (Reattach) and the Hole rebuilds.
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react'
import { waitForLoadedModel3d as waitFor } from './loadTolerantWaitFor'
import { SolidsWorkbenchPage, type SolidsWorkbenchHooks } from '../../components/model3d'
import { createLocalGeomService } from '../../geom'
import { createFakeSceneRuntime } from './fakeSceneRuntime'
import { stubCanvas2d } from './stubCanvas2d'
import { mintRectangleSketch } from './mintRectangleSketch'
import { useCamStore } from '../../store'
import { readHostedSnapshot } from '../../ui2/model/modelPort'

afterEach(cleanup)
let restoreCanvas2d: (() => void) | null = null
beforeEach(() => { restoreCanvas2d = stubCanvas2d(); useCamStore.setState({ consoleEvents: [] }) })
afterEach(() => { restoreCanvas2d?.(); restoreCanvas2d = null })

function commitField(testId: string, raw: string): void {
  const input = screen.getByTestId(testId).querySelector('input') as HTMLInputElement
  fireEvent.change(input, { target: { value: raw } })
  fireEvent.blur(input)
}
function hooks(): SolidsWorkbenchHooks {
  const h = window.__solidsWorkbenchHooks
  if (h === undefined) throw new Error('__solidsWorkbenchHooks not installed')
  return h
}
function badgeOf(id: string): HTMLElement {
  return within(screen.getByTestId(`feature-row-${id}`)).getByTestId('feature-status-badge')
}
const consoleLines = (): string[] => useCamStore.getState().consoleEvents.map((e) => `${e.severity}: ${e.message}`)
const problemLines = (): string[] => useCamStore.getState().consoleEvents.filter((e) => e.severity === 'error' || e.severity === 'warning').map((e) => e.message)

describe('Design history repair mark (P2-15, real occt-wasm kernel)', () => {
  it('a Shell added above a rolled-back Hole removes its face; drag-down marks the Hole for repair; re-pick rebuilds it', async () => {
    const runtime = createFakeSceneRuntime()
    render(<SolidsWorkbenchPage createClient={createLocalGeomService} createSceneRuntime={() => runtime} />)
    await waitFor(() => expect(screen.getByTestId('solids-workbench-status').textContent).toMatch(/ready/i), { timeout: 20_000 })

    // Block x:[10,50] y:[0,20] z:[0,20].
    await mintRectangleSketch({ width: '40', height: '20', offset: '10' })
    await waitFor(() => expect(screen.getByTestId('feature-row-SK1')).toBeTruthy())
    fireEvent.click(screen.getByTestId('workbench-extrude'))
    commitField('extrude-distance', '20')
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    await waitFor(() => expect(hooks().getBodyHandle('F1')).not.toBeUndefined(), { timeout: 20_000 })

    // Hole F2 on the top face at (20,5,20): 6 mm, 5 deep.
    fireEvent.click(screen.getByTestId('workbench-hole'))
    runtime.rayOverride = { origin: { x: 20, y: 5, z: 100 }, direction: { x: 0, y: 0, z: -1 } }
    fireEvent.click(screen.getByTestId('solids-workbench-canvas'))
    await waitFor(() => expect(screen.getByTestId('hole-diameter')).toBeTruthy())
    commitField('hole-diameter', '6')
    commitField('hole-blind-distance', '5')
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    await waitFor(() => expect(hooks().getBodyHandle('F2')).not.toBeUndefined(), { timeout: 20_000 })
    expect(badgeOf('F2').dataset.status).toBe('ok')

    // Roll the bar above the Hole.
    fireEvent.click(screen.getByTestId('rollback-marker-up'))
    await waitFor(() => expect(hooks().dag.isRolledBack('F2')).toBe(true))

    // Shell F3 opens the top face the Hole was drilled on; it lands at the bar.
    fireEvent.click(screen.getByTestId('workbench-shell'))
    runtime.rayOverride = { origin: { x: 30, y: 10, z: 100 }, direction: { x: 0, y: 0, z: -1 } }
    fireEvent.click(screen.getByTestId('solids-workbench-canvas'))
    await waitFor(() => expect(screen.getByTestId('shell-face-count').textContent).toMatch(/1 face to open/i))
    await waitFor(() => expect(screen.getByTestId('shell-preview-status').getAttribute('data-status')).toBe('ready'), { timeout: 20_000 })
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    await waitFor(() => expect(hooks().getBodyHandle('F3')).not.toBeUndefined(), { timeout: 20_000 })

    // (1) Above the Hole: nothing refused, nothing shown. The Hole is simply rolled back.
    expect(hooks().dag.featureOrder().slice(-3)).toEqual(['F1', 'F3', 'F2'])
    expect(hooks().dag.isRolledBack('F2')).toBe(true)
    expect(badgeOf('F2').dataset.status).toBe('rolledBack')
    expect(badgeOf('F3').dataset.status).toBe('ok')
    expect(problemLines()).toEqual([])

    // (2) Drag the bar down: the Hole's face is gone.
    const before = useCamStore.getState().consoleEvents.length
    fireEvent.click(screen.getByTestId('rollback-marker-down'))
    await waitFor(() => expect(hooks().dag.isRolledBack('F2')).toBe(false))
    await waitFor(() => expect(badgeOf('F2').dataset.status).toBe('degraded'), { timeout: 20_000 })
    // One plain sentence, in the tooltip and one console line; never an id, an index or kernel words.
    const tip = badgeOf('F2').dataset.tooltip ?? ''
    expect(tip).toMatch(/pick it again|place its center/i)
    expect(tip).not.toMatch(/F1:|capEnd|index|trimmed|coplanar/i)
    await waitFor(() => expect(useCamStore.getState().consoleEvents.length).toBeGreaterThan(before))
    const added = useCamStore.getState().consoleEvents.slice(before).filter((e) => e.severity !== 'info' && e.severity !== 'success')
    expect(added.length).toBe(1)
    expect(added[0].message).not.toMatch(/F1:|capEnd|index|trimmed|coplanar/i)
    // No on-screen text stack: the row reads its name only; no alert banner on the page.
    expect(screen.getByTestId('feature-row-F2').textContent).toBe('Hole F2')
    expect(document.querySelectorAll('[role="alert"]').length).toBe(0)
    // The New UI Design history reads the same mark (its amber needs-repair dot).
    const shownRow = (id: string) => readHostedSnapshot(hooks(), null).features.find((f) => f.id === id)
    expect(shownRow('F2')?.degraded).toBe(true)
    expect(shownRow('F3')?.degraded).toBe(false)
    // The steps above it are untouched.
    expect(badgeOf('F1').dataset.status).toBe('ok')
    expect(badgeOf('F3').dataset.status).toBe('ok')

    // (3) Select the Hole; the rail offers Reattach; re-pick the shelled floor (z=2) and it rebuilds.
    fireEvent.click(screen.getByTestId('feature-row-F2'))
    await waitFor(() => expect(screen.getByTestId('workbench-reattach-face')).toBeTruthy())
    fireEvent.click(screen.getByTestId('workbench-reattach-face'))
    expect(screen.getByTestId('solids-workbench-pick-hint')).toBeTruthy()
    runtime.rayOverride = { origin: { x: 20, y: 10, z: 100 }, direction: { x: 0, y: 0, z: -1 } }
    fireEvent.click(screen.getByTestId('solids-workbench-canvas'))
    await waitFor(() => expect(badgeOf('F2').dataset.status).toBe('ok'), { timeout: 20_000 })
    await waitFor(() => expect(screen.queryByTestId('solids-workbench-pick-hint')).toBeNull())
    expect(shownRow('F2')?.degraded).toBe(false)
    const payload = hooks().dag.getNode('F2')!.payload as { faceId: string; points: { x: number; y: number; z: number }[]; ownerId: string }
    expect(payload.ownerId).toBe('F3')
    expect(payload.faceId).not.toBe('F1:XTR:SK1:capEnd')
    expect(payload.points[0].z).toBeCloseTo(2, 3)
    // The hole is really cut: 6 mm x 5 deep comes out of the shelled block's floor (2 mm thick, so 2 deep).
    const shellVol = await hooks().client.measure(hooks().getBodyHandle('F3')!, 'volume')
    const holeVol = await hooks().client.measure(hooks().getBodyHandle('F2')!, 'volume')
    expect(shellVol.value - holeVol.value).toBeGreaterThan(Math.PI * 9 * 2 * 0.98)
    // The repair is one step: Undo puts the broken reference (and its mark) back, Redo repairs again.
    fireEvent.click(screen.getByTestId('workbench-undo'))
    await waitFor(() => expect(badgeOf('F2').dataset.status).toBe('degraded'), { timeout: 20_000 })
    fireEvent.click(screen.getByTestId('workbench-redo'))
    await waitFor(() => expect(badgeOf('F2').dataset.status).toBe('ok'), { timeout: 20_000 })
    console.log('P2-15 console:\n' + consoleLines().join('\n'))
  }, 120_000)
})
