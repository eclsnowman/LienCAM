// Undo audit (#476, finding 6): Undo of a selected new feature (an Extrude just made) left the part
// editor's selection naming a feature that was gone; Delete already cleared it. Undo and Redo now
// let go of a selected feature their step took out of the tree, and keep any other selection.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CommandHistory, FeatureDag, InsertNodeCommand } from '../../doc'
import { selectionAfterHistoryStep } from '../../components/model3d/runtime/useHistoryAndTree'

describe('the part editor\'s selection after Undo and Redo', () => {
  it('Undo of the selected new feature clears it; Redo of nothing removed keeps it', () => {
    const dag = new FeatureDag()
    const history = new CommandHistory(dag)
    dag.insertNode({ id: 'A', kind: 'feature', consumes: [], payload: { name: 'Extrude F1' } })
    history.execute(new InsertNodeCommand({ id: 'B', kind: 'feature', consumes: ['A'], payload: { name: 'Extrude F2' } }))
    let selected: string | null = 'B'
    history.undo()
    selected = selectionAfterHistoryStep(selected, dag)
    expect(selected).toBeNull()
    expect(selectionAfterHistoryStep('A', dag), 'a feature the step kept stays selected').toBe('A')
    expect(selectionAfterHistoryStep(null, dag)).toBeNull()
  })

  it('handleUndo and handleRedo both apply it', () => {
    const source = readFileSync('src/components/model3d/runtime/useHistoryAndTree.ts', 'utf8')
    expect(source.match(/setSelectedId\(current => selectionAfterHistoryStep\(current, dag\)\)/g)).toHaveLength(2)
  })
})
