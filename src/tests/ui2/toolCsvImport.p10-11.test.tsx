// @vitest-environment jsdom
//
// P10-11: a tool CSV with columns we do not know imports after the operator matches its fields.
// A machinist could hit: columns guessed wrong (tools with the wrong size), inches read as mm, or an
// import that replaces the tools already in the library.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useCamStore } from '../../store'
import { ToolLibraryWindow } from '../../ui2/tool-library'
import { buildToolsFromCsv, detectCsvUnits, guessMapping, parseCsv } from '../../ui2/tool-library/toolCsvImport'
import type { Tool, ToolLibrary } from '../../types'

const SHOP: ToolLibrary = { id: 'lib-shop', name: 'Shop library' }
const MINE: Tool = {
  id: 't-mine', name: 'My cutter', type: 'flat_end_mill', diameter: 6, shankDiameter: 6, overallLength: 50, fluteLength: 20,
  numberOfFlutes: 3, material: 'carbide', coating: 'none', notes: '', libraryId: SHOP.id, toolNumber: 1,
  feedsAndSpeeds: { default: { rpm: 8000, feedRate: 1600, plungeRate: 400, depthOfCut: 1.5, stepover: 3 } },
}

const CSV = 'Cutter,Dia (in),Style,Teeth,RPM,IPM\r\n"1/4"" flat, long",0.25,Flat End Mill,2,18000,60\r\nBall,1/8,Ball Nose,2,20000,40\r\nBroken,oops,Flat,2,1,1\r\n'

describe('P10-11 tool CSV import', () => {
  it('reads quotes and guesses the matching fields from foreign headers', () => {
    const rows = parseCsv(CSV)
    expect(rows[1][0]).toBe('1/4" flat, long')
    expect(guessMapping(rows[0])).toEqual(['name', 'diameter', 'type', 'flutes', 'rpm', 'feed'])
  })

  it('leaves Radius and a bare Speed unmatched: a radius is often half the diameter and a speed is often SFM', () => {
    // matching these would put a 3 mm radius on a 6 mm cutter, or 300 "RPM" (really SFM) in the spindle
    const [h] = parseCsv('Name,Diameter,Radius,Cutting speed,Speed (SFM),Spindle speed\r\n')
    expect(guessMapping(h)).toEqual(['name', 'diameter', null, null, null, 'rpm'])
    expect(guessMapping(parseCsv('Name,Dia,Speed (RPM),Corner radius\r\n')[0])).toEqual(['name', 'diameter', 'rpm', 'cornerRadius'])
  })

  it('imports a tool of an unknown type as a flat end mill that keeps what the file said', () => {
    const [head, ...body] = parseCsv('Name,Dia,Type\r\nA,6,Widget cutter\r\nB,6,Ball\r\nC,6,\r\n')
    const out = buildToolsFromCsv(body, guessMapping(head), 'mm', undefined)
    expect(out.tools.map(t => [t.type, t.declaredTypeRaw])).toEqual([['flat_end_mill', 'Widget cutter'], ['ball_end_mill', undefined], ['flat_end_mill', undefined]])
    expect(out.unknownTypes).toEqual(['Widget cutter'])
  })

  it('reads inch columns into mm, drops a row with no diameter and says which', () => {
    const [head, ...body] = parseCsv(CSV)
    const out = buildToolsFromCsv(body, guessMapping(head), 'inch', undefined)
    expect(out.tools.map(t => [t.type, +t.diameter.toFixed(3), t.feedsAndSpeeds.default.feedRate])).toEqual([
      ['flat_end_mill', 6.35, 1524], ['ball_end_mill', 3.175, 1016],
    ])
    expect(out.diagnostics.map(d => [d.label, d.row])).toEqual([['Broken', 4]])
  })

  it('picks inch or mm from the headers when they say so, and leaves mm when they do not', () => {
    const units = (csv: string) => { const [h] = parseCsv(csv); return detectCsvUnits(h, guessMapping(h)) }
    expect(units(CSV)).toBe('inch')
    expect(units('Name,Diameter (mm),Feed (mm/min)\r\n')).toBe('mm')
    expect(units('Name,Dia,Feed\r\n')).toBeUndefined()
    expect(units('Name,Dia (in),Feed (mm/min)\r\n')).toBeUndefined()
  })
})

describe('P10-11 Match columns dialog', () => {
  beforeEach(() => useCamStore.setState({ toolLibraries: [SHOP], toolLibrary: [MINE], holders: [], activeModal: 'tool-library' }))
  afterEach(cleanup)

  it('adds the matched tools to a new library and leaves existing tools alone', async () => {
    render(<ToolLibraryWindow />)
    const file = new File([CSV], 'vendor list.csv', { type: 'text/csv' })
    fireEvent.change(screen.getByTestId('tl-import-input'), { target: { files: [file] } })
    await screen.findByTestId('tl-csv-dialog')
    expect(screen.getByRole('radio', { name: 'inch' }).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: /^Import 2 tools$/ }))
    await waitFor(() => expect(useCamStore.getState().toolLibrary).toHaveLength(3))
    const s = useCamStore.getState()
    expect(s.toolLibrary.find(t => t.id === 't-mine')).toEqual(MINE)
    const lib = s.toolLibraries.find(l => l.name === 'vendor list')
    expect(lib).toBeDefined()
    expect(s.toolLibrary.filter(t => t.libraryId === lib!.id).map(t => t.name)).toContain('Ball')
  })

  it('names the skipped row and why in the warning', async () => {
    render(<ToolLibraryWindow />)
    fireEvent.change(screen.getByTestId('tl-import-input'), { target: { files: [new File([CSV], 'vendor list.csv', { type: 'text/csv' })] } })
    await screen.findByTestId('tl-csv-dialog')
    expect(screen.getByTestId('tl-csv-warning').textContent).toBe('1 row is skipped: row 4 (Broken): diameter is not a number.')
  })

  it('flags an unknown type in the dialog and on the tool, and counts duplicates in the result', async () => {
    const csv = 'Name,Dia,Type\r\nA,6,Widget cutter\r\nB,6,Ball\r\n'
    const importCsv = async () => {
      fireEvent.change(screen.getByTestId('tl-import-input'), { target: { files: [new File([csv], 'same.csv')] } })
      await screen.findByTestId('tl-csv-dialog')
    }
    render(<ToolLibraryWindow />)
    await importCsv()
    expect(screen.getByTestId('tl-csv-unknown-types').textContent).toContain('Widget cutter')
    fireEvent.click(screen.getByRole('button', { name: /^Import 2 tools$/ }))
    await waitFor(() => expect(screen.getByTestId('tl-feedback').textContent).toContain('Imported 2 tools into "same"'))
    expect(screen.getByTestId('tl-feedback').getAttribute('data-tone')).toBe('warning')
    expect(screen.getByTestId('tl-feedback').textContent).toContain('Widget cutter')
    const flagged = useCamStore.getState().toolLibrary.find(t => t.declaredTypeRaw === 'Widget cutter')!
    expect(screen.getByTestId(`tl-tool-${flagged.id}-type-warning`)).toBeTruthy()
    // the same file again into that library: both are copies, nothing new, and it says so
    await importCsv()
    fireEvent.click(screen.getByRole('button', { name: /^Import 2 tools$/ }))
    await waitFor(() => expect(screen.getByTestId('tl-feedback').textContent).toContain('Imported 0 tools'))
    expect(screen.getByTestId('tl-feedback').textContent).toContain('2 were already there and skipped.')
    expect(useCamStore.getState().toolLibrary).toHaveLength(3)
    expect(useCamStore.getState().toolLibrary.find(t => t.id === 't-mine')).toEqual(MINE)
  })

  it('warns and refuses to import until a column is matched to Diameter', async () => {
    render(<ToolLibraryWindow />)
    fireEvent.change(screen.getByTestId('tl-import-input'), { target: { files: [new File(['Cutter,Dia\r\nA,5\r\n'], 'x.csv')] } })
    await screen.findByTestId('tl-csv-dialog')
    fireEvent.change(screen.getByTestId('tl-csv-map-1-input'), { target: { value: '' } })
    expect(screen.getByTestId('tl-csv-warning')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^Import 0 tools$/ }))
    expect(useCamStore.getState().toolLibrary).toHaveLength(1)
  })
})
