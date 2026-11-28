// @vitest-environment jsdom
//
// P10-3 review fix: the preview payload IS the payload Apply writes. Editing a sketch-path sweep
// and switching to Axis must not leave `path` in the preview.

import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { SweepDialog } from '../../components/model3d/dialogs/SweepDialog'
import { CommandHistory, FeatureDag } from '../../doc'
import { NODE_ID_BY_BASE_PLANE, seedGenesisNodes } from '../../components/model3d/workbench/basePlanes'
import type { FeaturePayloadPreviewIntent } from '../../components/model3d/runtime/tools/useFeaturePayloadPreview'
import type { Sketch } from '../../lib/sketch/types'

afterEach(cleanup)
const PROF = 'sketch3d:PROF'
const PATH = 'sketch3d:PATH'
const XY = NODE_ID_BY_BASE_PLANE.xy

function packageSketch(entities: Sketch['entities']): Sketch {
  return { id: 'S', layers: [{ id: 'plane:xy', name: 'Layer 1', color: '#4fc3f7', lineLook: 'solid', visible: true, locked: false }], currentLayerId: 'plane:xy', entities, constraints: [], dimensions: [], solveStatus: null }
}

describe('Sweep preview payload (P10-3)', () => {
  it('Sketch path -> Axis: the preview drops path exactly as Apply does', () => {
    const dag = new FeatureDag()
    seedGenesisNodes(dag)
    dag.insertNode({ id: PROF, kind: 'sketch', consumes: [XY], payload: { name: 'Profile', planeNodeId: XY, sketch: packageSketch([{ id: 'c1', kind: 'circle', construction: false, center: { x: 0, y: 0 }, radius: 2 }]) } })
    dag.insertNode({ id: PATH, kind: 'sketch', consumes: [XY], payload: { name: 'Path', planeNodeId: XY, sketch: packageSketch([
      { id: 'l1', kind: 'line', construction: false, start: { x: 0, y: 0 }, end: { x: 20, y: 0 } },
      { id: 'l2', kind: 'line', construction: false, start: { x: 20, y: 0 }, end: { x: 20, y: 20 } },
    ]) } })
    dag.insertNode({ id: 'F1', kind: 'feature', consumes: [PROF, PATH], payload: {
      opType: 'sweep', sketchId: PROF, axis: 'z', length: 30, orientation: 'frenet', name: 'Sweep F1', profileSelector: { kind: 'whole-sketch' },
      path: { kind: 'sketch-chain', sketchId: PATH, steps: [{ entityId: 'l1', forward: true }, { entityId: 'l2', forward: true }] },
    } })
    const history = new CommandHistory(dag)
    const intents: Array<FeaturePayloadPreviewIntent | null> = []
    render(<SweepDialog dag={dag} history={history} sketchOptions={[{ id: PROF, label: 'Profile' }, { id: PATH, label: 'Path' }]} mode="edit" featureId="F1" onPreviewIntent={(i) => intents.push(i)} onApplied={() => {}} onClose={() => {}} />)
    expect(intents.at(-1)?.payload.path).toBeDefined()
    fireEvent.click(screen.getByTestId('sweep-path-mode-axis'))
    const last = intents.at(-1)
    expect(last).not.toBeNull()
    expect('path' in (last as FeaturePayloadPreviewIntent).payload).toBe(false)
    const sizeBefore = history.size()
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    expect(history.size()).toBe(sizeBefore + 1)
    expect('path' in (dag.getNode('F1')!.payload)).toBe(false)
    expect(dag.getNode('F1')!.payload).toMatchObject({ axis: (last as FeaturePayloadPreviewIntent).payload.axis, length: (last as FeaturePayloadPreviewIntent).payload.length, orientation: (last as FeaturePayloadPreviewIntent).payload.orientation })
  })
})
