// @vitest-environment jsdom
// Feature tree rename (the owner 11-04, 5:24 PM CT: "Yes, add rename, low priority"). A step's name is
// edited in its Steps row: F2 on the row or Rename in its menu (the row's and the chip's) opens the
// field; Enter keeps an allowed name; an empty or duplicate name keeps the field open and says why
// under it, and the step keeps its old name (rule 11); Escape keeps the old name.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { EMPTY_SNAPSHOT, setModelPort, type FeatureRow, type ModelActions, type ModelPort, type ModelSnapshot } from '../../ui2/model/modelPort'
import { StepsSection } from '../../ui2/model/stepsTree'
import { HistoryStrip } from '../../ui2/model/HistoryStrip'
import { stepNameRefusal, stepRename } from '../../ui2/model/stepRename'

afterEach(() => { cleanup(); act(() => stepRename.stop()); setModelPort(undefined) })

const step = (id: string, name: string, over: Partial<FeatureRow> = {}): FeatureRow =>
  ({ id, kind: 'feature', name, suppressed: false, inheritedSuppressed: false, rolledBack: false, hidden: false, degraded: false, genesis: false, ...over })
const ROWS: FeatureRow[] = [step('origin', 'Origin', { kind: 'datum', genesis: true }), step('s1', 'Sketch on XY', { kind: 'sketch' }), step('e1', 'Extrude F1'), step('c2', 'Chamfer F2')]

function mount(actions: ModelActions) {
  const snap: ModelSnapshot = { ...EMPTY_SNAPSHOT, features: ROWS, folders: [] }
  const port: ModelPort = { snapshot: () => snap, subscribe: () => () => {}, actions }
  setModelPort(port)
  render(<><StepsSection /><HistoryStrip /></>)
}
const field = (id: string) => within(screen.getByTestId(`model-step-rename-${id}`)).getByRole('textbox')
const type = (id: string, value: string) => { fireEvent.change(field(id), { target: { value } }); fireEvent.submit(field(id).closest('form') as HTMLFormElement) }

describe('stepNameRefusal', () => {
  it('refuses an empty name and one another step shows (case and outer spaces ignored)', () => {
    expect(stepNameRefusal(ROWS, 'e1', '   ')).toBe('empty')
    expect(stepNameRefusal(ROWS, 'e1', ' chamfer f2 ')).toBe('taken')
    expect(stepNameRefusal(ROWS, 'e1', 'Extrude F1')).toBeNull()
    expect(stepNameRefusal(ROWS, 'e1', 'Base plate')).toBeNull()
  })
})

describe('renaming a step in the tree', () => {
  it('Rename on the row\'s menu opens the field; Enter keeps the new name', () => {
    const renameStep = vi.fn()
    mount({ select: vi.fn(), editFeature: vi.fn(), renameStep })
    fireEvent.contextMenu(screen.getByTestId('model-step-e1'), { clientX: 40, clientY: 200 })
    const items = within(screen.getByTestId('model-steps-menu')).getAllByRole('menuitem').map(i => i.textContent)
    expect(items).toContain('Rename')
    fireEvent.click(within(screen.getByTestId('model-steps-menu')).getByText('Rename'))
    expect(field('e1').getAttribute('value') ?? (field('e1') as HTMLInputElement).value).toBe('Extrude F1')
    type('e1', '  Base plate ')
    expect(renameStep).toHaveBeenCalledWith('e1', 'Base plate')
    expect(screen.queryByTestId('model-step-rename-e1')).toBeNull()
  })

  it('F2 on a step row opens its name', () => {
    mount({ select: vi.fn(), renameStep: vi.fn() })
    fireEvent.keyDown(screen.getByTestId('model-step-c2'), { key: 'F2' })
    expect(screen.getByTestId('model-step-rename-c2')).toBeTruthy()
    // the field takes the keys at once, so Escape closes it
    expect(document.activeElement).toBe(field('c2'))
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })
    expect(screen.queryByTestId('model-step-rename-c2')).toBeNull()
  })

  it('an empty or duplicate name keeps the field open and says why; the step keeps its name', () => {
    const renameStep = vi.fn()
    mount({ select: vi.fn(), renameStep })
    act(() => stepRename.start('e1'))
    type('e1', '')
    expect(screen.getByTestId('model-step-rename-why-e1').textContent).toBe('A step needs a name.')
    type('e1', 'chamfer f2')
    expect(screen.getByTestId('model-step-rename-why-e1').textContent).toBe("chamfer f2 is already a step's name.")
    expect(renameStep).not.toHaveBeenCalled()
    // typing again clears the reason
    fireEvent.change(field('e1'), { target: { value: 'Base' } })
    expect(screen.queryByTestId('model-step-rename-why-e1')).toBeNull()
  })

  it('Escape keeps the old name', () => {
    const renameStep = vi.fn()
    mount({ select: vi.fn(), renameStep })
    act(() => stepRename.start('e1'))
    fireEvent.change(field('e1'), { target: { value: 'Base plate' } })
    fireEvent.keyDown(field('e1'), { key: 'Escape' })
    expect(screen.queryByTestId('model-step-rename-e1')).toBeNull()
    expect(renameStep).not.toHaveBeenCalled()
  })

  it('a runtime without rename draws no Rename entry and F2 does nothing', () => {
    mount({ select: vi.fn(), editFeature: vi.fn() })
    fireEvent.keyDown(screen.getByTestId('model-step-e1'), { key: 'F2' })
    expect(screen.queryByTestId('model-step-rename-e1')).toBeNull()
    fireEvent.contextMenu(screen.getByTestId('model-step-e1'), { clientX: 40, clientY: 200 })
    expect(within(screen.getByTestId('model-steps-menu')).getAllByRole('menuitem').map(i => i.textContent)).not.toContain('Rename')
  })
})
