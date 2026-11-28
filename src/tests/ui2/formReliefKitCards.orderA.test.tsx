// @vitest-environment jsdom
//
// Order A (the owner's tryout of ui/m2, 11-03): in the New UI the Form and Relief settings live in the
// Properties card as ONE kit card (spec v1.1): sections with a caption and a summary, a row is a
// label and one control with the unit inside the field, no bare X/Y/Z inputs, no trailing unit
// words, no slider without its readout. The old page keeps its docked palettes.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { InModeCard } from '../../components/model3d/runtime/modeSlot'
import { FormPanel } from '../../components/model3d/form/FormPanel'
import { ReliefPanel } from '../../components/model3d/relief/ReliefPanel'
import { useFormStore } from '../../form/formStore'
import { useReliefStore } from '../../components/model3d/relief/reliefStore'
import { defaultSettings, type FaceFrame } from '../../relief/reliefHeights'
import type { Picture } from '../../relief/picture'
import { resolveMessage } from '../../notices'
import type { FormSession } from '../../components/model3d/form/useFormSession'
import type { ReliefSession } from '../../components/model3d/relief/useReliefSession'

afterEach(() => { cleanup(); useReliefStore.setState({ settings: null, picture: null, image: null, target: null }) })

/** The spec v1.1 anatomy, checked on one card. */
function expectKitAnatomy(card: HTMLElement) {
  expect(card.getAttribute('data-kit')).toBe('Card')
  const sections = card.querySelectorAll('.kit-section')
  expect(sections.length).toBeGreaterThanOrEqual(4)
  for (const sec of sections) expect(sec.querySelector('.kit-section-summary')?.textContent, sec.textContent ?? '').toBeTruthy()
  for (const row of card.querySelectorAll('.kit-proprow')) {
    const value = row.querySelector('.kit-proprow-value')!
    const controls = value.querySelectorAll(':scope > [data-kit]')
    // one control a row (the rotate row's Apply sits beside its angle, the action of that field)
    expect(controls.length, row.textContent ?? '').toBeGreaterThanOrEqual(1)
    expect(controls.length, row.textContent ?? '').toBeLessThanOrEqual(2)
    // a label never cut by the help glyph: the label column has its own text
    expect(row.querySelector('.kit-proprow-label')?.textContent?.trim(), row.outerHTML.slice(0, 200)).toBeTruthy()
  }
  // no raw number inputs or raw selects, no trailing unit words, every range has its readout
  expect(card.querySelector('input[type="number"], select:not(.kit-select select), .form-seg-label, .relief-unit')).toBeNull()
  // review: no slider with a fixed-decimal readout; every number is a field
  expect(card.querySelector('input[type="range"]')).toBeNull()
  // review: numbers show trimmed, as the old palettes did (fixed decimals are for DROs only)
  for (const input of card.querySelectorAll<HTMLInputElement>('.kit-number input')) expect(input.value, input.getAttribute('aria-label') ?? '').not.toMatch(/\.\d*0$/)
  // every word resolves from the catalogue (no raw key shows)
  expect(card.outerHTML).not.toMatch(/(Form|Relief)(Card|Panel)\.[a-zA-Z]/)
  // the footer is Cancel and the one primary
  expect(card.querySelector('.kit-card-cancel')).toBeTruthy()
  expect(card.querySelector('.kit-card-primary')).toBeTruthy()
}

describe('Order A: Form settings as one kit card', () => {
  it('draws sections and kit rows in the card, and the old page keeps its docked palette', () => {
    useFormStore.getState().setStarterSegments('box', { x: 2, y: 3, z: 4 })
    // Rotate's rows too: the axis, the centre axis as one Segmented, the angle with its Apply
    useFormStore.setState({ transformMode: 'rotate' })
    const session = { cancel: vi.fn(), finish: vi.fn() } as unknown as FormSession
    render(<InModeCard><FormPanel session={session} /></InModeCard>)
    const card = screen.getByTestId('form-palette-shell')
    expectKitAnatomy(card)
    // a segment count per row, each named (no bare X / Y / Z inputs)
    for (const axis of ['X', 'Y', 'Z']) expect(within(card).getByRole('textbox', { name: `${axis} segments` })).toBeTruthy()
    expect(within(card).getByText('Box · 2 × 3 × 4')).toBeTruthy()
    expect(within(card).getByRole('radiogroup', { name: 'Centre rotation axis' })).toBeTruthy()
    expect(screen.getByTestId('form-rotation-apply').getAttribute('aria-disabled')).toBe('true')
    // the unit is inside the field
    expect(within(screen.getByTestId('form-profile-height')).getByText('mm')).toBeTruthy()
    // review: 20 not 20.00, and Loop at reads 0.5 (not 50.00 %)
    act(() => { useFormStore.getState().setProfileHeight(20); useFormStore.getState().setLoopPosition(0.5) })
    expect(within(screen.getByTestId('form-profile-height')).getByRole<HTMLInputElement>('textbox').value).toBe('20')
    expect(within(screen.getByTestId('form-loop-position')).getByRole<HTMLInputElement>('textbox').value).toBe('0.5')
    fireEvent.click(within(card).getByRole('button', { name: 'Finish Form' }))
    expect(session.finish).toHaveBeenCalledTimes(1)
    fireEvent.click(within(card).getByRole('button', { name: 'Cancel' }))
    expect(session.cancel).toHaveBeenCalledTimes(1)
    cleanup()
    // outside the card (the old page): the docked palette, unchanged
    render(<FormPanel session={session} />)
    expect(screen.getByTestId('form-palette-shell').getAttribute('data-kit')).toBeNull()
    expect(screen.getByTestId('form-finish')).toBeTruthy()
  })
})

describe('Order A: Relief settings as one kit card', () => {
  const session = { cancel: vi.fn(), apply: vi.fn(), openFile: vi.fn(), fileInputRef: { current: null }, settled: () => null } as unknown as ReliefSession

  it('Apply names what blocks it until a picture and a face are chosen (rule 11)', () => {
    render(<InModeCard><ReliefPanel session={session} /></InModeCard>)
    const card = screen.getByTestId('relief-palette-shell')
    expect(card.getAttribute('data-kit')).toBe('Card')
    const apply = within(card).getByRole('button', { name: 'Finish Relief' })
    expect(apply.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(apply)
    expect(session.apply).not.toHaveBeenCalled()
    // the reasons the tooltip shows are real catalogue lines that say what to do
    expect(resolveMessage('sketch-and-model-workbench:ReliefCard.needPicture')).toBe('No picture yet; open an image first.')
    expect(resolveMessage('sketch-and-model-workbench:ReliefCard.needFace')).toBe('No face yet; click a flat face on the part.')
    expect(resolveMessage('sketch-and-model-workbench:FormCard.selectToRotate')).toBe('Nothing is selected; click a point, edge or face to rotate.')
  })

  it('draws sections and kit rows once a picture sits on a face', () => {
    const picture: Picture = { cols: 4, rows: 4, grey: new Float32Array(16).fill(0.5), bitDepth: 8 }
    const face: FaceFrame = { centre: { x: 0, y: 0, z: 0 }, xDir: { x: 1, y: 0, z: 0 }, yDir: { x: 0, y: 1, z: 0 }, normal: { x: 0, y: 0, z: 1 }, widthMm: 20, heightMm: 20 }
    useReliefStore.setState({
      picture, image: { dataUrl: '', fileName: 'p.png', cols: 4, rows: 4, bitDepth: 8 },
      settings: defaultSettings(picture, face, null),
      target: { ownerId: 'b', faceId: 'f', face, bodyName: 'Plate' },
    })
    render(<InModeCard><ReliefPanel session={session} /></InModeCard>)
    const card = screen.getByTestId('relief-palette-shell')
    expectKitAnatomy(card)
    // Size and Move are a row each (no bare X / Y pairs)
    for (const name of ['Relief width', 'Relief height', 'Relief move X', 'Relief move Y']) expect(within(card).getByRole('textbox', { name })).toBeTruthy()
    // three styles in one Segmented; the map's five views in one Select
    expect(within(screen.getByTestId('relief-style')).getAllByRole('radio').length).toBe(3)
    expect(within(card).getByRole('combobox', { name: 'Map view' })).toBeTruthy()
    fireEvent.click(within(card).getByRole('button', { name: 'Finish Relief' }))
    expect(session.apply).toHaveBeenCalledTimes(1)
  })
})
