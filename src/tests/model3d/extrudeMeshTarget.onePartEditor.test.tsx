// @vitest-environment jsdom
//
// The owner 11-03 (sketch on the fixture plate's face, then extrude into it): with the imported mesh
// part open and no modelled body, Extrude's Add / Remove had no target. The mesh part is now one;
// choosing it takes the part into the model once, and the target becomes that body.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ExtrudeDialog } from '../../components/model3d/dialogs'
import { CommandHistory, FeatureDag } from '../../doc'

afterEach(cleanup)

function setup() {
  const dag = new FeatureDag()
  dag.insertNode({ id: 'SK1', kind: 'sketch', payload: { name: 'Sketch SK1' } })
  return { dag, history: new CommandHistory(dag) }
}

describe('Extrude onto the open mesh part', () => {
  it('Add with no modelled body targets the mesh part and takes it into the model once', async () => {
    const { dag, history } = setup()
    const take = vi.fn(async () => ({ ok: true as const, id: 'IMP1' }))
    const props = { dag, history, mode: 'create' as const, sketchOptions: [{ id: 'SK1', label: 'Sketch SK1' }], onApplied: () => {}, onClose: () => {} }
    const { rerender } = render(<ExtrudeDialog {...props} meshTarget={{ id: 'stl-body:plate', label: 'Plate', take }} />)
    await act(async () => {
      fireEvent.change(screen.getByTestId('extrude-boolmode-select'), { target: { value: 'add' } })
    })
    expect(take).toHaveBeenCalledTimes(1)
    // the part is in the model now: the page lists its body, and the mesh option goes
    rerender(<ExtrudeDialog {...props} bodyOptions={[{ id: 'IMP1', label: 'Plate' }]} />)
    expect((screen.getByTestId('extrude-target-select') as HTMLSelectElement).value).toBe('IMP1')
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    expect(dag.getNode('F1')?.payload).toMatchObject({ boolMode: 'add', targetFeatureId: 'IMP1' })
    expect(dag.getNode('F1')?.consumes).toContain('IMP1')
    expect(take).toHaveBeenCalledTimes(1)
  })

  it('a refused take says why and is not retried', async () => {
    const { dag, history } = setup()
    const take = vi.fn(async () => ({ ok: false as const, error: 'Import refused: could not read Plate' }))
    render(<ExtrudeDialog dag={dag} history={history} mode="create" sketchOptions={[{ id: 'SK1', label: 'Sketch SK1' }]} meshTarget={{ id: 'stl-body:plate', label: 'Plate', take }} onApplied={() => {}} onClose={() => {}} />)
    await act(async () => {
      fireEvent.change(screen.getByTestId('extrude-boolmode-select'), { target: { value: 'remove' } })
    })
    expect(take).toHaveBeenCalledTimes(1)
    expect(screen.getByText(/Import refused: could not read Plate/)).toBeTruthy()
    expect((screen.getByTestId('dialog-shell-apply') as HTMLButtonElement).disabled).toBe(true)
    expect(dag.has('F1')).toBe(false)
  })

  it('a New body extrude never takes the mesh part in', () => {
    const { dag, history } = setup()
    const take = vi.fn(async () => ({ ok: true as const, id: 'IMP1' }))
    render(<ExtrudeDialog dag={dag} history={history} mode="create" sketchOptions={[{ id: 'SK1', label: 'Sketch SK1' }]} meshTarget={{ id: 'stl-body:plate', label: 'Plate', take }} onApplied={() => {}} onClose={() => {}} />)
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    expect(take).not.toHaveBeenCalled()
    expect(dag.getNode('F1')?.payload).toMatchObject({ boolMode: 'newBody' })
  })
})
