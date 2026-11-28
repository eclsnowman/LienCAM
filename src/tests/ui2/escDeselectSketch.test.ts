// @vitest-environment jsdom
// Both Design sketch mounts use this production package for pointer and Escape handling.
import { afterEach, expect, it } from 'vitest'
import * as THREE from 'three'
import { Sketcher, sketcherTools, sketcherToolStore } from '../../lib/sketch/sketcher'
import type { SketchDocumentPort, SketcherHost } from '../../lib/sketch/sketcher/ports'
import type { Sketch } from '../../lib/sketch/types'
let dispose = () => {}
afterEach(() => { dispose(); sketcherToolStore.__reset(); document.body.innerHTML = '' })
it('shared sketch: Escape/empty click clear entities, right pan keeps selection, drawing clicks supply points and Escape cancels the draw', () => {
  sketcherToolStore.__reset()
  const canvas = document.createElement('canvas'), container = document.createElement('div')
  container.appendChild(canvas); document.body.appendChild(container)
  canvas.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, toJSON: () => ({}) })
  const captured = new Set<number>()
  canvas.setPointerCapture = id => { captured.add(id) }; canvas.hasPointerCapture = id => captured.has(id); canvas.releasePointerCapture = id => { captured.delete(id) }
  const camera = new THREE.OrthographicCamera(-100, 100, 75, -75, 0.1, 1000)
  camera.position.set(0, 0, 10); camera.updateMatrixWorld(true)
  const sketch: Sketch = { id: 'sketch', layers: [{ id: 'layer', name: 'Layer', color: '#4fc3f7', lineLook: 'solid', visible: true, locked: false }], currentLayerId: 'layer',
    entities: [{ id: 'point', kind: 'point', at: { x: 20, y: 20 }, construction: false }], constraints: [], dimensions: [], solveStatus: null }
  let selected = ['point']
  const doc: SketchDocumentPort = { getSketch: () => sketch, ensureSketch: () => sketch, getDisplayUnits: () => 'mm', getGridSpacing: () => 10,
    getProjectCandidates: () => [], getSelection: () => selected, setSelection: ids => { selected = ids },
    getLastStagedSize: () => null, getTextEditId: () => null, getPickPathForTextId: () => null,
    notice: () => {}, beginStep: () => {}, append: () => {}, replace: () => {}, setLastStagedSize: () => {},
    toggleSelectionConstruction: () => false, deleteSelection: () => {}, dragBegin: () => false, dragMove: () => {}, dragEnd: () => {},
    moveDimLabel: () => {}, openDimEditor: () => {}, editText: () => {}, commitTextEdit: () => {}, cancelTextEdit: () => {}, cancelPickTextPath: () => {},
    placeText: () => {}, bindTextPath: () => {},
  }
  const host: SketcherHost = { domElement: canvas, container, overlayHost: container, overlayRoot: new THREE.Group(), camera, controls: { enableRotate: true },
    clientToPlaneWorld: (x, y) => ({ x, y }), worldPerPixel: () => 1, saveCameraPose: () => ({}), restoreCameraPose: () => {}, frameNormalToPlane: () => {} }
  const sketcher = new Sketcher(host); sketcher.setDocumentPort(doc); sketcher.setUndoSink({ beginGesture: () => {} }); sketcher.enter()
  dispose = () => sketcher.dispose()
  const key = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  const pointer = (type: string, x: number, y: number, button = 0) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, button, clientX: x, clientY: y })
    Object.defineProperty(event, 'pointerId', { value: 1 }); canvas.dispatchEvent(event)
  }
  key(); expect(selected).toEqual([])
  selected = ['point']; pointer('pointerdown', 500, 500); pointer('pointerup', 500, 500)
  expect(selected).toEqual([])
  selected = ['point']; pointer('pointerdown', 500, 500, 2); pointer('pointermove', 600, 500, 2); pointer('pointerup', 600, 500, 2)
  expect(selected).toEqual(['point'])
  sketcherTools.armTool('line')
  pointer('pointerdown', 100, 100); pointer('pointerup', 100, 100)
  expect(sketcherToolStore.getState().chain).not.toBeNull()
  key(); expect(sketcherToolStore.getState().chain).toBeNull()
  key(); expect(sketcherToolStore.getState().tool).toBe('select')
})
