// @vitest-environment jsdom
//
// Workflow review A-23 (rank 59): File > Import into a sketch jumped to Design, made an empty Part N
// with a sketch, then showed a card with Choose file. Each run made a new part, even when cancelled.
// Now the file picker opens first, and the part is made only once a file is chosen.
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
vi.stubGlobal('Worker', class { onmessage = null; onerror = null; postMessage() {} terminate() {} })
const { useCamStore } = await import('../../store')
const cards = await import('../../ui2/sketch-import/cards')

/** Catch the picker the command opens instead of letting jsdom ignore its click. */
function catchPicker(): { input: () => HTMLInputElement | undefined } {
  let input: HTMLInputElement | undefined
  vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) { if (this.type === 'file') input = this })
  return { input: () => input }
}
const parts = () => useCamStore.getState().project.geometry.length

afterEach(() => {
  vi.restoreAllMocks()
  const s = useCamStore.getState()
  if (s.activeModal !== null) s.closeModal()
  if (s.activeSketch !== null) s.cancelActiveSketch()
})

describe('A-23: Import into a sketch opens the file picker first', () => {
  it('the picker opens and nothing is made until a file is chosen; cancelling makes nothing', () => {
    const picker = catchPicker()
    const before = parts()
    cards.openImportFromAnywhere()
    // before: no picker; an empty part and its sketch were made at once
    expect(picker.input(), 'a file picker').toBeDefined()
    expect(picker.input()!.accept).toBe(cards.SKETCH_IMPORT_ACCEPT)
    expect(parts()).toBe(before)
    expect(useCamStore.getState().activeSketch).toBeNull()
    expect(useCamStore.getState().activeModal).toBeNull()
  })

  it('a chosen file makes the part, opens its sketch with the Import card, and the card gets the file', () => {
    const picker = catchPicker()
    const before = parts()
    cards.openImportFromAnywhere()
    const file = new File(['0\nEOF\n'], 'plate.dxf')
    // before: no picker, so no file could be chosen first
    expect(picker.input(), 'a file picker').toBeDefined()
    const input = picker.input()!
    Object.defineProperty(input, 'files', { value: [file] })
    input.dispatchEvent(new Event('change'))
    expect(parts()).toBe(before + 1)
    expect(useCamStore.getState().activeSketch).not.toBeNull()
    expect(useCamStore.getState().activeModal).toBe(cards.CARD_MODAL_IDS.import)
    expect(cards.takePendingImport()).toBe(file)
    expect(cards.takePendingImport()).toBeNull()
  })
})

describe('A-23: a blank sketch reads Empty, not Not solved', () => {
  it('nothing drawn (or only construction and projected references) is empty; one drawn line is not', async () => {
    const profiles: Record<string, unknown> = await import('../../ui2/sketch/profiles')
    const isEmpty = profiles.isEmptySketch as ((s: { entities: Array<{ construction: boolean; provenance?: string }> } | null) => boolean) | undefined
    // before: no such check, a blank sketch said "Not solved"
    expect(isEmpty, 'an empty-sketch check').toBeTypeOf('function')
    expect(isEmpty!({ entities: [] })).toBe(true)
    expect(isEmpty!({ entities: [{ construction: true }, { construction: false, provenance: 'projected' }] })).toBe(true)
    expect(isEmpty!({ entities: [{ construction: false }] })).toBe(false)
    expect(isEmpty!(null)).toBe(false)
    const { resolveMessage } = await import('../../notices')
    expect(resolveMessage('ui2-sketch.wo3299:emptyChip' as never)).toBe('Empty')
  })
})
