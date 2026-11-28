// @vitest-environment jsdom
//
// Layout sweep of the Setup and Design cards (11-04, 3840 Auto and 1920, dark). The findings that were
// UI-only, fixed here (evidence: src/tests/evidence/layout-sweep-setup-design/):
//   1. Design's Inspect card (Measure, Mass, Parameters) drew its panel flush against the card's edges:
//      the card body has no padding (feature cards bring kit Sections) and the Inspect slot added none.
//   2. Parameters said "Parameters" twice (card title, then the table's own heading), and its add row
//      cut the expression hint off ("expression, e.g. 2*base+5 or 1(") in the narrow card.
//   3. Measure's Clear and Setup's Move stock were pinned to the far edge of the row, away from the
//      buttons they go with (the proximity rule; worst at 3840).
//   4. Setup's holding Notes cut a long note off after three lines while the card had room below it.
// jsdom does no layout, so the CSS fixes are read from the sheets; the captures prove the look.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { ParametersTable } from '../../components/model3d/params/ParametersTable'
import { MeasurePanel } from '../../components/model3d/measure/MeasurePanel'
import type { ParameterTable } from '../../doc'
import type { MeasureSessionState } from '../../components/model3d/measure/useMeasureSession'

afterEach(cleanup)

const css = (file: string) => readFileSync(path.resolve(file), 'utf8')
const rule = (sheet: string, selector: string): string => {
  const at = sheet.indexOf(`${selector} {`)
  expect(at, `${selector} has a rule`).toBeGreaterThanOrEqual(0)
  return sheet.slice(at, sheet.indexOf('}', at))
}

const emptyTable = {
  names: () => [],
  expressionOf: () => undefined,
  statusOf: () => 'ok',
  diagnosticsOf: () => [],
  valueOf: () => undefined,
  setExpression: async () => ({ ok: true }),
} as unknown as ParameterTable

describe('layout sweep, Design Inspect card', () => {
  it('pads the Inspect slot off the card edges', () => {
    expect(rule(css('src/ui2/model/model.css'), '.ui2-model-inspect-slot')).toMatch(/padding:\s*var\(--sp\d\)/)
  })

  it('Parameters in the card: no second heading, a short hint with the full one as its name, a row that wraps', () => {
    render(<ParametersTable heading={false} paramTable={emptyTable} version={0} onChanged={() => {}} onDeleteParameter={() => undefined} />)
    expect(screen.queryByText('Parameters')).toBeNull()
    const expr = screen.getByTestId('param-new-expression') as HTMLInputElement
    expect(expr.placeholder).toBe('e.g. 2*base+5')
    // the full hint is its accessible name (a title tooltip would add UI debt, WO-3275)
    expect(expr.getAttribute('aria-label')).toBe('expression, e.g. 2*base+5 or 10mm')
    expect(expr.style.minWidth).not.toBe('0px')
    expect((expr.parentElement as HTMLElement).style.flexWrap).toBe('wrap')
  })

  it('Parameters elsewhere (the old page) keeps its heading', () => {
    render(<ParametersTable paramTable={emptyTable} version={0} onChanged={() => {}} onDeleteParameter={() => undefined} />)
    expect(screen.getByText('Parameters')).toBeTruthy()
  })

  it("Measure's Clear sits beside the mode buttons, not pinned to the far edge", () => {
    const state = { mode: 'single', busy: false, outcomes: [], armedCount: 0, hoveredBodyId: null, selectedBodyIds: new Set(), hoveredVertex: null, selectedVertex: null } as MeasureSessionState
    render(<MeasurePanel state={state} onModeChange={() => {}} onClear={() => {}} />)
    expect(screen.getByTestId('measure-clear').style.marginLeft).not.toBe('auto')
  })
})

describe('layout sweep, Setup card', () => {
  const sheet = css('src/ui2/setup/setup.css')
  it('Move stock sits beside Lock', () => {
    expect(rule(sheet, '.ui2-setup-stock-lockrow')).not.toMatch(/space-between/)
  })
  it('the Notes box grows with its text, within a cap', () => {
    const box = rule(sheet, '.ui2-textarea')
    expect(box).toMatch(/field-sizing:\s*content/)
    expect(box).toMatch(/max-height:/)
  })
})
