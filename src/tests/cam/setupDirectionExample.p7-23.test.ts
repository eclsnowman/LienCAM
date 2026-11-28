// @vitest-environment jsdom
// P7-23: the shipped walkthrough works after a cold open, without fixture-injected features.
import { afterAll, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { createLocalGeomService } from '../../geom'
import { __setModelBodyHeadlessClientFactoryForTests } from '../../lib/cam/modelBodyHoleRecognition'
import { resetDocumentHolder } from '../../doc/documentHolder'
import { UCCNC_CONFIG } from '../../lib/post'
import { postProject } from '../../lib/post/postProject'
import { topics } from '../../help/topics/setups-stock-wcs'
import { rotationMatrixXYZ } from '../../lib/geometry/rotationMatrixXYZ'
import type { Project } from '../../types'
const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return memory.size }, clear: () => memory.clear(),
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), key: (i: number) => [...memory.keys()][i] ?? null,
} })
const workerScope = { onmessage: null as ((e: MessageEvent) => unknown) | null,
  postMessage: (data: unknown) => activeWorker?.onmessage?.({ data } as MessageEvent), location: window.location }
let activeWorker: { onmessage: ((e: MessageEvent) => void) | null } | undefined
vi.stubGlobal('self', workerScope)
await import('../../lib/cam/toolpathWorker')
vi.stubGlobal('Worker', class {
  onmessage: ((e: MessageEvent) => void) | null = null
  constructor(url: string | URL) { if (!String(url).includes('/toolpathWorker.')) throw new Error('Use the local kernel in Node') }
  postMessage(data: unknown) { activeWorker = this; void workerScope.onmessage?.({ data } as MessageEvent) }
  terminate() { activeWorker = undefined }
})
const { useCamStore } = await import('../../store')

const { DEMO_EXAMPLES, prepareExampleProject } = await import('../../components/modals/DemoExamplePickerModal')
afterAll(() => { __setModelBodyHeadlessClientFactoryForTests(null); resetDocumentHolder(); vi.unstubAllGlobals() })

it('offers a self-contained setup-direction walkthrough that reopens ready and regenerates without re-placing the part', async () => {
  const topic = topics.find(t => t.id === 'setup-wcs')!
  expect(topic.sections.some(s => s.kind === 'heading' && s.anchor === 'machining-direction')).toBe(true)
  const example = DEMO_EXAMPLES.find(e => e.path.endsWith('/setup-direction-side-hole-and-tilted-face.camproject'))
  expect(example).toBeDefined()
  expect(example!.group).toBe('Setup walkthrough')
  const file = readFileSync(`.${example!.path}`, 'utf8')
  resetDocumentHolder()
  __setModelBodyHeadlessClientFactoryForTests(createLocalGeomService)
  await useCamStore.getState().loadProjectFromFile(prepareExampleProject(file, example!.label))
  const opened = useCamStore.getState().project
  expect(opened.id).toBe('setup-direction-example')
  expect(opened.setups.map(s => s.operations[0].status)).toEqual(['ready', 'ready'])
  const authored = (p: Project) => JSON.stringify({ placements: p.modelItemPlacements, geometry: p.geometry.map(g => ({ position:g.position, rotation:g.rotation, body:g.modelBody })), stocks: p.stocks, sceneStock: p.sceneStock, workholding:p.workholding, wcs:p.setups.map(s => s.wcs) })
  const before = authored(opened)
  for (const setup of opened.setups) {
    await useCamStore.getState().computeOperationToolpath(setup.id, setup.operations[0].id)
    const p = useCamStore.getState().project
    const live = p.setups.find(s => s.id === setup.id)!
    expect(live.operations[0].status, live.operations[0].errorMessage).toBe('ready')
    expect(live.operations[0].toolpathMoves!.length).toBeGreaterThan(2)
    expect(authored(p)).toBe(before)
    for (const mode of ['separate', 'combined'] as const) {
      const posted = postProject(p, [live], UCCNC_CONFIG, { mode, pauseBetweenSetups:false, baseName:'setup-direction', ext:'nc' })
      expect(posted.ok).toBe(false)
      expect(posted.diagnostics.map(d => d.code)).toContain('WCS_ROTATED')
      expect([posted.combined?.gcode ?? '', ...(posted.files ?? []).map(f => f.result.gcode)].join('')).toBe('')
    }
  }
  // Saved file is the reset point. A yaw-only direction leaves Z vertical and cannot drill this side hole.
  const side = useCamStore.getState().project.setups[0]
  const R = rotationMatrixXYZ({x:0,y:0,z:30})
  useCamStore.getState().updateSetup(side.id, {wcs: {...side.wcs, xAxis:R.col1, yAxis:R.col2, zAxis:R.col3}})
  await useCamStore.getState().computeOperationToolpath(side.id, side.operations[0].id)
  const yaw = useCamStore.getState().project.setups[0]
  expect(Math.hypot(yaw.wcs.zAxis.x, yaw.wcs.zAxis.y, yaw.wcs.zAxis.z - 1)).toBeLessThan(1e-12)
  expect(yaw.operations[0].status).toBe('unsupported')
  expect(useCamStore.getState().project.modelItemPlacements).toEqual(opened.modelItemPlacements)
  await useCamStore.getState().loadProjectFromFile(file)
  expect(useCamStore.getState().project.setups.map(s => s.operations[0].status)).toEqual(['ready', 'ready'])
  // Checking in the setup frame must still reject a saved move below its bottom.
  const invalid = JSON.parse(file) as Project
  const tilted = invalid.setups[1]
  const move = tilted.operations[0].toolpathMoves![0]
  for (const axis of ['x', 'y', 'z'] as const) move[axis] -= 100 * tilted.wcs.zAxis[axis]
  await useCamStore.getState().loadProjectFromFile(JSON.stringify(invalid))
  expect(useCamStore.getState().project.setups[1].operations[0].status).toBe('outdated')
  await useCamStore.getState().loadProjectFromFile(file)
}, 90_000)

