// @vitest-environment jsdom
//
// P2-26 (owner tryout 11-22): in Extrude's region picking a second prompt bar stacked on the view's
// own pick bar, and the auto-picked profile could not be unpicked: a click on it picked it again.
//  - A click on a region Extrude holds (the auto-picked whole sketch too) gives it back; with none
//    left there is no preview and Finish waits for a pick. A second click takes it again.
//  - The hover asks the same question, so it shows what the click does.
//  - While "Pick profile in viewport" runs the card adds no second prompt bar, the old pick is not
//    lit over the view's own lit set, and the preview follows what the view lights.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { stubCanvas2d } from './stubCanvas2d'
import { waitForLoadedModel3d as waitFor } from './loadTolerantWaitFor'
import { SolidsWorkbenchPage } from '../../components/model3d'
import { createLocalGeomService } from '../../geom'
import { createFakeSceneRuntime, type FakeSceneRuntime } from './fakeSceneRuntime'
import type { CreateSceneRuntime } from '../../components/model3d/sceneRuntime'
import { mintRectangleSketch } from './mintRectangleSketch'
import { PROFILE_PICK_HOVER_COLOR, PROFILE_PICK_UNPICK_COLOR, PROFILE_PICK_UNPICK_WIDTH_PX } from '../../components/model3d/runtime/sketchOutlinePaint'
import type { ProfileRegion } from '../../geom/geom-service'
import { CommandHistory, FeatureDag } from '../../doc'
import { ExtrudeDialog, type ExtrudePreviewIntent } from '../../components/model3d/dialogs/ExtrudeDialog'
import { getRunningCard } from '../../components/model3d/runtime/runningCard'
import { offerProfileTarget, profileTargetHolds } from '../../components/model3d/runtime/profileTarget'
import { profilePickCandidatesForSketch, type ProfilePickRequest, type ProfilePickResult } from '../../components/model3d/workbench/profileRegionPicker'
import { regionProfileSelector } from '../../components/model3d/workbench/regionSelector'
import { NO_PROFILE, isNoProfile, profileHeld, toggleProfile } from '../../components/model3d/workbench/profileToggle'

let restoreCanvas2d: (() => void) | null = null
beforeEach(() => { restoreCanvas2d = stubCanvas2d() })
afterEach(() => { restoreCanvas2d?.(); restoreCanvas2d = null; vi.restoreAllMocks(); cleanup() })

const XY = { origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 1 }, xDir: { x: 1, y: 0, z: 0 } }

function square(sketchId: string, id: string, x: number): ProfileRegion {
  return {
    sketchId, plane: XY,
    loops: [[
      { kind: 'line', a: [x, 0], b: [x + 10, 0], srcId: `${id}.0` },
      { kind: 'line', a: [x + 10, 0], b: [x + 10, 10], srcId: `${id}.1` },
      { kind: 'line', a: [x + 10, 10], b: [x, 10], srcId: `${id}.2` },
      { kind: 'line', a: [x, 10], b: [x, 0], srcId: `${id}.3` },
    ]],
  }
}

function doc(regionCount: 1 | 2) {
  const dag = new FeatureDag()
  const regions = [square('SK1', 'a', 0), square('SK1', 'b', 20)].slice(0, regionCount)
  dag.insertNode({ id: 'SK1', kind: 'sketch', payload: { name: 'Sketch on XY', profile: regions[0], regions } })
  return { dag, history: new CommandHistory(dag), regions }
}

const OPTIONS = [{ id: 'SK1', label: 'Sketch on XY' }]
const hitOf = (region: ProfileRegion, regions: ProfileRegion[]): ProfilePickResult => ({ sketchId: 'SK1', profileSelector: regionProfileSelector(region, regions) })
const cardProfile = (): unknown => (getRunningCard()?.sections.flatMap((s) => s.fields).find((f) => f.id === 'profile') as { value?: unknown } | undefined)?.value

describe('P2-26 toggleProfile', () => {
  const { regions } = doc(2)
  const candidates = profilePickCandidatesForSketch('SK1', regions[0], regions)
  const [a, b] = regions.map((region) => hitOf(region, regions))

  it('the whole sketch holds every region; a click gives one back and keeps the rest', () => {
    const held = { sketchId: 'SK1', profileSelector: undefined }
    expect(profileHeld(held, a, candidates)).toBe(true)
    expect(toggleProfile(held, a, candidates)).toEqual(b.profileSelector)
  })

  it('the last region given back leaves no profile; a click takes it again', () => {
    const one = { sketchId: 'SK1', profileSelector: a.profileSelector }
    expect(toggleProfile(one, a, candidates)).toEqual(NO_PROFILE)
    expect(isNoProfile(NO_PROFILE)).toBe(true)
    const none = { sketchId: 'SK1', profileSelector: NO_PROFILE }
    expect(profileHeld(none, a, candidates)).toBe(false)
    expect(toggleProfile(none, a, candidates)).toEqual(a.profileSelector)
  })

  it('a click on an unheld region of the same sketch adds it; another sketch starts over', () => {
    const one = { sketchId: 'SK1', profileSelector: a.profileSelector }
    const both = toggleProfile(one, b, candidates)
    expect(both.kind).toBe('regions')
    expect(both.kind === 'regions' ? both.regions.length : 0).toBe(2)
    const other = { sketchId: 'SK9', profileSelector: undefined }
    expect(profileHeld(other, a, candidates)).toBe(false)
    expect(toggleProfile(other, a, candidates)).toEqual(a.profileSelector)
  })
})

describe('P2-26 Extrude: a click on the held profile unpicks it and the preview follows', () => {
  it('auto-picked one-region sketch: click unpicks (no preview, Finish waits), click picks again', () => {
    const { regions, ...rest } = doc(1)
    const intents: (ExtrudePreviewIntent | null)[] = []
    render(<ExtrudeDialog {...rest} mode="create" sketchOptions={OPTIONS} onApplied={() => {}} onClose={() => {}} onPreviewIntent={(intent) => intents.push(intent)} />)
    expect(cardProfile()).toBe('Whole sketch')
    expect(intents.at(-1)).not.toBeNull()
    const hit = hitOf(regions[0], regions)
    // the hover over it says the click gives it back
    expect(profileTargetHolds(hit)).toBe(true)

    act(() => { offerProfileTarget(hit) })
    expect(cardProfile()).toBe('0 of 1 regions')
    expect(intents.at(-1)).toBeNull()
    expect(getRunningCard()?.applyBlocked).toBe('sketch-and-model-workbench:ExtrudeDialog.pickProfileInViewport')
    expect(profileTargetHolds(hit)).toBe(false)

    act(() => { offerProfileTarget(hit) })
    expect(cardProfile()).toBe('1 of 1 regions')
    expect(intents.at(-1)?.profileSelector).toEqual(hit.profileSelector)
    expect(getRunningCard()?.applyBlocked).toBeUndefined()
  })

  it('"Pick profile in viewport": one prompt bar, the old pick is not lit, the preview follows what the view lights', () => {
    const { regions, ...rest } = doc(2)
    const intents: (ExtrudePreviewIntent | null)[] = []
    const selections: unknown[] = []
    let request: ProfilePickRequest | null = null
    const onStartProfilePick = vi.fn((r: ProfilePickRequest) => { request = r; return () => r.onCancel() })
    render(<ExtrudeDialog {...rest} mode="create" sketchOptions={OPTIONS} onApplied={() => {}} onClose={() => {}}
      onStartProfilePick={onStartProfilePick} onPreviewIntent={(intent) => intents.push(intent)}
      onProfileSelectionChange={(selection) => selections.push(selection)} />)
    // the auto-picked whole sketch is lit before the pick
    expect(selections.at(-1)).toEqual({ sketchId: 'SK1', profileSelector: { kind: 'whole-sketch' } })
    fireEvent.click(screen.getByTestId('extrude-pick-profile'))
    const started = request as ProfilePickRequest | null
    if (started === null) throw new Error('the pick did not start')
    // the view's pick bar is the one bar: the card adds no prompt while it runs
    expect(getRunningCard()?.prompt).toBeUndefined()
    // only what the view lights is lit while it runs
    expect(selections.at(-1)).toBeNull()

    act(() => { started.onSelectionChange?.([]) })
    expect(intents.at(-1)).toBeNull()
    const b = hitOf(regions[1], regions)
    act(() => { started.onSelectionChange?.([b]) })
    expect(intents.at(-1)?.profileSelector).toEqual(b.profileSelector)
    act(() => { started.onSelectionChange?.([]) })
    expect(intents.at(-1)).toBeNull()
  })
})

/** The hover outline in the scene: 'take' (hover colour), 'give back' (plain sketch colour, wide) or none. */
function hoverKind(runtime: FakeSceneRuntime): string {
  const kinds: string[] = []
  runtime.scene.traverse((object) => {
    const material = (object as { material?: { color?: { getHex(): number }; linewidth?: number } }).material
    const color = material?.color?.getHex?.()
    if (color === PROFILE_PICK_HOVER_COLOR) kinds.push('take')
    else if (color === PROFILE_PICK_UNPICK_COLOR && material?.linewidth === PROFILE_PICK_UNPICK_WIDTH_PX) kinds.push('give back')
  })
  return kinds.join(',') || 'none'
}

describe('P2-26 the hover over a held region shows that a click gives it back (real page)', () => {
  it('auto-picked sketch: the hover says give back; after the click it says take', async () => {
    let runtime: FakeSceneRuntime | null = null
    const create: CreateSceneRuntime = () => { runtime = createFakeSceneRuntime(); return runtime }
    render(<SolidsWorkbenchPage createClient={createLocalGeomService} createSceneRuntime={create} />)
    await waitFor(() => expect(screen.getByTestId('solids-workbench-status').textContent).toMatch(/ready/i), { timeout: 20_000 })
    await mintRectangleSketch({ width: '40', height: '20', offset: '10' }) // x 10..50
    await waitFor(() => expect(screen.getByTestId('feature-row-SK1')).toBeTruthy())
    const rt = runtime as unknown as FakeSceneRuntime
    const canvas = screen.getByTestId('solids-workbench-canvas')
    rt.rayOverride = { origin: { x: 500, y: 500, z: 1000 }, direction: { x: 0, y: 0, z: 1 } }
    fireEvent.click(canvas)
    fireEvent.click(screen.getByTestId('workbench-extrude'))

    rt.rayOverride = { origin: { x: 30, y: 10, z: 1000 }, direction: { x: 0, y: 0, z: -1 } }
    fireEvent.pointerMove(canvas)
    await waitFor(() => expect(hoverKind(rt)).toBe('give back'))
    fireEvent.click(canvas)
    await waitFor(() => expect(cardProfile()).toBe('0 of 1 regions'))
    await waitFor(() => expect(hoverKind(rt)).toBe('take'))
    fireEvent.click(canvas)
    await waitFor(() => expect(cardProfile()).toBe('1 of 1 regions'))
    await waitFor(() => expect(hoverKind(rt)).toBe('give back'))
  }, 60_000)
})
