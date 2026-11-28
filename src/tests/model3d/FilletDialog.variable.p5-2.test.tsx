// @vitest-environment jsdom
//
// P5-2: the Fillet tool takes Constant (one radius, as before) or Variable (a
// Start and an End radius along each edge, with Swap ends), and an edit
// reopens on the saved values. Old main has no Type control
// (fillet-radius-mode) and writes only `radius`.

import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { FilletDialog } from '../../components/model3d/dialogs/FilletDialog'
import { CommandHistory, FeatureDag } from '../../doc'

afterEach(cleanup)

function setup() {
  const dag = new FeatureDag()
  dag.insertNode({ id: 'F1', kind: 'feature', payload: { opType: 'extrude', name: 'Extrude F1' } })
  const history = new CommandHistory(dag)
  return { dag, history }
}

const type = (testId: string, value: string) => fireEvent.change(screen.getByTestId(testId).querySelector('input') ?? screen.getByTestId(testId), { target: { value } })

describe('Variable-radius fillet (P5-2)', () => {
  it('Variable 1 -> 3 mm with Swap ends saves both radii and the swap', () => {
    const { dag, history } = setup()
    let applied: string | undefined
    render(<FilletDialog dag={dag} history={history} mode="create" ownerId="F1" edgeIds={['e1']} onApplied={(id) => { applied = id }} onClose={() => {}} />)
    fireEvent.change(screen.getByTestId('fillet-radius-mode'), { target: { value: 'variable' } })
    type('fillet-radius', '1')
    type('fillet-radius-end', '3')
    fireEvent.click(screen.getByTestId('fillet-swap-ends'))
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    expect(applied).toBeDefined()
    expect(dag.getNode(applied!)!.payload).toMatchObject({ opType: 'fillet', radius: 1, radiusEnd: 3, flip: true, propagateTangent: true })
  })

  it('an edit reopens on Variable, 1 and 3; back to Constant drops both variable fields', () => {
    const { dag, history } = setup()
    let applied: string | undefined
    render(<FilletDialog dag={dag} history={history} mode="create" ownerId="F1" edgeIds={['e1']} onApplied={(id) => { applied = id }} onClose={() => {}} />)
    fireEvent.change(screen.getByTestId('fillet-radius-mode'), { target: { value: 'variable' } })
    type('fillet-radius', '1')
    type('fillet-radius-end', '3')
    fireEvent.click(screen.getByTestId('fillet-swap-ends'))
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    cleanup()

    render(<FilletDialog dag={dag} history={history} mode="edit" featureId={applied!} selectedEdgeIds={['e1']} onApplied={() => {}} onClose={() => {}} />)
    expect((screen.getByTestId('fillet-radius-mode') as HTMLSelectElement).value).toBe('variable')
    expect((screen.getByTestId('fillet-radius').querySelector('input') as HTMLInputElement).value).toBe('1')
    expect((screen.getByTestId('fillet-radius-end') as HTMLInputElement).value).toBe('3')
    expect(screen.getByTestId('fillet-swap-ends').getAttribute('aria-pressed')).toBe('true')
    fireEvent.change(screen.getByTestId('fillet-radius-mode'), { target: { value: 'constant' } })
    expect(screen.queryByTestId('fillet-radius-end')).toBeNull()
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    const p = dag.getNode(applied!)!.payload
    expect(p.radius).toBe(1)
    for (const k of ['radiusEnd', 'flip']) expect(p).not.toHaveProperty(k)
  })

  it('a constant fillet saves exactly what it did before', () => {
    const { dag, history } = setup()
    let applied: string | undefined
    render(<FilletDialog dag={dag} history={history} mode="create" ownerId="F1" edgeIds={['e1']} onApplied={(id) => { applied = id }} onClose={() => {}} />)
    type('fillet-radius', '2')
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    const p = dag.getNode(applied!)!.payload
    expect(Object.keys(p).sort()).toEqual(['edges', 'name', 'opType', 'ownerId', 'propagateTangent', 'radius'])
  })

  it('an empty End radius blocks Apply; resizing a rounded edge the part already has offers no Variable', () => {
    const { dag, history } = setup()
    render(<FilletDialog dag={dag} history={history} mode="create" ownerId="F1" edgeIds={['e1']} onApplied={() => {}} onClose={() => {}} />)
    fireEvent.change(screen.getByTestId('fillet-radius-mode'), { target: { value: 'variable' } })
    type('fillet-radius-end', '')
    expect((screen.getByTestId('dialog-shell-apply') as HTMLButtonElement).disabled).toBe(true)
    cleanup()
    render(<FilletDialog dag={dag} history={history} mode="create" ownerId="F1" edgeIds={['e1']} allowVariable={false} onApplied={() => {}} onClose={() => {}} />)
    expect(screen.queryByTestId('fillet-radius-mode')).toBeNull()
  })
})
