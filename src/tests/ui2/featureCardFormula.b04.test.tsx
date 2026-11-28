// @vitest-environment jsdom
//
// B-04 (the owner 11-04: "All three now: B-04, then B-05, then B-06"): any size on a feature card takes
// a number, a parameter name or a formula. A formula shows with an fx mark and the value it works
// out to right after it; a name the part does not have is refused in one sentence and the field
// keeps what was typed (LIENCAM.md rule 11), never quietly going back to the old number.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { CommandHistory, FeatureDag } from '../../doc'
import { FeatureCard } from '../../ui2/model/FeatureCard'
import { EMPTY_SNAPSHOT, setModelPort, type ModelActions, type ModelPort, type RunningFeature } from '../../ui2/model/modelPort'
import { ShellDialog } from '../../components/model3d/dialogs/ShellDialog'
import { getRunningCard } from '../../components/model3d/runtime/runningCard'
import { resolveMessage } from '../../notices'
import type { MessageKey } from '../../notices/types'

const restores: (() => void)[] = []
afterEach(() => { cleanup(); while (restores.length > 0) restores.pop()!() })

function cardWith(distance: { value: number; expression?: string }, actions: ModelActions) {
  const running: RunningFeature = {
    kind: 'extrude', mode: 'create', titleKey: 'ui2-model.wo3310:toolExtrude' as MessageKey, icon: 'extrude',
    sections: [{ id: 'extent', caption: 'Extent', fields: [
      { kind: 'number', id: 'distance', label: 'Distance', value: distance.value, quantity: 'length', drivable: true, expression: distance.expression },
      { kind: 'number', id: 'offset', label: 'Offset', value: 0, quantity: 'length' },
    ] }],
  } as RunningFeature
  const snap = { ...EMPTY_SNAPSHOT, running }
  const port: ModelPort = { snapshot: () => snap, subscribe: () => () => {}, actions }
  restores.push(setModelPort(port))
  render(<FeatureCard />)
  return within(screen.getByTestId('model-field-distance')).getByRole('textbox') as HTMLInputElement
}

const type = (input: HTMLInputElement, text: string, key = 'Enter') => {
  fireEvent.change(input, { target: { value: text } })
  if (key === 'blur') fireEvent.blur(input)
  else fireEvent.keyDown(input, { key })
}

describe('B-04 the card number field takes a name or a formula', () => {
  it('a name goes to setFieldFormula, a number to setField', () => {
    const setField = vi.fn(), setFieldFormula = vi.fn(() => null)
    const input = cardWith({ value: 6 }, { setField, setFieldFormula })
    type(input, 'h2')
    expect(setFieldFormula).toHaveBeenLastCalledWith('distance', 'h2')
    expect(setField).not.toHaveBeenCalled()
    type(input, '8')
    expect(setField).toHaveBeenLastCalledWith('distance', 8)
    expect(screen.getByTestId('model-field-distance').getAttribute('data-tooltip')).toBe(resolveMessage('ui2-model.wo3310:formulaHint' as MessageKey))
  })

  it('a refused name stays on screen with its reason, even after the field loses focus', () => {
    const reason = resolveMessage('ui2-model.wo3310:formulaUnknownName' as MessageKey, { name: 'zz' })
    const input = cardWith({ value: 6 }, { setField: vi.fn(), setFieldFormula: vi.fn(() => reason) })
    type(input, 'zz', 'blur')
    expect(input.value).toBe('zz')
    expect(screen.getByTestId('model-field-distance-refusal').textContent).toBe(reason)
    expect(reason).toContain('"zz" is not a parameter of this part')
    expect(screen.getByTestId('model-field-distance').getAttribute('data-invalid')).toBe('true')
    // P11-14 (owner 11-25): the field carries the red outline and an error sign; the reason shows
    // on hover and while selected (CSS), so the row keeps its own height
    expect(screen.getByTestId('model-field-distance-error-mark')).toBeTruthy()
    const row = screen.getByTestId('model-field-distance').closest('.kit-proprow') as HTMLElement
    expect(row.hasAttribute('data-refusal')).toBe(false)
    type(input, '8')
    expect(screen.queryByTestId('model-field-distance-error-mark'), 'a taken value clears the sign').toBeNull()
  })

  it('a bound formula shows fx, the formula, then its value; a number or a blank clears it', () => {
    const setField = vi.fn(), setFieldFormula = vi.fn(() => null)
    const input = cardWith({ value: 20, expression: 'h2' }, { setField, setFieldFormula })
    expect(input.value).toBe('h2')
    expect(screen.getByTestId('model-field-distance-fx').className).toBe('kit-fx') // drawn by CSS (a symbol, not words)
    expect(screen.getByTestId('model-field-distance-value').textContent).toMatch(/^= 20(\.0+)?$/)
    // the value sits right after the formula (proximity rule): fx, formula, value, then the unit
    const parts = [...screen.getByTestId('model-field-distance').children].map(e => e.className || e.tagName)
    expect(parts.slice(0, 4)).toEqual(['kit-fx', 'INPUT', 'kit-formula-value', 'kit-unit'])
    type(input, '12')
    expect(setFieldFormula).toHaveBeenLastCalledWith('distance', null)
    expect(setField).toHaveBeenLastCalledWith('distance', 12)
    setFieldFormula.mockClear()
    type(input, '')
    expect(setFieldFormula).toHaveBeenLastCalledWith('distance', null)
  })

  it('a field the tool does not drive stays number-only', () => {
    cardWith({ value: 6 }, { setField: vi.fn(), setFieldFormula: vi.fn(() => null) })
    const offset = screen.getByTestId('model-field-offset')
    expect(offset.getAttribute('data-tooltip')).toBeNull()
    expect((within(offset).getByRole('textbox') as HTMLInputElement).inputMode).toBe('decimal')
  })
})

describe('B-04 a real tool: Shell thickness driven by a parameter', () => {
  function shellSetup() {
    const dag = new FeatureDag()
    dag.insertNode({ id: 'param:wall', kind: 'parameter', payload: { name: 'wall', expression: '1.5', value: 1.5 } })
    dag.insertNode({ id: 'B1', kind: 'feature', payload: { opType: 'extrude', distance: 10 } })
    const history = new CommandHistory(dag)
    const onApplied = vi.fn()
    render(<ShellDialog mode="create" dag={dag} history={history} ownerId="B1" faceIds={['face-1']} onApplied={onApplied} onClose={() => {}} />)
    return { dag, onApplied }
  }

  it('binding "wall" sets the thickness, and OK writes the one expressions map and consumes the parameter', () => {
    const { dag, onApplied } = shellSetup()
    let refusal: string | null = 'unset'
    act(() => { refusal = getRunningCard()!.setFieldFormula!('thickness', 'wall') })
    expect(refusal).toBeNull()
    const thickness = getRunningCard()!.sections.flatMap(s => s.fields).find(f => f.id === 'thickness')
    expect(thickness).toMatchObject({ value: 1.5, drivable: true, expression: 'wall' })
    act(() => { getRunningCard()!.apply() })
    const id = onApplied.mock.calls[0][0] as string
    const node = dag.getNode(id)!
    expect(node.payload.thickness).toBe(1.5)
    expect(node.payload.expressions).toEqual({ thickness: 'wall' })
    expect(node.consumes).toEqual(['B1', 'param:wall'])
  })

  it('an unknown name is refused in one sentence and nothing changes', () => {
    const { dag, onApplied } = shellSetup()
    let refusal: string | null = null
    act(() => { refusal = getRunningCard()!.setFieldFormula!('thickness', 'zz') })
    expect(refusal).toBe(resolveMessage('ui2-model.wo3310:formulaUnknownName' as MessageKey, { name: 'zz' }))
    expect(getRunningCard()!.sections.flatMap(s => s.fields).find(f => f.id === 'thickness')).toMatchObject({ value: 2, expression: undefined })
    act(() => { getRunningCard()!.apply() })
    const node = dag.getNode(onApplied.mock.calls[0][0] as string)!
    // no formula: the payload has no expressions key at all (byte-identical to before B-04)
    expect('expressions' in node.payload).toBe(false)
    expect(node.consumes).toEqual(['B1'])
  })
})
