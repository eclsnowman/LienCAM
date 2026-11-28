// @vitest-environment jsdom
//
// Picture review S1 (PR #1274): in the Feature Tour example the Pocket and the Contour showed
// "Ready" and cut nothing. Root cause was depth: its Face took the whole stock top down to Z-5,
// the same bottom the Pocket and Contour were set to, so every one of their passes was air and was
// dropped (restAir2d, WO-1888).
//
// Rule 11: an operation in that state says so. The Pocket's one leftover link was read as
// "every cut is above the stock. Check its heights." and the Contour said nothing. Kept on a small
// fixture cut from the example as it shipped then (fixtures/feature-tour-face-takes-all).
// Where it says so (Owner 11-18): the card's pill and its one line. The operations list shows a
// warn dot only, never text under the row (src/tests/ui2/stockMissNote.wo3372.test.tsx).
//
// Production route: the file through loadProjectFromFile, each operation through the store's
// computeOperationToolpath on the real toolpath worker, and the words through the same functions
// the operations list and the operation card call.
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { URL as NodeURL } from 'node:url'
import { typedMock } from '../support/typedMock'
import type { Project } from '../../types'

vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async () => {}), loadCachedSTL: vi.fn(async () => null), removeCachedSTL: vi.fn(async () => {}),
}))
vi.mock('../../lib/stepCache', async (importOriginal) => typedMock<typeof import('../../lib/stepCache')>({
  ...(await importOriginal<typeof import('../../lib/stepCache')>()),
  cacheStep: vi.fn(async () => {}), loadCachedStep: vi.fn(async () => null), removeCachedStep: vi.fn(async () => {}),
}))

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    get length() { return mem.size },
    clear: () => mem.clear(),
    getItem: (k: string) => mem.get(k) ?? null,
    key: (i: number) => [...mem.keys()][i] ?? null,
    removeItem: (k: string) => { mem.delete(k) },
    setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  },
  configurable: true,
})

const { useCamStore, smartHeightStockBounds, setupProvenStockId } = await import('../../store')
const { operationStockMiss } = await import('../../store/slices/toolpaths')
const { textFor } = await import('../../i18n')
// the note's words, by the same catalog keys the row and card read (stockMissNote.ts)
const stockMissText = (miss: string) => textFor('toolpath-stock-miss.wo3372')(miss === 'no-cut' ? 'noCut' : miss as 'above')
const { operationState } = await import('../../ui2/operation-card/operationState')
const { rowTone } = await import('../../ui2/toolpath/resultState')
const { hasStockCut } = await import('../../lib/cam/stockContact')
const { ensureClipperReady } = await import('../../lib/cam/face2d/clipperOffset')

type Handler = ((event: { data: unknown }) => void) | null
const g = globalThis as unknown as {
  window?: Record<string, unknown>
  self: { postMessage: (m: unknown) => void; onmessage: ((e: { data: unknown }) => unknown) | null }
  Worker: unknown
}
let activeShim: { onmessage: Handler } | null = null
g.window = g.window ?? {}
const viewportStub: Record<string, unknown> = {
  getStockBounds: (stockId?: string) => {
    const project = useCamStore.getState().project
    const setup = project.setups[0]
    return smartHeightStockBounds(project, stockId ?? setupProvenStockId(setup, project)!)
  },
}
g.window.__cncViewport = new Proxy(viewportStub, {
  get: (t, k) => (k in t ? t[k as string] : () => undefined),
})
g.self = { postMessage: (m: unknown) => { activeShim?.onmessage?.({ data: m }) }, onmessage: null }
await import('../../lib/cam/toolpathWorker')
const workerSelf = g.self
g.Worker = class {
  onmessage: Handler = null
  onerror: Handler = null
  postMessage(data: unknown) { activeShim = this; void workerSelf.onmessage?.({ data }) }
  terminate() { activeShim = null }
}
class LenientURL extends NodeURL {
  constructor(input: string | URL, base?: string | URL) {
    try { super(input, base) } catch { super(input, 'file:///worker/') }
  }
}
globalThis.URL = LenientURL as unknown as typeof URL
await ensureClipperReady()

const FACE_TAKES_ALL = 'src/tests/examples/fixtures/feature-tour-face-takes-all.camproject'
const state = () => useCamStore.getState()
const allOps = () => state().project.setups.flatMap(setup => setup.operations.map(op => ({ setup, op })))
const opNow = (name: string) => allOps().find(entry => entry.op.name === name)!

/** Open the file with only these operations switched on, and generate them in order. */
async function generate(names: readonly string[]): Promise<void> {
  const project = JSON.parse(readFileSync(join(process.cwd(), FACE_TAKES_ALL), 'utf8')) as Project
  for (const setup of project.setups) for (const op of setup.operations) op.enabled = names.includes(op.name)
  await state().loadProjectFromFile(JSON.stringify(project))
  const setupId = state().project.setups[0].id
  for (const name of names) await state().computeOperationToolpath(setupId, opNow(name).op.id)
}

/** What the operations list and the card show for this operation. */
function shown(name: string) {
  const s = state()
  const { setup, op } = opNow(name)
  const miss = operationStockMiss(s.project, s.toolLibrary, setup.id, op)
  return {
    status: op.status,
    cuts: hasStockCut(op.toolpathMoves),
    note: miss === null ? null : stockMissText(miss),
    pill: operationState(op).pill,
    row: rowTone(op),
    console: s.consoleEvents.filter(e => e.source === 'toolpath' && e.entityRef?.id === op.id).map(e => e.message),
  }
}

describe('an operation cuts, or says in one line why it does not (rule 11)', () => {
  describe('after a Face that already took the stock down to their bottom', () => {
    beforeAll(() => generate(['Face', 'Pocket', 'Contour']), 300000)

    it('the Face cuts', () => {
      expect(shown('Face')).toMatchObject({ status: 'ready', cuts: true, note: null, row: 'ok' })
    })

    it.each(['Pocket', 'Contour'])('%s has nothing left to cut and says so on its row, its card and the console', (name) => {
      const op = shown(name)
      expect(op.status).toBe('ready')
      expect(op.cuts).toBe(false)
      expect(op.note).toBe('Cuts nothing: earlier operations already removed this material.')
      expect(op.pill.label).toBe('Nothing to cut')
      expect(op.pill.tone).toBe('warn')
      expect(op.row).toBe('warn')
      expect(op.console.filter(line => /nothing to cut/.test(line))).toHaveLength(1)
    })
  })

  describe('control: without the Face the same two operations cut', () => {
    beforeAll(() => generate(['Pocket', 'Contour']), 300000)

    it.each(['Pocket', 'Contour'])('%s cuts and shows nothing new', (name) => {
      const op = shown(name)
      expect(op).toMatchObject({ status: 'ready', cuts: true, note: null, row: 'ok' })
      expect(op.pill.label).toBe('Ready')
      expect(op.pill.tone).toBe('ok')
      expect(op.console.filter(line => /nothing to cut/.test(line))).toHaveLength(0)
    })
  })
})
