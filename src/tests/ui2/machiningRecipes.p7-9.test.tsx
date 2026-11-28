// @vitest-environment jsdom
//
// P7-9: a setup's operation sequence is saved as a machining recipe in Main Home's library and
// applied to another part's setup. What a machinist could hit: the applied operations must carry
// the saved settings (heights, passes, feeds) and tools, never the old part's picked geometry,
// and each tool must be one this library really has (same id, the same cutter, or added).
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createElement as h } from 'react'
import { useCamStore } from '../../store'
import { useProjectPicker } from '../../lib/projectOpen/picker'
import type { Operation, Tool } from '../../types'
import { StartWindow } from '../../ui2/home/StartWindow'
import { LibraryWindows } from '../../ui2/home/LibraryWindows'
import { machiningRecipes, useLibraryWindow } from '../../ui2/home/libraryStores'
import { resetJobLedgerForTest } from '../../ui2/home/jobLedger'
import { smartHeightAuthorityFixture } from '../helpers/smartHeightAuthorityFixture'
import { newSetupWithStock } from '../../ui2/setup/setupWorkflow'
import { planRecipeTools } from '../../lib/recipes/recipeLibrary'

const state = () => useCamStore.getState()

function tool(id: string, name: string, type: Tool['type'], diameter: number): Tool {
  return {
    id, name, type, diameter, fluteLength: 20, shankDiameter: diameter, overallLength: 60,
    numberOfFlutes: type === 'drill' ? 2 : 3, material: 'carbide', coating: 'none', notes: '',
    feedsAndSpeeds: { default: { rpm: 18000, feedRate: 1500, plungeRate: 300, depthOfCut: 1.5, stepover: diameter / 2 } },
  }
}

function op(id: string, name: string, type: Operation['type'], toolId: string, stepdown: number): Operation {
  const heights = {
    clearanceHeight: 15, clearanceHeightMode: 'absolute' as const, retractHeight: 5, feedHeight: 2,
    topHeight: 0, topHeightMode: 'stock_top' as const, bottomHeight: -4, bottomHeightMode: 'absolute' as const,
  }
  const params = { geometryId: `geo-${id}`, loopIds: [`loop-${id}`], direction: 'climb', tolerance: 0.01 }
  return {
    id, name, type, enabled: true, status: 'ready', toolId, geometrySelections: [`geo-${id}`],
    heights, params,
    smartHeight: smartHeightAuthorityFixture(type, { setupId: 'src', heights, params, geometryIds: [`geo-${id}`] }),
    passes: { stepdown, stepover: 1.5, stockToLeave: 0.2, finishPasses: 1, springPasses: 0 },
    linking: { entryType: 'ramp_helical', rampAngle: 2, rampLength: 8, leadInRadius: 1, leadOutRadius: 1 },
  }
}

const ROUGH = tool('t-rough', '6 mm flat', 'flat_end_mill', 6)
const FINISH = tool('t-finish', '3 mm flat', 'flat_end_mill', 3)
const DRILL = tool('t-drill', '5 mm drill', 'drill', 5)

function setActiveSetupOps(operations: Operation[]) {
  act(() => {
    useCamStore.setState(s => {
      const setup = s.project.setups.find(x => x.id === s.project.activeSetupId) ?? s.project.setups[0]
      return { project: { ...s.project, setups: s.project.setups.map(x => x === setup ? { ...x, operations } : x) } }
    })
  })
}
const activeSetup = () => state().project.setups.find(x => x.id === state().project.activeSetupId) ?? state().project.setups[0]

beforeEach(() => {
  localStorage.clear()
  machiningRecipes.resetForTest()
  resetJobLedgerForTest()
  act(() => { state().newProject() })
})
afterEach(() => {
  cleanup()
  act(() => { useProjectPicker.getState().close(); useLibraryWindow.getState().hide() })
})

describe('P7-9 machining recipes', () => {
  it('saves a setup as a recipe and applies it to another part with its settings and tools', () => {
    act(() => { newSetupWithStock('fixed', { name: 'Bracket top' }) })
    expect(activeSetup(), 'the job has a setup').toBeDefined()
    act(() => { useCamStore.setState({ toolLibrary: [ROUGH, FINISH, DRILL] }) })
    setActiveSetupOps([
      op('o1', 'Face top', 'face', ROUGH.id, 1.25),
      op('o2', 'Finish contour', 'contour_2d', FINISH.id, 4),
      op('o3', 'Drill holes', 'drill', DRILL.id, 0.5),
    ])
    render(h('div', null, h(StartWindow), h(LibraryWindows)))
    act(() => useProjectPicker.getState().show('recent'))
    fireEvent.click(screen.getByTestId('ui2-main-rail-recipes'))
    const win = screen.getByTestId('ui2-lib-window')
    expect(within(win).getByTestId('ui2-lib-body').getAttribute('data-lib')).toBe('recipes')
    const nameField = within(win).getByTestId('ui2-lib-recipe-name')
    fireEvent.change(nameField.querySelector('input') ?? nameField, { target: { value: 'Bracket, 6061' } })
    fireEvent.click(within(win).getByTestId('ui2-lib-save-recipe'))
    const [kept] = machiningRecipes.read()
    expect(kept.name).toBe('Bracket, 6061')
    expect(kept.recipe.operations.map(o => o.name)).toEqual(['Face top', 'Finish contour', 'Drill holes'])
    expect(JSON.stringify(kept), 'the old part\'s picks never travel').not.toMatch(/geo-o|loop-o/)
    expect(JSON.parse(localStorage.getItem('liencam.ui2.machiningRecipes') ?? '[]')).toHaveLength(1)

    // Another part on a computer whose library has the finish cutter under another id and no drill.
    act(() => { state().newProject() })
    act(() => { newSetupWithStock('fixed', { name: 'Cover top' }) })
    const finishHere = { ...FINISH, id: 't-finish-here', name: 'Shop 3 mm' }
    act(() => { useCamStore.setState({ toolLibrary: [ROUGH, finishHere] }) })
    const before = activeSetup().operations.length
    fireEvent.click(within(screen.getByTestId('ui2-lib-window')).getByTestId(`ui2-lib-apply-${kept.id}`))

    const added = activeSetup().operations.slice(before)
    expect(added.map(o => [o.name, o.type, o.toolId])).toEqual([
      ['Face top', 'face', ROUGH.id],
      ['Finish contour', 'contour_2d', finishHere.id],
      ['Drill holes', 'drill', DRILL.id],
    ])
    expect(added.map(o => o.passes.stepdown), 'saved settings come back').toEqual([1.25, 4, 0.5])
    expect(added.every(o => o.geometrySelections.length === 0 && o.smartHeight?.kind === 'smart_v2')).toBe(true)
    expect(JSON.stringify(added.map(o => o.smartHeight)), 'heights belong to the new setup').not.toContain('"setupId":"src"')
    expect(state().toolLibrary.map(t => t.id), 'the missing drill is added, nothing duplicated').toEqual([ROUGH.id, finishHere.id, DRILL.id])
    expect(within(screen.getByTestId('ui2-lib-window')).getByRole('status').textContent).toContain('5 mm drill')
  })

  it('says what Save and Apply need while they cannot run', () => {
    act(() => { useCamStore.setState(s => ({ project: { ...s.project, setups: [], activeSetupId: null } })) })
    act(() => {
      machiningRecipes.add({ id: 'r1', name: 'Plate', savedAt: new Date().toISOString(), recipe: { schema: 'liencam-machining-recipe', version: 2, name: 'Plate', operations: [] } })
      useLibraryWindow.getState().show('recipes')
    })
    render(h(LibraryWindows))
    expect(screen.getByTestId('ui2-lib-save-recipe').getAttribute('data-unavailable')).toBe('true')
    expect(screen.getByTestId('ui2-lib-apply-r1').getAttribute('data-unavailable')).toBe('true')
  })

  it('never takes a different thread or cut hand for the same cutter, and adds a tool into this library', () => {
    const tm = (id: string, tpi: number, extra: Partial<Tool> = {}): Tool => ({ ...tool(id, `TM ${tpi} TPI`, 'thread_mill', 6), threadTpi: tpi, ...extra })
    const recipe = { schema: 'liencam-machining-recipe' as const, version: 2 as const, name: 'Threads', operations: [
      { tool: tm('src-20', 20, { libraryId: 'their-lib', holderId: 'their-holder' }) },
      { tool: { ...FINISH, id: 'src-left', cutHand: 'left' as const } },
    ] } as unknown as Parameters<typeof planRecipeTools>[0]
    const plan = planRecipeTools(recipe, [tm('here-13', 13), FINISH], { libraryIds: ['mine'], holderIds: [] })
    expect(plan.found, '13 TPI and a right-hand cutter are not these tools').toEqual([])
    expect(plan.toAdd.map(t => [t.id, t.libraryId, t.holderId])).toEqual([['src-20', undefined, undefined], ['src-left', undefined, undefined]])
  })
})
