// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ToolGlance } from '../../components/machine/ToolGlance'
import { OverridePanel } from '../../components/machine/OverridePanel'
import { ControlPreviewRail } from '../../ui2/control/PreviewViewControls'
import { useMachineControl } from '../../store/machineControlStore'
import { controlMachine, useCamStore } from '../../store'
import { useMachineToolTable } from '../../store/machineToolTableStore'

import { useUiPrefs } from '../../store/uiPrefs'
import * as session from '../../lib/machine/machineSession'
import { applyLanguage, i18n, textFor } from '../../i18n'

beforeEach(() => {

  useUiPrefs.setState({ collapsedPropsGroups: {} })
  useMachineControl.setState(s => ({
    connectionPhase: 'connected', stagedProgram: null, activeTool: 3, tlo: 42.18,
    programText: 'T3\nG0 X1\nT5\nG0 X2\nT3',
    job: { ...s.job, phase: 'streaming', ackedSourceLine: 2, toolChanges: [
      { tool: 3, sourceLine: 1, label: 'T3' },
      { tool: 5, sourceLine: 3, label: 'T5' },
      { tool: 3, sourceLine: 5, label: 'T3' },
    ] },
    overrides: { feed: 110, rapid: 50, spindle: 100 },
    overrideAvailability: { feed: 'supported', rapid: 'supported', spindle: 'supported' },
  }))
  const id = controlMachine(useCamStore.getState()).id ?? 'default'
  useMachineToolTable.setState(s => ({ byMachine: { ...s.byMachine, [id]: {
    ...s.byMachine[id], table: { reference: null, tools: [
      { tool: 3, dia: 6, note: 'flat end mill', probedMachineZ: null, measuredAt: null },
      { tool: 5, dia: 7, note: 'drill', probedMachineZ: null, measuredAt: null },
    ] },
  } } }))
})
afterEach(async () => { cleanup(); vi.restoreAllMocks();  await applyLanguage('en') })

// Owner 11-18 13:27Z: the New UI Tool card is a list - one row per tool with its TLO; the spindle
// row holds the live register, the next tool's row is marked and its tooltip names the line.
it.each([
  ['de', 'wird neu berechnet'],
  ['es', 'Recalculando'],
  ['fr', 'Recalcul de'],
])('renders restored readouts and the load-reason message from the %s catalog', async (language, regenerating) => {
  render(<><ToolGlance onChangeTool={vi.fn()} /><ControlPreviewRail follow={false} onFollow={vi.fn()}
    canFitMachine canFitProgram onFitMachine={vi.fn()} onFitProgram={vi.fn()}
    onView={vi.fn()} remaining={false} onRemaining={vi.fn()} /></>)
  await act(async () => { await applyLanguage(language) })
  expect(screen.getByTestId('control-tool-glance-tlo').textContent).toBe('42.180')
  const next = screen.getByTestId('control-tool-glance-next')
  expect(next.textContent).toBe('T57mm drill--')
  expect(next.getAttribute('data-tooltip')).toBe(textFor('control-screens-not-probing')('ToolGlance.text005', { value1: '5', value2: '3' }))
  for (const key of ['text002', 'text004', 'text006', 'text008', 'text014', 'text019', 'text020', 'text023', 'text026']) {
    expect(i18n.getResource(language, 'control-screens-not-probing', `ProgramPreview.${key}`)).toBeTruthy()
  }
  expect(textFor('console-and-operator-messages')('emissionRegenerating', { name: 'Op 1', reason: 'test' })).toContain(regenerating)
})

it('shows live TLO and the next tool, including a return to an earlier tool and the end of the program', () => {
  render(<ToolGlance onChangeTool={vi.fn()} />)
  const nextTip = () => screen.getByTestId('control-tool-glance-next').getAttribute('data-tooltip')
  expect(screen.getByTestId('control-tool-glance-tlo').textContent).toBe('42.180')
  expect(nextTip()).toBe('T5 comes up at line 3')
  act(() => useMachineControl.setState(s => ({ tlo: -1.25, job: { ...s.job, ackedSourceLine: 3 } })))
  expect(screen.getByTestId('control-tool-glance-tlo').textContent).toBe('-1.250')
  expect(nextTip()).toBe('T3 comes up at line 5')
  act(() => useMachineControl.setState(s => ({ tlo: null, job: { ...s.job, ackedSourceLine: 5 } })))
  expect(screen.getByTestId('control-tool-glance-tlo').textContent).toBe('--')
  expect(screen.queryByTestId('control-tool-glance-next')).toBeNull()
})

it('marks changed feed, spindle and rapid values amber and clears the mark at 100, without a Reset button', () => {
  render(<OverridePanel />)
  const changed = (id: string) => screen.getByTestId(id).closest('[data-override-changed]')?.getAttribute('data-override-changed')
  expect(changed('control-ovr-feed')).toBe('true')
  expect(changed('control-ovr-spindle')).toBe('false')
  expect(changed('control-ovr-rapid-50')).toBe('true')
  act(() => useMachineControl.setState({ overrides: { feed: 100, rapid: 100, spindle: 90 } }))
  expect(changed('control-ovr-feed')).toBe('false')
  expect(changed('control-ovr-spindle')).toBe('true')
  expect(changed('control-ovr-rapid-100')).toBe('false')
  expect(screen.queryByRole('button', { name: /reset/i })).toBeNull()
})

it('reads the staged file source and maps its step cursor back to file lines', () => {
  vi.spyOn(session, 'loadedProgramText').mockReturnValue('T3\nG0 X1\nT5\nG0 X2\nT3')
  useMachineControl.setState(s => ({ programText: null,
    stagedProgram: { setups: [], sourceLines: { 10: 3 }, program: { frame: 'work', units: 'mm', steps: [], index: {} } },
    job: { ...s.job, ackedSourceLine: 10, toolChanges: [] },
  }))
  render(<ToolGlance onChangeTool={vi.fn()} />)
  expect(screen.getByTestId('control-tool-glance-next').getAttribute('data-tooltip')).toBe('T3 comes up at line 5')
})

it('reads a geometry-only post from the exact staged steps shown in the G-code list', () => {
  useMachineControl.setState(s => ({ programText: null,
    stagedProgram: { setups: [], program: { frame: 'work', units: 'mm', index: {}, steps: [
      { id: 10, kind: 'toolChange', toolNumber: 3, description: 'flat end mill' },
      { id: 20, kind: 'toolChange', toolNumber: 5, description: 'drill' },
      { id: 30, kind: 'toolChange', toolNumber: 3, description: 'flat end mill' },
    ] } }, job: { ...s.job, ackedSourceLine: 20, toolChanges: [] },
  }))
  render(<ToolGlance onChangeTool={vi.fn()} />)
  expect(screen.getByTestId('control-tool-glance-next').getAttribute('data-tooltip')).toBe('T3 comes up at line 3')
})

it('keeps both fit actions inert when unavailable and calls their existing callbacks when available', () => {
  const machine = vi.fn(), program = vi.fn()
  const props = { follow: false, onFollow: vi.fn(), onView: vi.fn(), remaining: false, onRemaining: vi.fn(), onFitMachine: machine, onFitProgram: program }
  const view = render(<ControlPreviewRail {...props} canFitMachine={false} canFitProgram={false} />)
  fireEvent.click(screen.getByTestId('control-preview-fit-machine'))
  fireEvent.click(screen.getByTestId('control-preview-fit-program'))
  expect(machine).not.toHaveBeenCalled()
  expect(program).not.toHaveBeenCalled()
  view.rerender(<ControlPreviewRail {...props} canFitMachine canFitProgram />)
  fireEvent.click(screen.getByTestId('control-preview-fit-machine'))
  fireEvent.click(screen.getByTestId('control-preview-fit-program'))
  expect(machine).toHaveBeenCalledOnce()
  expect(program).toHaveBeenCalledOnce()
})
