// Feature tree rename (the owner 11-04, 5:24 PM CT: "Yes, add rename, low priority"). RenameNodeCommand sets
// the name a step shows (payload.name), goes through undo and redo, touches nothing else on the node,
// leaves an undone node byte-identical, refuses a genesis node, and a renamed step saves and reopens
// with its name.
import { describe, expect, it } from 'vitest'
import { CommandHistory, FeatureDag, GenesisNodeError, RenameNodeCommand } from '../../doc'
import { newSeededModelDag } from '../../doc/seedModelArchive'
import { createDocumentArchive, loadDocumentArchive } from '../../doc/persist'
import { featureDisplayName } from '../../lib/operatorLabels'

function part(): FeatureDag {
  const dag = newSeededModelDag()
  dag.insertNode({ id: 'S1', kind: 'sketch', consumes: ['datum:XY'], payload: { name: 'Sketch 1' } })
  dag.insertNode({ id: 'F1', kind: 'feature', consumes: ['S1'], payload: { opType: 'extrude', distance: 15 } })
  dag.insertNode({ id: 'F2', kind: 'feature', consumes: ['F1'], payload: { opType: 'chamfer', name: 'Chamfer F2', size: 1 } })
  return dag
}
const label = (dag: FeatureDag, id: string) => featureDisplayName(id, dag.getNode(id)!.payload)

describe('RenameNodeCommand', () => {
  it('renames a step through undo and redo, and keeps the rest of the payload', () => {
    const dag = part()
    const history = new CommandHistory(dag)
    history.execute(new RenameNodeCommand('F2', 'Edge break'))
    expect(label(dag, 'F2')).toBe('Edge break')
    expect(dag.getNode('F2')!.payload).toEqual({ opType: 'chamfer', name: 'Edge break', size: 1 })
    history.undo()
    expect(label(dag, 'F2')).toBe('Chamfer F2')
    history.redo()
    expect(label(dag, 'F2')).toBe('Edge break')
  })

  it('an undone rename of a step that had no name leaves the node byte-identical', () => {
    const dag = part()
    const before = dag.serialize()
    const history = new CommandHistory(dag)
    history.execute(new RenameNodeCommand('F1', 'Base plate'))
    expect(label(dag, 'F1')).toBe('Base plate')
    history.undo()
    expect(dag.serialize()).toBe(before)
  })

  it('touches no flag, link or order, and serializes as plain JSON', () => {
    const dag = part()
    const node = () => { const n = dag.getNode('F1')!; return { consumes: n.consumes, refs: n.refs, suppressed: n.suppressed, hidden: n.hidden } }
    const was = node()
    const order = dag.featureOrder()
    const cmd = new RenameNodeCommand('F1', 'Base plate')
    new CommandHistory(dag).execute(cmd)
    expect(node()).toEqual(was)
    expect(dag.featureOrder()).toEqual(order)
    expect(cmd.serialize()).toEqual({ type: 'renameNode', id: 'F1', name: 'Base plate' })
  })

  it('refuses a genesis node by name, and changes nothing', () => {
    const dag = part()
    const before = dag.serialize()
    expect(() => new CommandHistory(dag).execute(new RenameNodeCommand('datum:XY', 'Floor'))).toThrow(GenesisNodeError)
    expect(dag.serialize()).toBe(before)
  })

  it('a renamed step saves and reopens with its name', () => {
    const dag = part()
    new CommandHistory(dag).execute(new RenameNodeCommand('F1', 'Base plate'))
    const loaded = loadDocumentArchive(createDocumentArchive({ dag, elementMapDeltas: [] }))
    expect(label(loaded.dag, 'F1')).toBe('Base plate')
    expect(loaded.dag.getNode('F1')!.payload).toEqual({ opType: 'extrude', distance: 15, name: 'Base plate' })
    expect(label(loaded.dag, 'F2')).toBe('Chamfer F2')
  })
})
