// @vitest-environment jsdom
//
// Layout sweep follow-up (11-04): Design's Section card (the Inspect card's Section tool) drew the old
// toolbar: a bare checkbox, X/Y/Z buttons, a second bare checkbox and an unlabelled slider with no
// value. In the New UI it is kit controls now, laid out as the Show card's section view is: a toggle,
// then Axis, Position (with its value), Flip side, Drag plane and Clear while it is on.
// Evidence: src/tests/evidence/layout-sweep-section-kit/.
import { useState, type ReactElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { WorkbenchInspectBody } from '../../components/model3d/workbench/chrome/WorkbenchInspectBody'
import type { SectionAxis, SectionController, SectionState } from '../../components/model3d/section'

afterEach(cleanup)

const START: SectionState = { axis: 'z', pos: null, flip: false, enabled: false, dragEnabled: false, range: { min: 0, max: 8 } }

function Host({ canDrag = true }: { canDrag?: boolean }): ReactElement {
  const [state, setState] = useState(START)
  const section: SectionController = {
    state,
    setAxis: (axis: SectionAxis) => setState(s => ({ ...s, axis })),
    setPos: (pos: number) => setState(s => ({ ...s, pos })),
    setFlip: (flip: boolean) => setState(s => ({ ...s, flip })),
    setEnabled: (enabled: boolean) => setState(s => ({ ...s, enabled })),
    setDragEnabled: (dragEnabled: boolean) => setState(s => ({ ...s, dragEnabled })),
    reset: () => setState(START),
    expandRangeFor: () => {},
  }
  const w = {
    section, runtimeState: {}, currentLiveBodyIds: canDrag ? ['b1'] : [], anyPickModeArmed: false, activeUi4Tool: 'none',
    workbenchText: (k: string) => k,
  } as unknown as Parameters<typeof WorkbenchInspectBody>[0]['w']
  return <WorkbenchInspectBody w={w} tool="section" />
}

const body = () => screen.getByTestId('model-inspect-section')

describe('Design Section card, kit controls', () => {
  it('draws no bare checkbox or slider: a kit toggle first, the rest once it is on', () => {
    render(<Host />)
    const bare = () => [...body().querySelectorAll('input')].filter(i => i.closest('[data-kit]') === null)
    expect(bare()).toEqual([])
    expect(body().querySelector('[data-kit="Toggle"]')?.textContent).toBe('Section view')
    expect(body().querySelector('[data-kit="Slider"]')).toBeNull()

    act(() => { fireEvent.click(within(body()).getByRole('checkbox', { name: 'Section view' })) })
    expect(bare()).toEqual([])
    const labels = [...body().querySelectorAll('.kit-proprow-label, .kit-proprow-labeltext')].map(l => l.textContent)
    expect(labels).toEqual(expect.arrayContaining(['Axis', 'Position']))
    expect(within(body()).getByRole('radio', { name: 'Z' }).getAttribute('aria-checked')).toBe('true')
    // the slider shows its value (it had none)
    expect(body().querySelector('[data-kit="Slider"] .kit-readout')?.textContent).toMatch(/8/)
    expect(within(body()).getByRole('checkbox', { name: 'Flip side' })).toBeTruthy()
  })

  it('the controls drive the section: axis, flip, drag, clear', () => {
    render(<Host />)
    act(() => { fireEvent.click(within(body()).getByRole('checkbox', { name: 'Section view' })) })
    act(() => { fireEvent.click(within(body()).getByRole('radio', { name: 'X' })) })
    expect(within(body()).getByRole('radio', { name: 'X' }).getAttribute('aria-checked')).toBe('true')
    act(() => { fireEvent.click(within(body()).getByRole('checkbox', { name: 'Flip side' })) })
    expect((within(body()).getByRole('checkbox', { name: 'Flip side' }) as HTMLInputElement).checked).toBe(true)
    const drag = within(body()).getByRole('button', { name: 'Drag plane' })
    act(() => { fireEvent.click(drag) })
    expect(within(body()).getByRole('button', { name: 'Drag plane' }).getAttribute('aria-pressed')).toBe('true')
    // capture review: Clear is the same bordered kit button as Drag plane, not bare text
    expect(within(body()).getByRole('button', { name: 'Clear' }).getAttribute('data-form')).toBe('text')
    expect(within(body()).getByRole('button', { name: 'Drag plane' }).getAttribute('data-form')).toBe('text')
    act(() => { fireEvent.click(within(body()).getByRole('button', { name: 'Clear' })) })
    expect(body().querySelector('[data-kit="Slider"]')).toBeNull()
  })

  it('Drag plane says why it is off when there is no body to cut', () => {
    render(<Host canDrag={false} />)
    act(() => { fireEvent.click(within(body()).getByRole('checkbox', { name: 'Section view' })) })
    const drag = within(body()).getByRole('button', { name: /Drag plane/ })
    expect(drag.getAttribute('aria-disabled')).toBe('true')
    expect(body().textContent).toContain('Needs a body, and no other pick running')
  })
})
