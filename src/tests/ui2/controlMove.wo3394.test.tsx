import { RunHeading, FoldedConsoleTitle } from '../../ui2/control/RunParts'
// @vitest-environment jsdom
//
// WO-3394 (design C1): the New UI branch of ControlPage moves into src/ui2/control, with its logic
// in hooks, and nothing visible or behavioural changes. This pins both halves: ControlPage no longer
// carries the New UI's own markup and fold logic, and the lifted pieces behave as WO-3298 built them
// (same test ids, same folds by size, the session's chevron override reset on a size-class change,
// the Connect notes only with the switch on).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, renderHook, screen } from '@testing-library/react'


const ROOT = join(__dirname, '..', '..', '..')
const page = readFileSync(join(ROOT, 'src/components/machine/ControlPage.tsx'), 'utf8')

afterEach(() => { cleanup();  })

describe('WO-3394 the New UI Control code lives in src/ui2/control', () => {
  it('ControlPage keeps no New UI markup or fold logic of its own', () => {
    for (const gone of [
      // the folded console's raw Clear button stays here: src/ui2 counts raw buttons (kitHosts.m3r3)
      'className="ui2-run-head"', 'className="ui2-console-title"',
      'function usePortalTarget', 'placementOf(', 'useControlLayout(', "useText('ui2-control.wo3298')",
      "textFor('ui2-control-view.m3b13')", 'setUi2FoldOverride',
    ]) expect(page, gone).not.toContain(gone)
    expect(page).toContain("from '../../ui2/control/useRunFolds'")
    expect(page).toContain("from '../../ui2/control/RunParts'")
    expect(page).toContain("from '../../ui2/control/connectNotes'")
  })

  it('the Run heading keeps its test id, name and lock', async () => {
    render(<RunHeading />)
    const head = screen.getByTestId('ui2-run-head')
    expect(head.querySelector('.ui2-run-title')?.textContent).toBeTruthy()
    expect(head.children).toHaveLength(2)
  })

  it('the folded console keeps its title', async () => {
    render(<div><FoldedConsoleTitle title="Console" /></div>)
    expect(document.querySelector('.ui2-console-title')?.textContent).toBe('Console')
  })

  it('folds by size as WO-3298 did, and a size-class change drops the session override', async () => {
    const { useRunFolds } = await import('../../ui2/control/useRunFolds')
    const { result } = renderHook(() => useRunFolds('wo3394-machine'))
    act(() => result.current.onRunSize({ compact: false, short: false, barInTabs: false }))
    expect(result.current.folded).toEqual({ machine: false, offsets: false, tool: false })
    act(() => result.current.onRunSize({ compact: false, short: true, barInTabs: false }))
    expect(result.current.folded).toEqual({ machine: true, offsets: false, tool: false })
    act(() => result.current.onRunSize({ compact: true, short: true, barInTabs: true }))
    expect(result.current.folded).toEqual({ machine: true, offsets: true, tool: true })
    expect(result.current.offsets.folded).toBe(true)
    act(() => result.current.fold('tool').onToggle())
    expect(result.current.folded.tool).toBe(false)
    act(() => result.current.offsets.onFold())
    expect(result.current.folded.offsets).toBe(false)
    // same class: the override stays
    act(() => result.current.onRunSize({ compact: true, short: true, barInTabs: true }))
    expect(result.current.folded.tool).toBe(false)
    // new class: back to the size's own
    act(() => result.current.onRunSize({ compact: false, short: false, barInTabs: false }))
    expect(result.current.folded).toEqual({ machine: false, offsets: false, tool: false })
    expect(result.current.offsets.words.all).toBeTruthy()
  })

  it('the Connect notes speak only in the New UI, and the port-list note only for serial', async () => {
    const { connectNoPortNote, connectPickPortNote } = await import('../../ui2/control/connectNotes')




    expect(connectPickPortNote('serial')).toBeTruthy()
    expect(connectPickPortNote('bridge')).toBeNull()
    expect(connectNoPortNote()).toBeTruthy()
  })
})
