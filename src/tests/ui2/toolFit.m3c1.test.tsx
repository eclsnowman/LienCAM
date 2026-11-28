// @vitest-environment jsdom
//
// Audit round 2 (A10): a tool made new fits the job in front of it. It takes the next free tool
// number (the post writes a T word) and keeps its spindle speed inside the machine's range. Its flute
// length stays as made (a fact about the cutter); an end mill too short to cut through the active
// stock says so in one line. Through the Operation card's starter set and the Tool library's New tool.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useCamStore } from '../../store'
import type { MachineConfig } from '../../types'
import { addTools, STARTER_SET } from '../../ui2/operation-card/starterTools'
import { ToolLibraryWindow } from '../../ui2/tool-library/ToolLibraryWindow'

const state = () => useCamStore.getState()

function seed({ depth = 25 as number | null, maxRpm = 10000 } = {}) {
  const machine: MachineConfig = { ...state().project.machine, id: 'a10-mill', name: 'Small mill', minSpindleRpm: undefined, maxSpindleRpm: maxRpm }
  act(() => {
    useCamStore.setState({
      toolLibrary: [],
      activeModal: null,
      project: {
        ...state().project,
        machine,
        setups: [],
        geometry: [],
        sceneStock: depth === null
          ? { ...state().project.sceneStock, mode: 'auto' }
          : { ...state().project.sceneStock, mode: 'fixed', fixedStocks: [], fixedWidth: 100, fixedHeight: 80, fixedDepth: depth },
      },
    })
  })
}
const tools = () => state().toolLibrary
const flat = (d: number) => tools().find(t => t.type === 'flat_end_mill' && t.diameter === d)!
let lines: string[] = []
const add = state().addConsoleEvent

beforeEach(() => {
  seed()
  lines = []
  act(() => { useCamStore.setState({ addConsoleEvent: e => { lines.push(e.message); add(e) } }) })
})
afterEach(() => { cleanup(); act(() => { useCamStore.setState({ activeModal: null }) }) })

describe('A10: starter tools fit the machine and the stock', () => {
  it('numbers the starter set T1 to T5 and keeps every speed inside the machine\'s 10000 rpm', () => {
    addTools(STARTER_SET)
    expect(tools().map(t => t.toolNumber)).toEqual([1, 2, 3, 4, 5])
    expect(Math.max(...tools().map(t => t.feedsAndSpeeds!.default.rpm))).toBeLessThanOrEqual(10000)
  })

  it('keeps each flute as made and says which end mills cannot cut through a 25 mm stock', () => {
    addTools(STARTER_SET)
    expect([flat(6).fluteLength, flat(3).fluteLength]).toEqual([18, 9])
    const ball = tools().find(t => t.type === 'ball_end_mill')!
    expect(lines.filter(l => /reaches/.test(l))).toEqual([
      `${flat(6).name} reaches 18 mm; this stock is 25 mm deep. Use a longer tool to cut through it.`,
      `${flat(3).name} reaches 9 mm; this stock is 25 mm deep. Use a longer tool to cut through it.`,
      `${ball.name} reaches 18 mm; this stock is 25 mm deep. Use a longer tool to cut through it.`,
    ])
  })

  it('says nothing when the stock is thinner than the flute', () => {
    seed({ depth: 8 })
    addTools(STARTER_SET)
    expect(lines.filter(l => /reaches/.test(l))).toEqual([])
  })

  it('with no stock yet there is nothing to say', () => {
    seed({ depth: null })
    addTools(STARTER_SET)
    expect(lines.filter(l => /reaches/.test(l))).toEqual([])
  })

  it('numbers new tools after the ones already in the library', () => {
    addTools(STARTER_SET.slice(0, 2))
    addTools(STARTER_SET.slice(2, 3))
    expect(tools().find(t => t.type === 'ball_end_mill')!.toolNumber).toBe(3)
  })
})

describe('A10: the Tool library\'s New tool', () => {
  it('starts with tool number 1, keeps its 18 mm flute, and says it cannot cut through the 25 mm stock', () => {
    act(() => { useCamStore.setState({ activeModal: 'tool-library' }) })
    render(<ToolLibraryWindow />)
    act(() => { fireEvent.click(screen.getByTestId('tl-empty-new')) })
    const card = screen.getByTestId('tl-tool-card')
    expect(card.querySelector('[data-testid="tl-section-post"]')?.textContent).toMatch(/T1|1/)
    expect(screen.getByTestId('tl-dim-lf').textContent).toMatch(/LF 18/)
    expect(lines.filter(l => /reaches 18 mm; this stock is 25 mm deep/.test(l))).toHaveLength(1)
    expect(card.textContent).not.toMatch(/T–|T-/)
  })
})
