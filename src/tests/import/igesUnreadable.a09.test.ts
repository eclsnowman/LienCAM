import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
// @vitest-environment jsdom
//
// WO-3400 (A-09): a damaged IGES file says so in one plain sentence.
//
// Before this order a truncated IGES reached the operator as the kernel's raw
// diagnostic ("KERNEL_OP_FAILED (op=importIges, ...)") and the picker's import
// rejected with nobody to catch it - an unhandled page error. Now the reader
// checks the file's end section before the kernel is asked, a kernel failure
// or an empty read gives the same plain reason, and the import route reports
// it on the console through the iges-import catalog and returns.
//
// Measured against: a truncated copy of a real IGES file (the WO-1824 fixture
// is the solid box-with-hole cut off 40% of the way through), and the same
// file whole, which still imports exactly as before.

import { readFileSync } from 'node:fs'
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'
import type { GeomClient } from '../../geom'
import type { Diag, IgesContent } from '../../geom/geom-service'

// Only the browser worker transport is substituted; the reader stays real.
vi.mock('../../geom', async () => {
  const actual = await vi.importActual<typeof import('../../geom')>('../../geom')
  return typedMock<typeof import('../../geom')>({ ...actual, createGeomService: actual.createLocalGeomService })
})

const { importIGES } = await import('../../lib/import/igesImporter')
const { importGeometryFile } = await import('../../lib/import/importGeometryFile')
const { pickAndImport } = await import('../../ui2/setup/importFile')
const { useCamStore } = await import('../../store')
const { applyLanguage } = await import('../../i18n')
const { default: en } = await import('../../i18n/locales/en/iges-import.wo3400')
const { default: de } = await import('../../i18n/locales/de/iges-import.wo3400')

const FIXTURES = 'src/tests/fixtures/WO-1824/fixtures'
const bytesOf = (name: string): ArrayBuffer => {
  const b = readFileSync(fixturePath(`${FIXTURES}/${name}`))
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
}
const asText = (b: ArrayBuffer) => new TextDecoder().decode(b)
const asBytes = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer

const REMEDY = 're-export it from the program that made it'
const failedLine = (name: string, reason: string) =>
  en.importFailed.replace('{{name}}', name).replace('{{reason}}', reason)

/** A geometry service that never touches the kernel: it answers importIges
 *  with whatever the test sets, so a read the kernel fails can be staged on a
 *  file whose structure is whole. */
function stagedService(answer: { bodies: number; diagnostics: Diag[] }) {
  const content: IgesContent = { solids: answer.bodies, shells: 0, faces: 0, wires: 0, edges: 0 }
  const importIges = vi.fn(async () => ({
    bodies: Array.from({ length: answer.bodies }, (_, i) => ({ handle: `h${i}` })),
    diagnostics: answer.diagnostics,
    content,
  }))
  const svc = {
    init: vi.fn(async () => {}),
    importIges,
    exportStep: vi.fn(async () => asBytes('ISO-10303-21;\nEND-ISO-10303-21;\n')),
    dispose: vi.fn(async () => {}),
    terminate: vi.fn(async () => {}),
  }
  return { svc: svc as unknown as GeomClient, importIges }
}

const importEvents = () => useCamStore.getState().consoleEvents.filter(e => e.source === 'import')

beforeEach(() => {
  act(() => { useCamStore.getState().newProject() })
  useCamStore.setState({ consoleEvents: [], consoleReadThroughId: 0 })
})
afterEach(async () => {
  cleanup()
  await applyLanguage('en')
})

describe('A-09 the IGES reader names a damaged file in plain words', () => {
  it('a truncated IGES is caught by its missing end section before the kernel is asked', async () => {
    const factory = vi.fn(() => stagedService({ bodies: 1, diagnostics: [] }).svc)
    const err = await importIGES(bytesOf('truncated.igs'), 'A09-1', factory)
      .then(() => new Error('expected a refusal, got a result'), (e: unknown) => e as Error)

    expect(err.message).toBe(en.endMissing)
    expect(err.message).not.toMatch(/KERNEL_OP_FAILED|op=/)
    expect(factory).not.toHaveBeenCalled()
  })

  it('a kernel that throws on a structurally whole file gives the same plain reason, not its code', async () => {
    const staged = stagedService({
      bodies: 0,
      diagnostics: [{ code: 'KERNEL_OP_FAILED', severity: 'error', params: { op: 'importIges', message: 'Standard_Failure' } }],
    })
    const err = await importIGES(bytesOf('box-with-hole.solid.igs'), 'A09-2', () => staged.svc)
      .then(() => new Error('expected a refusal, got a result'), (e: unknown) => e as Error)

    expect(staged.importIges).toHaveBeenCalledTimes(1)
    expect(err.message).toBe(en.noShapes)
    expect(err.message).not.toMatch(/KERNEL_OP_FAILED|Standard_Failure|op=/)
  })

  it('an empty read gives the same plain reason', async () => {
    const staged = stagedService({ bodies: 0, diagnostics: [] })
    const err = await importIGES(bytesOf('box-with-hole.solid.igs'), 'A09-3', () => staged.svc)
      .then(() => new Error('expected a refusal, got a result'), (e: unknown) => e as Error)
    expect(err.message).toBe(en.noShapes)
  })

  it('a whole file still reaches the kernel with Windows line ends and trailing padding', async () => {
    const crlf = asText(bytesOf('box-with-hole.solid.igs')).replace(/\r?\n/g, '\r\n') + '\r\n\r\n\u001a\u0000'
    const staged = stagedService({ bodies: 1, diagnostics: [] })
    const result = await importIGES(asBytes(crlf), 'A09-4', () => staged.svc)
    expect(staged.importIges).toHaveBeenCalledTimes(1)
    expect(result.label).toBe('1 solid')
  })
})

describe('A-09 the import route reports a damaged IGES and returns', () => {
  it('a truncated IGES gives one plain console sentence and no rejection (no page error)', async () => {
    const importBrepGeometry = vi.fn(async (_file: File) => {})
    const addGeometry = vi.fn()
    await expect(importGeometryFile(
      new File([bytesOf('truncated.igs')], 'bracket.igs'),
      { importBrepGeometry, addGeometry },
    )).resolves.toBeUndefined()

    const events = importEvents()
    expect(events).toHaveLength(1)
    expect(events[0].severity).toBe('error')
    expect(events[0].message).toBe(failedLine('bracket.igs', en.endMissing))
    expect(events[0].message).toContain(REMEDY)
    expect(events[0].message).not.toMatch(/KERNEL_OP_FAILED|op=/)
    expect(importBrepGeometry).not.toHaveBeenCalled()
    expect(addGeometry).not.toHaveBeenCalled()
  })

  it('the sentence follows the interface language', async () => {
    await applyLanguage('de')
    await importGeometryFile(
      new File([bytesOf('truncated.igs')], 'bracket.iges'),
      { importBrepGeometry: vi.fn(async () => {}), addGeometry: vi.fn() },
    )
    const { importFailed, endMissing } = de
    if (!importFailed || !endMissing) throw new Error('German iges-import catalog is missing its words')
    expect(importEvents()[0].message).toBe(
      importFailed.replace('{{name}}', 'bracket.iges').replace('{{reason}}', endMissing),
    )
  })

  it('the Import picker reports it without an unhandled rejection', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => { unhandled.push(reason) }
    process.on('unhandledRejection', onUnhandled)
    try {
      let input!: HTMLInputElement
      const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function(this: HTMLInputElement) { input = this })
      pickAndImport('part')
      click.mockRestore()
      expect(input.accept).toContain('.iges')
      Object.defineProperty(input, 'files', {
        value: [new File([bytesOf('truncated.igs')], 'bracket.igs')], configurable: true,
      })
      await act(async () => { fireEvent.change(input) })
      await waitFor(() => expect(importEvents()).toHaveLength(1))
      // Let any rejection the handler left behind surface before judging.
      await new Promise(resolve => setTimeout(resolve, 20))
      expect(importEvents()[0].message).toBe(failedLine('bracket.igs', en.endMissing))
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })

  it('the same file whole still imports exactly as before', async () => {
    const importBrepGeometry = vi.fn(async (_file: File) => {})
    await importGeometryFile(
      new File([bytesOf('box-with-hole.solid.igs')], 'bracket.igs'),
      { importBrepGeometry, addGeometry: vi.fn() },
    )
    expect(importBrepGeometry).toHaveBeenCalledTimes(1)
    expect(asText(await importBrepGeometry.mock.calls[0][0].arrayBuffer())).toMatch(/^ISO-10303-21/)
    const events = importEvents()
    expect(events.map(e => e.severity)).not.toContain('error')
    expect(events.some(e => e.message === 'Imported "bracket" (IGES -- 1 solid)')).toBe(true)
  }, 60_000)
})
