// @vitest-environment jsdom
// W4 (workflow plan, "MCP: build it on the same steps"): every workflow command also takes
// explicit ids or a file, and the current selection is only the default. This runs the whole
// path with no screen and nothing selected, through the app's own command registry (the one the
// ribbon presses): new project > import a DXF > new setup > link the part > new operation >
// generate > post > send to Control. Generation is the real toolpathWorker, in process (the
// WO-3305 wire); the post is the real post with the machine's own controller.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkerRequestMsg, WorkerResponseMsg } from '../../lib/cam/types'
import type { CommandContext, CommandId } from '../../commands/types'
import type { ImportedGeometry, Tool } from '../../types'
import { typedMock } from '../support/typedMock'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return memory.size }, key: (i: number) => [...memory.keys()][i] ?? null,
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, String(v)),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const saved = vi.hoisted(() => [] as Array<{ filename: string; contents: string }>)
vi.mock('../../lib/saveFile', async importOriginal => typedMock<typeof import('../../lib/saveFile')>({
  ...await importOriginal<typeof import('../../lib/saveFile')>(),
  saveFile: vi.fn(async (filename: string, contents: string | Blob) => {
    saved.push({ filename, contents: typeof contents === 'string' ? contents : await contents.text() })
    return filename
  }),
}))

const { useCamStore } = await import('../../store')
const { newProject } = await import('../../ui2/home/homeModel')
const { workspaceRegistry } = await import('../../ui2/registry/default')
const { takeSetupForControl } = await import('../../components/machine/setupForControl')
const { workspaceIdFor } = await import('../../ui2/shell/workspaces')
const { ensureClipperReady } = await import('../../lib/cam/face2d/clipperOffset')

const commands = workspaceRegistry.commandRegistry
const store = () => useCamStore.getState()
/** One command, the way a caller with no screen runs it: ids, no selection. */
const run = (id: CommandId, targets: Record<string, unknown> = {}) =>
  commands.run(id, { workspace: 'setup', ...targets } as CommandContext)

// a 60 x 30 plate with a 20 x 10 window, as a DXF file
function plateDxf(): File {
  const rect = (x0: number, y0: number, x1: number, y1: number) => [
    '0', 'LWPOLYLINE', '8', 'Cut', '90', '4', '70', '1',
    ...[[x0, y0], [x1, y0], [x1, y1], [x0, y1]].flatMap(([x, y]) => ['10', `${x}`, '20', `${y}`]),
  ]
  const text = ['0', 'SECTION', '2', 'ENTITIES', ...rect(0, 0, 60, 30), ...rect(20, 10, 40, 20), '0', 'ENDSEC', '0', 'EOF'].join('\n') + '\n'
  return new File([text], 'plate.dxf', { type: 'application/dxf' })
}

const mill = {
  id: 'w4-mill', name: '6 mm end mill', type: 'flat_end_mill', diameter: 6, fluteLength: 30, shankDiameter: 6,
  overallLength: 80, lengthBelowHolder: 40, numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
  feedsAndSpeeds: { default: { rpm: 10000, feedRate: 1000, plungeRate: 300, depthOfCut: 2, stepover: 1.5 } },
} as unknown as Tool

// ── the worker wire: real toolpathWorker.ts, in process ─────────────────────
let activeShim: { onmessage: ((e: { data: WorkerResponseMsg }) => void) | null } | null = null
let workerSelf: { onmessage: ((e: { data: WorkerRequestMsg }) => Promise<void>) | null }

beforeAll(async () => {
  ;(globalThis as { self?: unknown }).self = {
    postMessage: (m: WorkerResponseMsg) => { activeShim?.onmessage?.({ data: m }) },
    onmessage: null,
    location: window.location,
  }
  await import('../../lib/cam/toolpathWorker')
  workerSelf = (globalThis as unknown as { self: typeof workerSelf }).self
  await ensureClipperReady()
}, 120_000)

afterAll(() => { delete (globalThis as { self?: unknown }).self })

beforeEach(() => {
  saved.length = 0
  activeShim = null
  vi.stubGlobal('Worker', class {
    onmessage: ((e: { data: WorkerResponseMsg }) => void) | null = null
    onerror: ((e: unknown) => void) | null = null
    postMessage(data: WorkerRequestMsg): void {
      // eslint-disable-next-line @typescript-eslint/no-this-alias -- the worker reply goes to this instance
      activeShim = this
      void workerSelf.onmessage!({ data })
    }
    terminate(): void { /* no thread */ }
  })
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** The import may ask which stock the part goes in (several stocks); the first is the answer. */
async function settleImport(done: Promise<unknown>): Promise<void> {
  for (let i = 0; i < 200 && !store().importStockChoice; i++) {
    const finished = await Promise.race([done.then(() => true), new Promise(r => setTimeout(() => r(false), 0))])
    if (finished) return
  }
  const choice = store().importStockChoice
  if (choice) store().resolveImportStockChoice({ kind: 'stock', stockId: (store().project.stocks ?? [])[0]!.id })
  await done
}

const outline = (g: ImportedGeometry) =>
  [...(g.loops ?? [])].filter(l => l.closed).sort((a, b) => b.area - a.area)[0].id

describe('W4: the workflow runs headless through explicit targets', () => {
  it('new project > import > setup > link > operation > generate > post > send, with nothing selected', async () => {
    await newProject()
    useCamStore.setState(s => ({ toolLibrary: [mill], project: { ...s.project, machine: { ...s.project.machine, controller: 'grbl' } } }))
    expect(store().project.setups).toHaveLength(0)

    // Import: the named file, no picker
    await settleImport(run('setup.import', { file: plateDxf() }))
    const part = store().project.geometry.find(g => g.filename === 'plate.dxf' || g.name.startsWith('plate'))
    expect(part, 'the DXF is a part of the project').toBeDefined()

    // New setup: no card; the named parts go in it
    expect(await run('setup.newSetup', { name: 'Setup A', partIds: [part!.id] })).toEqual({ ran: true })
    const setup = store().project.setups.find(s => s.name === 'Setup A')
    expect(setup, 'the setup the card would make').toBeDefined()
    expect(setup!.partLinks?.map(l => l.partId)).toEqual([part!.id])
    expect(store().activeModal).toBeNull()

    // Link part with explicit ids: the part is already linked, so it says so (the press's reason)
    store().setSelectedGeometry(null)
    const again = await run('setup.linkPart', { setupId: setup!.id, partId: part!.id })
    expect(again.ran).toBe(false)

    // New operation: type, tool, part and loop named; no card left open, no window opened
    store().setActiveOperation(null)
    const before = setup!.operations.length
    expect(await run('toolpath.newOperation', { setupId: setup!.id, opType: 'contour_2d', toolId: mill.id, partId: part!.id, loopIds: [outline(part!)] }))
      .toEqual({ ran: true })
    const ops = store().project.setups.find(s => s.id === setup!.id)!.operations
    expect(ops).toHaveLength(before + 1)
    const op = ops.at(-1)!
    expect(op.type).toBe('contour_2d')
    expect(op.toolId).toBe(mill.id)
    expect(store().activeModal).toBeNull()

    // Generate all for that setup, and wait for it
    expect(await run('toolpath.generateAll', { setupIds: [setup!.id] })).toEqual({ ran: true })
    const generated = store().project.setups.find(s => s.id === setup!.id)!.operations.find(o => o.id === op.id)!
    expect(generated.status, generated.errorMessage).toBe('ready')
    expect(generated.toolpathMoves?.length ?? 0).toBeGreaterThan(0)

    // Generate one named operation
    store().setActiveOperation(null)
    expect(await run('toolpath.generate', { setupId: setup!.id, operationId: op.id })).toEqual({ ran: true })

    // Post: the setup as its own program, with the machine's controller, saved
    expect(await run('post.export', { setupId: setup!.id })).toEqual({ ran: true })
    expect(saved).toHaveLength(1)
    expect(saved[0].filename).toBe('Setup A.gcode')
    expect(saved[0].contents).toMatch(/\nG0?1 /)

    // Send to Control: Control is handed that setup and opens
    expect(await run('post.sendToControl', { setupId: setup!.id })).toEqual({ ran: true })
    expect(takeSetupForControl()).toBe(setup!.id)
    expect(workspaceIdFor(store().workspace, store().viewer.mode)).toBe('control')
  }, 120_000)

  it('an id that names nothing is the caller\'s mistake: it throws and changes nothing', async () => {
    store().newProject()
    const project = store().project
    await expect(run('setup.linkPart', { setupId: 'no-such-setup', partId: 'x' })).rejects.toThrow(/no setup with id no-such-setup/)
    await expect(run('toolpath.generateAll', { setupIds: ['no-such-setup'] })).rejects.toThrow(/no setup/)
    await expect(run('post.sendToControl', { setupId: 'no-such-setup' })).rejects.toThrow(/no setup/)
    expect(store().project).toBe(project)
  })

  it('a press with no targets still acts on the selection: New setup opens the card', async () => {
    store().newProject()
    expect(await run('setup.newSetup')).toEqual({ ran: true })
    expect(store().activeModal).toBe('new-setup')
    store().closeModal()
  })
})
