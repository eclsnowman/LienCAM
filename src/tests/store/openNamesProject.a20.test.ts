// @vitest-environment jsdom
//
// Workflow review A-20: File > Open two-setup.camproject showed "Untitled Project" and the
// machine changed with no word. A file still saved under the new-project default name now
// opens under its file name, and the console says when opening switched the machine.
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() { return mem.size },
    clear: () => mem.clear(),
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    key: (i: number) => Array.from(mem.keys())[i] ?? null,
    removeItem: (k: string) => { mem.delete(k) },
    setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  } satisfies Storage,
})

vi.mock('../../store', async (original) => typedMock<typeof import('../../store')>({
  ...(await original<typeof import('../../store')>()),
  askBeforeReplacingProject: async () => true,
}))

const { useCamStore } = await import('../../store')
const { namedAfterFile, openProjectText } = await import('../../lib/projectOpen/actions')

const SAMPLE = readFileSync('Sample Parts/D-Shape Contour.camproject', 'utf8')
const UNTITLED = useCamStore.getInitialState().project.name
const withFields = (fields: Record<string, unknown>) => JSON.stringify({ ...JSON.parse(SAMPLE), ...fields })

beforeEach(() => useCamStore.setState({ consoleEvents: [], consoleReadThroughId: 0 }))

describe('A-20: namedAfterFile', () => {
  it('names a default-named project after its file', () => {
    expect(JSON.parse(namedAfterFile(withFields({ name: UNTITLED }), 'C:\\jobs\\two-setup.camproject')).name).toBe('two-setup')
    expect(JSON.parse(namedAfterFile(withFields({ name: '' }), '/home/me/bracket.camproject')).name).toBe('bracket')
  })
  it('passes a named project, or a call with no file name, through byte for byte', () => {
    const named = withFields({ name: 'Bracket rev B' })
    expect(namedAfterFile(named, 'two-setup.camproject')).toBe(named)
    const untitled = withFields({ name: UNTITLED })
    expect(namedAfterFile(untitled)).toBe(untitled)
    expect(namedAfterFile('not json', 'x.camproject')).toBe('not json')
  })
})

describe('A-20: File > Open', () => {
  it('opens under the file name and says the machine switched', async () => {
    const before = useCamStore.getState().project.machine
    const machine = { ...JSON.parse(SAMPLE).machine, id: 'machine-a20', name: 'LienCNC V2' }
    expect(before.name).not.toBe('LienCNC V2')
    await openProjectText(withFields({ name: UNTITLED, machine }), undefined)
      .catch(() => undefined) // no path: the name stays the file's own
    useCamStore.setState({ consoleEvents: [] })
    const second = { ...machine, id: 'machine-a20-b', name: 'Shop mill' }
    await openProjectText(withFields({ name: UNTITLED, machine: second }), '/jobs/two-setup.camproject')
    const state = useCamStore.getState()
    expect(state.project.name).toBe('two-setup')
    expect(state.consoleEvents.map(e => e.message)).toContain('Machine switched to Shop mill')
  })
  it('says nothing about the machine when it did not change', async () => {
    const machine = useCamStore.getState().project.machine
    await openProjectText(withFields({ name: 'Kept name', machine }), '/jobs/kept.camproject')
    const state = useCamStore.getState()
    expect(state.project.name).toBe('Kept name')
    expect(state.consoleEvents.some(e => /Machine switched/.test(e.message))).toBe(false)
  })
})
