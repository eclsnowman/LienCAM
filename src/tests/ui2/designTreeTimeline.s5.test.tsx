// @vitest-environment jsdom
//
// Design redo step 5: the 3D tree and the bottom timeline together (plan picture 5).
// (a) The tree's Steps group is the timeline as rows: the same steps in the same order, with the
//     tree's folders, the amber "Rolled back here" bar where the marker sits and later steps dimmed.
// (b) One selection: a press in either place selects the step, and it lights in both.
// (c) One menu: a row's and a chip's right-click list the same entries (Edit, Roll to here,
//     Switch off, Move to folder, Delete); a folder's row and bracket open the same folder menu.
// (d) Shared folders: a folder shows as a bracket in the timeline; fold it in either place and it
//     folds in both. A new folder opens straight into its name.
// (e) Roll back in both: drag the amber marker, the arrow keys on it, the four step buttons, or
//     Roll to here. A chip press no longer moves the marker.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { EMPTY_SNAPSHOT, setModelPort, type FeatureRow, type ModelActions, type ModelPort, type ModelSnapshot } from '../../ui2/model/modelPort'
import { HistoryStrip } from '../../ui2/model/HistoryStrip'
import { registration } from '../../ui2/model/registration'

// the new modules load guarded, so a build without them fails its case at an assertion
const treeMod = import.meta.glob('../../ui2/model/stepsTree.tsx', { eager: true })['../../ui2/model/stepsTree.tsx'] as typeof import('../../ui2/model/stepsTree') | undefined
const foldMod = import.meta.glob('../../ui2/model/historyFolds.ts', { eager: true })['../../ui2/model/historyFolds.ts'] as typeof import('../../ui2/model/historyFolds') | undefined

afterEach(() => { cleanup(); foldMod?.markerDrag?.set(null); foldMod?.historyFolds.reset(); foldMod?.folderRename.stop(); setModelPort(undefined); vi.restoreAllMocks() })

const step = (id: string, name: string, over: Partial<FeatureRow> = {}): FeatureRow =>
  ({ id, kind: 'feature', name, suppressed: false, inheritedSuppressed: false, rolledBack: false, hidden: false, degraded: false, genesis: false, ...over })

// picture 5: Base block (Sketch 1, Extrude 1), Mounting holes (Hole 1), Edge finish (Fillet 1), Cut 1
const ROWS: FeatureRow[] = [
  step('origin', 'Origin', { kind: 'datum', genesis: true }),
  step('s1', 'Sketch 1', { kind: 'sketch', folderId: 'base' }),
  step('e1', 'Extrude 1', { folderId: 'base' }),
  step('h1', 'Hole 1', { folderId: 'holes' }),
  step('f1', 'Fillet 1', { folderId: 'edge' }),
  step('c1', 'Cut 1'),
]
const FOLDERS = [{ id: 'base', name: 'Base block' }, { id: 'holes', name: 'Mounting holes' }, { id: 'edge', name: 'Edge finish' }]

function fakePort(over: Partial<ModelSnapshot>, actions: ModelActions) {
  let current: ModelSnapshot = { ...EMPTY_SNAPSHOT, features: ROWS, folders: FOLDERS, ...over }
  const listeners = new Set<() => void>()
  const port: ModelPort = { snapshot: () => current, subscribe: l => { listeners.add(l); return () => { listeners.delete(l) } }, actions }
  setModelPort(port)
  return { set(next: Partial<ModelSnapshot>) { current = { ...current, ...next }; act(() => { for (const l of [...listeners]) l() }) } }
}

function Both() {
  const Steps = treeMod?.StepsSection
  return <>{Steps && <Steps />}<HistoryStrip /></>
}

const allActions = (): Required<Pick<ModelActions, 'select' | 'editFeature' | 'moveMarker' | 'toggleSuppress' | 'deleteFeature' | 'moveToFolder' | 'createFolder' | 'renameFolder' | 'deleteFolder' | 'toggleFolderSuppress'>> => ({
  select: vi.fn(), editFeature: vi.fn(), moveMarker: vi.fn(), toggleSuppress: vi.fn(), deleteFeature: vi.fn(), moveToFolder: vi.fn(),
  createFolder: vi.fn(() => 'new1'), renameFolder: vi.fn(), deleteFolder: vi.fn(), toggleFolderSuppress: vi.fn(),
})

const menuWords = (testId: string) => within(screen.getByTestId(testId)).getAllByRole('menuitem').map(i => i.textContent)

describe('step 5 (a): the tree\'s Steps group is the timeline as rows', () => {
  // option C (the owner 11-05, rule 7 repin): one list, Origin, Steps, Bodies (no Sketches or
  // Construction group; Document and Named views are on the part's card)
  it('heads Design\'s tree under the Origin folder, before Bodies', () => {
    const ids = (registration.browserSections ?? []).map(s => s.id)
    expect(ids).toEqual(['model-origin', 'model-steps', 'model-bodies'])
  })

  it('lists every step in history order with the folders as rows, and the same order as the chips', () => {
    expect(treeMod, 'stepsTree.tsx exists').toBeDefined()
    fakePort({}, allActions())
    render(<Both />)
    const tree = screen.getByTestId('model-steps')
    const rowOrder = [...tree.querySelectorAll('[data-testid^="model-step-"]')].map(e => e.getAttribute('data-testid'))
      .filter(id => id !== null && !id.includes('-more-') && !id.startsWith('model-step-folder-'))
    expect(rowOrder).toEqual(['model-step-s1', 'model-step-e1', 'model-step-h1', 'model-step-f1', 'model-step-c1'])
    const chips = screen.getAllByTestId(/^model-history-chip-/).map(c => c.getAttribute('data-testid')?.slice('model-history-chip-'.length))
    expect(chips).toEqual(['s1', 'e1', 'h1', 'f1', 'c1'])
    expect(screen.getByTestId('model-step-folder-row-base').textContent).toContain('Base block')
    expect(within(screen.getByTestId('model-step-folder-base')).getByTestId('model-step-e1')).toBeTruthy()
  })

  it('draws the amber "Rolled back here" bar where the marker sits, and dims the steps below it', () => {
    fakePort({ marker: { kind: 'after', nodeId: 'h1' } }, allActions())
    render(<Both />)
    const bar = screen.getByTestId('model-steps-rollback')
    expect(bar.textContent).toBe('Rolled back here')
    const order = [...screen.getByTestId('model-steps').querySelectorAll('[data-testid]')].map(e => e.getAttribute('data-testid'))
    expect(order.indexOf('model-steps-rollback')).toBeGreaterThan(order.indexOf('model-step-h1'))
    expect(order.indexOf('model-steps-rollback')).toBeLessThan(order.indexOf('model-step-f1'))
    const dim = (id: string) => screen.getByTestId(`model-step-${id}`).closest('.ui2-model-step')?.getAttribute('data-after-marker')
    expect(dim('h1')).toBe('false')
    expect(dim('c1')).toBe('true')
  })

  it('keeps the bar after the last step while every step is used, saying it can be dragged (the owner 11-01)', () => {
    fakePort({ marker: { kind: 'end' } }, allActions())
    render(<Both />)
    const bar = screen.getByTestId('model-steps-rollback')
    expect(bar.getAttribute('data-rolled')).toBe('false')
    expect(bar.textContent).toBe('Drag to roll back')
    expect(bar.getAttribute('role')).toBe('slider')
    expect(bar.getAttribute('data-tooltip')).toBeTruthy()
    const order = [...screen.getByTestId('model-steps').querySelectorAll('[data-testid]')].map(e => e.getAttribute('data-testid'))
    expect(order.indexOf('model-steps-rollback')).toBeGreaterThan(order.indexOf('model-step-c1'))
    expect(bar.querySelector('.ui2-model-steps-rollback-grip'), 'a grip to take hold of').not.toBeNull()
  })
})

describe('step 5 (b): one selection in both places', () => {
  it('a press in the tree or on a chip selects the step, and the selected step lights in both', () => {
    const a = allActions()
    const fake = fakePort({}, a)
    render(<Both />)
    fireEvent.click(screen.getByTestId('model-step-h1'))
    expect(a.select).toHaveBeenLastCalledWith('h1')
    fireEvent.click(screen.getByTestId('model-history-chip-e1'))
    expect(a.select).toHaveBeenLastCalledWith('e1')
    expect(a.moveMarker, 'a chip press no longer rolls back').not.toHaveBeenCalled()
    fake.set({ selectedId: 'h1' })
    expect(screen.getByTestId('model-step-h1').getAttribute('aria-selected')).toBe('true')
    expect(screen.getByTestId('model-history-chip-h1').getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTestId('model-history-chip-e1').getAttribute('aria-pressed')).toBe('false')
  })

  it('a double-click in either place edits the step', () => {
    const a = allActions()
    fakePort({}, a)
    render(<Both />)
    fireEvent.doubleClick(screen.getByTestId('model-step-e1'))
    expect(a.editFeature).toHaveBeenLastCalledWith('e1')
    fireEvent.doubleClick(screen.getByTestId('model-history-chip-h1'))
    expect(a.editFeature).toHaveBeenLastCalledWith('h1')
  })
})

describe('step 5 (c): one right-click menu', () => {
  it('a tree row and its chip list the same entries, Move to folder before Delete', () => {
    fakePort({}, allActions())
    render(<Both />)
    fireEvent.contextMenu(screen.getByTestId('model-step-h1'), { clientX: 40, clientY: 300 })
    const fromTree = menuWords('model-steps-menu')
    expect(fromTree).toEqual(['Edit', 'Roll to here', 'Switch off', 'Move to folder', 'Delete'])
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    cleanup()
    fakePort({}, allActions())
    render(<Both />)
    fireEvent.contextMenu(screen.getByTestId('model-history-chip-h1'), { clientX: 300, clientY: 800 })
    expect(menuWords('model-history-menu')).toEqual(fromTree)
  })

  it('Roll to here and Move to folder run on that step; a new folder opens into its name', () => {
    const a = allActions()
    const fake = fakePort({}, a)
    render(<Both />)
    fireEvent.contextMenu(screen.getByTestId('model-step-e1'), { clientX: 40, clientY: 300 })
    fireEvent.click(screen.getByTestId('model-history-menu-roll'))
    expect(a.moveMarker).toHaveBeenLastCalledWith({ kind: 'after', nodeId: 'e1' })
    fireEvent.contextMenu(screen.getByTestId('model-step-c1'), { clientX: 40, clientY: 300 })
    fireEvent.click(screen.getByTestId('model-history-menu-folder'))
    expect(screen.getByTestId('model-history-menu-folder-holes')).toBeTruthy()
    fireEvent.click(screen.getByTestId('model-history-menu-folder-new'))
    expect(a.createFolder).toHaveBeenCalledWith('Folder 4')
    expect(a.moveToFolder).toHaveBeenLastCalledWith('c1', 'new1')
    fake.set({ folders: [...FOLDERS, { id: 'new1', name: 'Folder 4' }], features: ROWS.map(r => r.id === 'c1' ? { ...r, folderId: 'new1' } : r) })
    expect(screen.getByTestId('model-step-folder-rename-new1')).toBeTruthy()
  })

  it('a folder\'s row and its bracket open the same folder menu: fold, Rename, Switch all off, Remove folder', () => {
    const a = allActions()
    fakePort({}, a)
    render(<Both />)
    fireEvent.contextMenu(screen.getByTestId('model-step-folder-row-holes'), { clientX: 40, clientY: 300 })
    const fromTree = menuWords('model-steps-menu')
    expect(fromTree).toEqual(['Fold Mounting holes', 'Rename', 'Switch all off', 'Remove folder'])
    fireEvent.click(screen.getByTestId('model-folder-menu-switch'))
    expect(a.toggleFolderSuppress).toHaveBeenCalledWith('holes')
    fireEvent.contextMenu(screen.getByTestId('model-history-folder-toggle-holes'), { clientX: 300, clientY: 800 })
    expect(menuWords('model-history-menu')).toEqual(fromTree)
    fireEvent.click(screen.getByTestId('model-folder-menu-remove'))
    expect(a.deleteFolder).toHaveBeenCalledWith('holes')
  })

  it('Rename types the folder\'s new name in place in the tree', () => {
    const a = allActions()
    fakePort({}, a)
    render(<Both />)
    fireEvent.contextMenu(screen.getByTestId('model-history-folder-toggle-base'), { clientX: 300, clientY: 800 })
    fireEvent.click(screen.getByTestId('model-folder-menu-rename'))
    const input = within(screen.getByTestId('model-step-folder-rename-base')).getByRole('textbox')
    fireEvent.change(input, { target: { value: 'Plate' } })
    fireEvent.submit(input.closest('form') as HTMLFormElement)
    expect(a.renameFolder).toHaveBeenCalledWith('base', 'Plate')
    expect(screen.queryByTestId('model-step-folder-rename-base')).toBeNull()
  })
})

describe('step 5 (d): the tree\'s folders are the timeline\'s brackets', () => {
  it('draws each folder as a bracket round its chips', () => {
    fakePort({}, allActions())
    render(<Both />)
    const base = screen.getByTestId('model-history-folder-base')
    expect(base.textContent).toContain('Base block')
    expect(within(base).getAllByTestId(/^model-history-chip-/).map(c => c.getAttribute('data-testid'))).toEqual(['model-history-chip-s1', 'model-history-chip-e1'])
    expect(screen.getByTestId('model-history-chip-c1').closest('.ui2-model-history-bracket')).toBeNull()
  })

  it('folding in the tree folds the bracket, and opening the bracket opens the tree folder', () => {
    fakePort({}, allActions())
    render(<Both />)
    fireEvent.click(within(screen.getByTestId('model-step-folder-row-base')).getByRole('button', { name: 'Fold Base block' }))
    expect(screen.queryByTestId('model-step-s1')).toBeNull()
    expect(screen.queryByTestId('model-history-chip-s1')).toBeNull()
    expect(screen.getByTestId('model-history-folder-base').getAttribute('data-folded')).toBe('true')
    expect(screen.getByTestId('model-history-folder-base').textContent).toContain('2')
    fireEvent.click(screen.getByTestId('model-history-folder-toggle-base'))
    expect(screen.getByTestId('model-step-s1')).toBeTruthy()
    expect(screen.getByTestId('model-history-chip-s1')).toBeTruthy()
  })

  it('a folder whose steps are apart shows once per run, so the order stays true', () => {
    expect(foldMod).toBeDefined()
    const runs = foldMod?.historyRuns([step('a', 'A', { folderId: 'x' }), step('b', 'B'), step('c', 'C', { folderId: 'x' })], [{ id: 'x', name: 'X' }]) ?? []
    expect(runs.map(r => [r.folder?.id ?? null, r.start, r.rows.map(x => x.id)])).toEqual([['x', 0, ['a']], [null, 1, ['b']], ['x', 2, ['c']]])
  })
})

describe('step 5 (e): roll back from the timeline', () => {
  it('the four step buttons move the marker to the start, back one, forward one and the end', () => {
    const a = allActions()
    fakePort({ marker: { kind: 'after', nodeId: 'e1' } }, a)
    render(<Both />)
    fireEvent.click(screen.getByTestId('model-history-step-first'))
    expect(a.moveMarker).toHaveBeenLastCalledWith({ kind: 'start' })
    fireEvent.click(screen.getByTestId('model-history-step-prev'))
    expect(a.moveMarker).toHaveBeenLastCalledWith({ kind: 'after', nodeId: 's1' })
    fireEvent.click(screen.getByTestId('model-history-step-next'))
    expect(a.moveMarker).toHaveBeenLastCalledWith({ kind: 'after', nodeId: 'h1' })
    fireEvent.click(screen.getByTestId('model-history-step-last'))
    expect(a.moveMarker).toHaveBeenLastCalledWith({ kind: 'end' })
    for (const id of ['first', 'prev', 'next', 'last']) expect(screen.getByTestId(`model-history-step-${id}`).getAttribute('aria-label')).toBeTruthy()
  })

  it('the buttons at an end are off, say why, and do nothing (kit Buttons, rule 11)', () => {
    const a = allActions()
    const fake = fakePort({ marker: { kind: 'end' } }, a)
    render(<Both />)
    for (const id of ['first', 'prev', 'next', 'last']) expect(screen.getByTestId(`model-history-step-${id}`).getAttribute('data-kit')).toBe('Button')
    fireEvent.click(screen.getByTestId('model-history-step-next'))
    expect(a.moveMarker, 'an unavailable step button does nothing').not.toHaveBeenCalled()
    expect(screen.getAllByText('Already at the last step').length).toBeGreaterThan(0)
    expect(screen.getByTestId('model-history-step-next').getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByTestId('model-history-step-last').getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByTestId('model-history-step-prev').getAttribute('aria-disabled')).toBe('false')
    fake.set({ marker: { kind: 'start' } })
    expect(screen.getByTestId('model-history-step-first').getAttribute('aria-disabled')).toBe('true')
    expect(screen.getAllByText('Already at the start').length).toBeGreaterThan(0)
    expect(screen.getByTestId('model-history-folder-toggle-base').getAttribute('data-kit'), 'the folder caption is a kit Button too').toBe('Button')
  })

  it('the marker is a slider: the arrow keys step it, Home and End go to the ends', () => {
    const a = allActions()
    fakePort({ marker: { kind: 'after', nodeId: 'h1' } }, a)
    render(<Both />)
    const marker = screen.getByTestId('model-history-marker')
    expect(marker.getAttribute('role')).toBe('slider')
    expect(marker.getAttribute('aria-valuenow')).toBe('3')
    fireEvent.keyDown(marker, { key: 'ArrowLeft' })
    expect(a.moveMarker).toHaveBeenLastCalledWith({ kind: 'after', nodeId: 'e1' })
    fireEvent.keyDown(marker, { key: 'End' })
    expect(a.moveMarker).toHaveBeenLastCalledWith({ kind: 'end' })
  })

  it('dragging the amber marker rolls back to where it is let go', () => {
    const a = allActions()
    fakePort({ marker: { kind: 'end' } }, a)
    render(<Both />)
    // lay the chips out 40 px apart: chip k spans [40k, 40k+32]
    const ids = ['s1', 'e1', 'h1', 'f1', 'c1']
    ids.forEach((id, k) => {
      const holder = screen.getByTestId(`model-history-chip-${id}`).closest('.ui2-model-history-chip') as HTMLElement
      holder.getBoundingClientRect = () => ({ left: 40 * k, width: 32, right: 40 * k + 32, top: 0, bottom: 32, height: 32, x: 40 * k, y: 0, toJSON: () => ({}) })
    })
    const marker = screen.getByTestId('model-history-marker')
    fireEvent.pointerDown(marker, { clientX: 210, pointerId: 1 })
    fireEvent.pointerMove(window, { clientX: 70, pointerId: 1 })
    expect(screen.getByTestId('model-history-marker').getAttribute('aria-valuenow'), 'the marker follows the drag').toBe('2')
    expect(a.moveMarker, 'nothing rebuilds until the drop').not.toHaveBeenCalled()
    expect(screen.getByTestId('model-steps-rollback').getAttribute('aria-valuenow'), 'the tree\'s bar follows live').toBe('2')
    fireEvent.pointerUp(window, { clientX: 70, pointerId: 1 })
    expect(a.moveMarker).toHaveBeenLastCalledWith({ kind: 'after', nodeId: 'e1' })
    expect(a.moveMarker).toHaveBeenCalledTimes(1)
  })

  it('Escape cancels a timeline drag: the marker and the tree\'s bar go back, and nothing rolls back', () => {
    const a = allActions()
    fakePort({ marker: { kind: 'after', nodeId: 'h1' } }, a)
    render(<Both />)
    ;['s1', 'e1', 'h1', 'f1', 'c1'].forEach((id, k) => {
      const holder = screen.getByTestId(`model-history-chip-${id}`).closest('.ui2-model-history-chip') as HTMLElement
      holder.getBoundingClientRect = () => ({ left: 40 * k, width: 32, right: 40 * k + 32, top: 0, bottom: 32, height: 32, x: 40 * k, y: 0, toJSON: () => ({}) })
    })
    fireEvent.pointerDown(screen.getByTestId('model-history-marker'), { clientX: 118, button: 0, pointerId: 1 })
    // past Fillet 1 (mid 136): one step later
    fireEvent.pointerMove(window, { clientX: 150, pointerId: 1 })
    expect(screen.getByTestId('model-history-marker').getAttribute('aria-valuenow')).toBe('4')
    expect(screen.getByTestId('model-steps-rollback').getAttribute('aria-valuenow')).toBe('4')
    const chips = screen.getByTestId('model-history-chip-s1').closest('.ui2-model-history-chips')
    expect(document.activeElement, 'the timeline takes the focus for the drag').toBe(chips)
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })
    expect(screen.getByTestId('model-history-marker').getAttribute('aria-valuenow'), 'back where it was').toBe('3')
    expect(screen.getByTestId('model-steps-rollback').getAttribute('aria-valuenow'), 'the tree\'s bar goes back too').toBe('3')
    fireEvent.pointerUp(window, { clientX: 150, pointerId: 1 })
    expect(a.moveMarker, 'a cancelled drag moves nothing').not.toHaveBeenCalled()
  })

  // lay the tree's step rows out 24 px apart: row k spans [24k, 24k+20]
  const layOutRows = () => {
    ['s1', 'e1', 'h1', 'f1', 'c1'].forEach((id, k) => {
      const holder = screen.getByTestId(`model-step-${id}`).closest('.ui2-model-step') as HTMLElement
      holder.getBoundingClientRect = () => ({ left: 0, width: 200, right: 200, top: 24 * k, bottom: 24 * k + 20, height: 20, x: 0, y: 24 * k, toJSON: () => ({}) })
    })
  }

  it('dragging the tree\'s amber bar rolls back to where it is let go, and the timeline marker follows live', () => {
    const a = allActions()
    fakePort({ marker: { kind: 'end' } }, a)
    render(<Both />)
    layOutRows()
    const bar = screen.getByTestId('model-steps-rollback')
    expect(bar.getAttribute('aria-valuenow')).toBe('5')
    fireEvent.pointerDown(bar, { clientY: 130, button: 0, pointerId: 1 })
    expect(bar.getAttribute('data-dragging')).toBe('true')
    // between Extrude 1 (mid 34) and Hole 1 (mid 58)
    fireEvent.pointerMove(window, { clientY: 40, pointerId: 1 })
    expect(screen.getByTestId('model-steps-rollback').getAttribute('aria-valuenow'), 'the bar follows the drag').toBe('2')
    expect(screen.getByTestId('model-history-marker').getAttribute('aria-valuenow'), 'the timeline marker follows live').toBe('2')
    const order = [...screen.getByTestId('model-steps').querySelectorAll('[data-testid]')].map(e => e.getAttribute('data-testid'))
    expect(order.indexOf('model-steps-rollback')).toBeGreaterThan(order.indexOf('model-step-e1'))
    expect(order.indexOf('model-steps-rollback')).toBeLessThan(order.indexOf('model-step-h1'))
    expect(a.moveMarker, 'nothing rebuilds until the drop').not.toHaveBeenCalled()
    fireEvent.pointerUp(window, { clientY: 40, pointerId: 1 })
    expect(a.moveMarker).toHaveBeenLastCalledWith({ kind: 'after', nodeId: 'e1' })
    expect(screen.getByTestId('model-steps-rollback').getAttribute('data-dragging')).toBeNull()
  })

  it('dragging the tree\'s bar to the top rolls back to the start; Escape cancels a drag', () => {
    const a = allActions()
    fakePort({ marker: { kind: 'after', nodeId: 'h1' } }, a)
    render(<Both />)
    layOutRows()
    fireEvent.pointerDown(screen.getByTestId('model-steps-rollback'), { clientY: 70, button: 0, pointerId: 1 })
    fireEvent.pointerMove(window, { clientY: 100, pointerId: 1 })
    expect(screen.getByTestId('model-history-marker').getAttribute('aria-valuenow')).toBe('4')
    expect(document.activeElement, 'the tree takes the focus for the drag').toBe(screen.getByTestId('model-steps'))
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })
    expect(screen.getByTestId('model-steps-rollback').getAttribute('aria-valuenow'), 'back where it was').toBe('3')
    expect(screen.getByTestId('model-history-marker').getAttribute('aria-valuenow')).toBe('3')
    fireEvent.pointerUp(window, { clientY: 100, pointerId: 1 })
    expect(a.moveMarker, 'a cancelled drag moves nothing').not.toHaveBeenCalled()
    fireEvent.pointerDown(screen.getByTestId('model-steps-rollback'), { clientY: 70, button: 0, pointerId: 2 })
    fireEvent.pointerUp(window, { clientY: -5, pointerId: 2 })
    expect(a.moveMarker).toHaveBeenLastCalledWith({ kind: 'start' })
  })

  it('the tree\'s bar is a slider too: the arrow keys step it, Home and End go to the ends', () => {
    const a = allActions()
    fakePort({ marker: { kind: 'after', nodeId: 'h1' } }, a)
    render(<Both />)
    const bar = screen.getByTestId('model-steps-rollback')
    expect(bar.getAttribute('aria-orientation')).toBe('vertical')
    fireEvent.keyDown(bar, { key: 'ArrowUp' })
    expect(a.moveMarker).toHaveBeenLastCalledWith({ kind: 'after', nodeId: 'e1' })
    fireEvent.keyDown(bar, { key: 'ArrowDown' })
    expect(a.moveMarker).toHaveBeenLastCalledWith({ kind: 'after', nodeId: 'f1' })
    fireEvent.keyDown(bar, { key: 'Home' })
    expect(a.moveMarker).toHaveBeenLastCalledWith({ kind: 'start' })
  })

  it('without a way to move the marker there are no step buttons and the marker is a plain line', () => {
    fakePort({}, { select: vi.fn() })
    render(<Both />)
    expect(screen.queryByTestId('model-history-step-first')).toBeNull()
    expect(screen.getByTestId('model-history-marker').getAttribute('role')).toBe('separator')
    expect(screen.getByTestId('model-steps-rollback').getAttribute('role'), 'nor a draggable bar in the tree').toBe('separator')
  })
})
