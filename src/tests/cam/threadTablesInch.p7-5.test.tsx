// @vitest-environment jsdom
// Plan P7-5: the authored inch pilot survives Hole -> model -> New UI Drill.
import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { CommandHistory, FeatureDag } from '../../doc'
import { HoleDialog } from '../../components/model3d/dialogs/HoleDialog'
import { getRunningCard, subscribeRunningCard, useRunningCard, CardHostContext } from '../../components/model3d/runtime/runningCard'
import { FeatureCard } from '../../ui2/model/FeatureCard'
import { EMPTY_SNAPSHOT, setModelPort } from '../../ui2/model/modelPort'
import { useCamStore } from '../../store'
import { TAPPED_HOLE_THREADS, findTappedThread } from '../../lib/cam/threadPresets'
import { finalizeSeedArchive, newSeededModelDag } from '../../doc/seedModelArchive'
import { resetDocumentHolder, stashLoadedDocument } from '../../doc/documentHolder'
import { OperationCreateCard, cancelOperationCreate, editDraft, requestOperationCreate, useOperationCreateTarget } from '../../ui2/operation-card'
import { drillTappedThreads } from '../../store/slices/cardModelReferences'
import { shown, resetOneOpenSections } from '../support/oneOpenSection'
import type { ImportedGeometry, Setup } from '../../types'
import { makeWcs } from '../post/helpers'

let undoPort = () => {}
afterEach(() => { cleanup(); undoPort(); cancelOperationCreate(); resetDocumentHolder() })

function ModelCardHarness() {
  useRunningCard()
  return <FeatureCard />
}

it('offers every ISO 261 Table 2 diameter/pitch pair, from M1 to M300', () => {
  const metric = TAPPED_HOLE_THREADS.filter(t => t.series.startsWith('metric-'))
  // ISO 261:1998 Table 2: all 106 diameters, 40 coarse and 312 fine pairs.
  const expected = readFileSync('src/tests/fixtures/P7-5/iso261-table2.csv', 'utf8').trim().split('\n').slice(1)
    .flatMap(row => {
      const [major, coarse, ...fine] = row.split(',').map(Number)
      return [coarse, ...fine].filter(pitch => pitch > 0).map(pitch => `${major}:${pitch}`)
    }).sort()
  expect(metric.map(t => `${t.majorDiameter}:${t.pitch}`).sort()).toEqual(expected)
  expect(metric).toHaveLength(352)
  expect(new Set(metric.map(t => t.majorDiameter)).size).toBe(106)
  expect(metric.filter(t => t.series === 'metric-coarse')).toHaveLength(40)
  expect(new Set(TAPPED_HOLE_THREADS.map(t => t.id)).size).toBe(392)
  for (const [id, pilot] of [
    ['M1x0.25', .75], ['M1.1x0.25', .85], ['M1.2x0.25', .95], ['M1.4x0.3', 1.1],
    ['M42x4.5', 37.5], ['M48x5.0', 43], ['M56x5.5', 50.5], ['M64x6.0', 58],
    ['M68x6.0', 62], ['M150x8.0', 142], ['M300x4.0', 296],
  ] as const) expect(findTappedThread(id)?.pilotDiameter, id).toBe(pilot)

})

it('shows UNC/UNF pilots in inches in Hole and Drill, storing mm', () => {
  resetOneOpenSections()
  useCamStore.getState().newProject()
  const dag = new FeatureDag()
  dag.insertNode({ id: 'F1', kind: 'feature', payload: { opType: 'extrude', name: 'Plate' } })
  const history = new CommandHistory(dag)
  let snapshot = EMPTY_SNAPSHOT
  const update = () => {
    const running = getRunningCard()
    snapshot = { ...EMPTY_SNAPSHOT, running: running === null ? null : {
      kind: 'hole', mode: 'create', titleKey: 'sketch-and-model-workbench:HoleDialog.hole3', sections: running.sections,
    } }
  }
  undoPort = setModelPort({
    snapshot: () => snapshot,
    subscribe: fn => subscribeRunningCard(() => { update(); fn() }),
    actions: { setField: (id, value) => getRunningCard()?.setField(id, value) },
  })
  const view = render(<CardHostContext value="hole">
    <HoleDialog dag={dag} history={history} mode="create" ownerId="F1" faceId="F1:top"
      origin={{ x: 10, y: 10, z: 10 }} normal={{ x: 0, y: 0, z: 1 }} onApplied={vi.fn()} onClose={vi.fn()} />
    <ModelCardHarness />
  </CardHostContext>)
  act(() => getRunningCard()!.setField('style', 'tapped'))
  act(() => getRunningCard()!.setField('thread', '1/4-20-UNC'))
  const pilot = shown('model-field-diameter')
  expect(pilot.querySelector('input')!.value).toBe('0.2010')
  expect(pilot.querySelector('.kit-unit')!.textContent).toBe('in')
  expect(getRunningCard()!.handles!.find(h => h.fieldId === 'diameter')!.unitPrefs?.length).toBe('inch')
  // Selecting the fine series displays its own published #3 pilot.
  act(() => getRunningCard()!.setField('thread', '1/4-28-UNF'))
  expect(screen.getByTestId('model-field-diameter').querySelector('input')!.value).toBe('0.2130')
  // A typed override is inches too; the command saves mm, without display rounding.
  const input = screen.getByTestId('model-field-diameter').querySelector('input')!
  fireEvent.change(input, { target: { value: '0.2135' } })
  fireEvent.blur(input)
  act(() => getRunningCard()!.apply())
  const hole = dag.getNode('F2')!
  expect(hole.payload.style).toEqual({ kind: 'simple', diameter: 5.4229 })
  expect(hole.payload.thread).toMatchObject({ designation: '1/4-28-UNF' })
  view.unmount()

  // The held model is the document CAM reads, including the edited pilot.
  const held = newSeededModelDag()
  held.insertNode({ id: 'F1', kind: 'feature', payload: { opType: 'extrude', name: 'Plate' } })
  held.insertNode({ ...hole, consumes: ['F1'], refs: [] })
  stashLoadedDocument(finalizeSeedArchive(held))
  const geometry = {
    id: 'modelbody:F2', name: 'Tapped plate', type: 'model', format: 'model', loaded: true, modelItemId: 'legacy', loops: [],
    modelBody: { ref: { bodyId: 'F2', stableIds: ['F2:HOL:i0:wall'], version: 1 } },
  } as unknown as ImportedGeometry
  // TEST-WRONG: the Drill card reads Setup.wcs; the fixture needs its complete basis.
  const setup: Setup = { id: 'setup', name: 'Setup', operations: [], notes: '',
    wcs: makeWcs(),
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: 'aluminum' },
  }
  useCamStore.setState(s => ({ project: { ...s.project, geometry: [geometry], setups: [setup], activeSetupId: setup.id } }))
  act(() => {
    requestOperationCreate('drill')
    const target = editDraft(useOperationCreateTarget.getState()!, 'params.geometryId', geometry.id)
    useOperationCreateTarget.setState({ ...target, draft: { ...target.draft, modelReferences: [
      { bodyId: 'F2', modelItemId: 'legacy', stableIds: ['F2:HOL:i0:wall'], role: 'drill-targets' },
    ] } }, true)
  })
  expect(drillTappedThreads(useOperationCreateTarget.getState()!.draft, geometry)).toHaveLength(1)
  render(<OperationCreateCard />)
  expect(shown('operation-card-tap-drill').textContent).toBe('1/4-28 UNF - Pilot drill: 0.2135 in')
})
