// @vitest-environment jsdom
//
// P2-17: the Chamfer tool takes two distances or a distance + angle beside the
// equal distance, with a Flip, and an edit reopens on the saved values. Old
// main has no Type control (chamfer-kind) and writes only `distance`.

import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { ChamferDialog } from '../../components/model3d/dialogs/ChamferDialog'
import { CommandHistory, FeatureDag } from '../../doc'

afterEach(cleanup)

function setup() {
  const dag = new FeatureDag()
  dag.insertNode({ id: 'F1', kind: 'feature', payload: { opType: 'extrude', name: 'Extrude F1' } })
  const history = new CommandHistory(dag)
  return { dag, history }
}

const type = (testId: string, value: string) => fireEvent.change(screen.getByTestId(testId).querySelector('input') ?? screen.getByTestId(testId), { target: { value } })

describe('Chamfer two distances and distance + angle (P2-17)', () => {
  it('two distances 6 x 4 with Flip saves kind, both distances and flip', () => {
    const { dag, history } = setup()
    let applied: string | undefined
    render(<ChamferDialog dag={dag} history={history} mode="create" ownerId="F1" edgeIds={['e1']} onApplied={(id) => { applied = id }} onClose={() => {}} />)
    fireEvent.change(screen.getByTestId('chamfer-kind'), { target: { value: 'two-distance' } })
    type('chamfer-distance', '6')
    type('chamfer-distance2', '4')
    fireEvent.click(screen.getByTestId('chamfer-flip'))
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    expect(applied).toBeDefined()
    const p = dag.getNode(applied!)!.payload
    expect(p).toMatchObject({ opType: 'chamfer', distance: 6, kind: 'two-distance', distance2: 4, flip: true })
    expect(p).not.toHaveProperty('angleDeg')
  })

  it('distance + angle 3 x 30 saves the angle; an edit reopens on 3 and 30', () => {
    const { dag, history } = setup()
    let applied: string | undefined
    render(<ChamferDialog dag={dag} history={history} mode="create" ownerId="F1" edgeIds={['e1']} onApplied={(id) => { applied = id }} onClose={() => {}} />)
    fireEvent.change(screen.getByTestId('chamfer-kind'), { target: { value: 'distance-angle' } })
    type('chamfer-distance', '3')
    type('chamfer-angle', '30')
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    expect(dag.getNode(applied!)!.payload).toMatchObject({ distance: 3, kind: 'distance-angle', angleDeg: 30 })
    cleanup()

    render(<ChamferDialog dag={dag} history={history} mode="edit" featureId={applied!} selectedEdgeIds={['e1']} onApplied={() => {}} onClose={() => {}} />)
    expect((screen.getByTestId('chamfer-kind') as HTMLSelectElement).value).toBe('distance-angle')
    expect((screen.getByTestId('chamfer-distance').querySelector('input') as HTMLInputElement).value).toBe('3')
    expect((screen.getByTestId('chamfer-angle') as HTMLInputElement).value).toBe('30')
  })

  it('an equal chamfer saves exactly what it did before (no uneven fields); editing back to equal drops them', () => {
    const { dag, history } = setup()
    let applied: string | undefined
    render(<ChamferDialog dag={dag} history={history} mode="create" ownerId="F1" edgeIds={['e1']} onApplied={(id) => { applied = id }} onClose={() => {}} />)
    type('chamfer-distance', '2')
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    const p = dag.getNode(applied!)!.payload
    for (const k of ['kind', 'distance2', 'angleDeg', 'flip']) expect(p).not.toHaveProperty(k)
    cleanup()

    // make it uneven, then back to equal
    render(<ChamferDialog dag={dag} history={history} mode="edit" featureId={applied!} selectedEdgeIds={['e1']} onApplied={() => {}} onClose={() => {}} />)
    fireEvent.change(screen.getByTestId('chamfer-kind'), { target: { value: 'two-distance' } })
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    expect(dag.getNode(applied!)!.payload).toMatchObject({ kind: 'two-distance' })
    cleanup()
    render(<ChamferDialog dag={dag} history={history} mode="edit" featureId={applied!} selectedEdgeIds={['e1']} onApplied={() => {}} onClose={() => {}} />)
    fireEvent.change(screen.getByTestId('chamfer-kind'), { target: { value: 'equal' } })
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    for (const k of ['kind', 'distance2', 'angleDeg', 'flip']) expect(dag.getNode(applied!)!.payload).not.toHaveProperty(k)
  })

  it('an angle of 90 or more blocks Apply', () => {
    const { dag, history } = setup()
    render(<ChamferDialog dag={dag} history={history} mode="create" ownerId="F1" edgeIds={['e1']} onApplied={() => {}} onClose={() => {}} />)
    fireEvent.change(screen.getByTestId('chamfer-kind'), { target: { value: 'distance-angle' } })
    type('chamfer-angle', '90')
    expect((screen.getByTestId('dialog-shell-apply') as HTMLButtonElement).disabled).toBe(true)
  })
})
