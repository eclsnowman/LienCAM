// @vitest-environment jsdom
import { useState } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it } from 'vitest'
import { NumberField } from '../../components/kit/inputs/NumberField'
import { NumericInput, OptionalNumericInput } from '../../components/ui/NumericInput'
import { DEFAULT_UNIT_PREFS, setUnitPrefsSource } from '../../lib/units'
import { ElementMap, FeatureDag, createModelSession } from '../../doc'
import { registerModelSession } from '../../doc/documentHolder'
import { useCamStore } from '../../store'
import { AnchoredValue } from '../../components/kit/actions/bars'
import { typedPosition } from '../../ui2/setup/moveBox'
import { resolveDimInput } from '../../lib/sketch/dimExpr'
import { AnchoredValueEntry } from '../../components/model3d/workbench/AnchoredValueEntry'
import { parseNumberEntry } from '../../lib/units/numberEntry'

it('accepts shop number entry through the shared fields, keeps display policy and creates a part parameter', async () => {
  // First-commit lazy imports are not subject to the DOM assertion's one-second deadline.
  await Promise.all([
    import('../../doc/documentHolder'), import('../../store'),
    import('../../lib/agent/registry'), import('../../lib/agent/model/parameterSet'),
  ])
  const session = createModelSession({ modelItemId: 'number-entry-part', dag: new FeatureDag(), map: new ElementMap() })
  const unregister = registerModelSession(session)
  const previousPart = useCamStore.getState().activeModelItemId
  useCamStore.setState({ activeModelItemId: session.modelItemId })
  let inch = false
  setUnitPrefsSource(() => ({ ...DEFAULT_UNIT_PREFS, length: inch ? 'inch' : 'mm' }))
  expect(parseNumberEntry('length', '2 1/8', { prefs: { ...DEFAULT_UNIT_PREFS, length: 'inch' } }))
    .toEqual({ ok: true, value: 53.975, parameter: undefined })
  function Fields() {
    const [depth, setDepth] = useState<number | null>(5)
    const [size, setSize] = useState(5)
    const [optional, setOptional] = useState<number | undefined>(5)
    return <>
      <NumberField ariaLabel="Depth" quantity="length" value={depth} onChange={setDepth} />
      <NumericInput ariaLabel="Size" value={size} onChange={setSize} units={inch ? 'inch' : 'mm'} />
      <OptionalNumericInput ariaLabel="Allowance" value={optional} onChange={setOptional} units={inch ? 'inch' : 'mm'} />
      <output data-testid="stored">{JSON.stringify([depth, size, optional])}</output>
    </>
  }
  try {
    const view = render(<Fields />)
    const enter = async (label: string, text: string) => {
      const input = screen.getByRole('textbox', { name: label }) as HTMLInputElement
      act(() => input.focus())
      fireEvent.change(input, { target: { value: text } })
      fireEvent.keyDown(input, { key: 'Enter' })
      act(() => input.blur())
      await act(async () => {})
      if (text.includes('=')) await waitFor(() => expect(input.value).not.toContain('='))
      return input
    }
    // One operator sequence across both shared primitives and the optional variant.
    for (const label of ['Depth', 'Size', 'Allowance']) {
      const fraction = await enter(label, '2 1/8')
      expect.soft(fraction.value).toBe(label === 'Depth' ? '2.13' : '2.125')
      const comma = await enter(label, '2,5')
      expect.soft(comma.value).toBe(label === 'Depth' ? '2.50' : '2.5')
      const assignment = await enter(label, 'W = 40')
      expect.soft(assignment.value).toBe(label === 'Depth' ? '40.00' : '40')
    }
    expect.soft(screen.getByTestId('stored').textContent).toBe('[40,40,40]')
    await waitFor(() => expect(session.params.valueOf('W')).toBe(40))
    inch = true
    view.rerender(<Fields />)
    for (const label of ['Depth', 'Size', 'Allowance']) await enter(label, '2 1/8')
    for (const value of JSON.parse(screen.getByTestId('stored').textContent!)) expect(value).toBeCloseTo(53.975, 9)
    expect((screen.getByRole('textbox', { name: 'Depth' }) as HTMLInputElement).value).toBe('2.125')
    await enter('Depth', 'W = 2,5')
    expect(session.params.valueOf('W')).toBe(63.5)
    expect((screen.getByRole('textbox', { name: 'Depth' }) as HTMLInputElement).value).toBe('2.500')
    expect(typedPosition({ x: 0, y: 0, z: 0 }, { x: '2 1/8', y: '2,5', z: 'W = 40' }))
      .toEqual({ x: 53.975, y: 63.5, z: 1016 })
    // The kit's in-view entry shares the same commit syntax, including a non-length quantity.
    let angle = 0
    render(<AnchoredValue anchor={{ x: 10, y: 10 }} value={0} quantity="angle" ariaLabel="In-view angle"
      onCommit={value => { angle = value }} onCancel={() => {}} />)
    await enter('In-view angle', '2 1/8')
    expect(angle).toBe(2.125)
    await enter('In-view angle', '2,5')
    expect(angle).toBe(2.5)
    const angleInput = screen.getByRole('textbox', { name: 'In-view angle' })
    fireEvent.change(angleInput, { target: { value: 'A = 40' } })
    fireEvent.keyDown(angleInput, { key: 'Enter' })
    await waitFor(() => expect(angle).toBe(40))
    expect(session.params.valueOf('A')).toBe(40)
    expect(resolveDimInput('2 1/8', false, 'inch')).toMatchObject({ ok: true, mm: 2.125 * 25.4 })
    expect(resolveDimInput('2,5', false, 'mm')).toEqual({ ok: true, mm: 2.5 })
    expect(resolveDimInput('2,5', true, 'mm')).toEqual({ ok: true, mm: 2.5 * Math.PI / 180 })
    const namedDimension = resolveDimInput('Width = 2 1/8', false, 'inch', () => ({ ok: false }))
    expect(namedDimension).toMatchObject({ ok: true, define: { name: 'Width', source: '2.125in' } })
    if (namedDimension.ok) expect(namedDimension.mm).toBeCloseTo(53.975, 9)
    // A controlled preview must receive the resolved scalar even when Apply reads the host's
    // preview state rather than the callback argument (the STL in-view tools do this).
    let applied = 0
    function PreviewField() {
      const [preview, setPreview] = useState('5')
      return <AnchoredValueEntry testId="number-entry-preview" title="Preview" valueLabel="Preview distance"
        currentValueLabel="Current" currentValueText="5" deltaLabel="Change" initialDraft="5" draftValue={preview}
        onDraftValueChange={setPreview} unitSuffix="mm" anchorWorldPoint={{ x: 0, y: 0, z: 0 }}
        projectToCanvas={() => ({ x: 200, y: 200 })} bounds={{ left: 0, top: 0, right: 500, bottom: 500 }}
        validate={raw => ({ ok: Number.isFinite(Number(raw)) })} onCancel={() => {}}
        onApply={async () => { applied = Number(preview); return undefined }} />
    }
    render(<PreviewField />)
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Preview distance mm' })).toBeTruthy())
    await enter('Preview distance mm', '2 1/8')
    expect(applied).toBe(2.125)
    await enter('Preview distance mm', '2,5')
    expect(applied).toBe(2.5)
    await enter('Preview distance mm', 'W = 40')
    expect(applied).toBe(40)



  } finally {
    cleanup()
    unregister()
    setUnitPrefsSource(null)
    useCamStore.setState({ activeModelItemId: previousPart })
  }
})
