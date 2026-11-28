// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ProgramPanel } from '../../components/machine/ProgramPanel'
import { expect, it, vi } from 'vitest'
import type { Project } from '../../types'
import { useCamStore } from '../../store'
import { useMachineControl } from '../../store/machineControlStore'
import { loadSetupToolpathProgram } from '../../lib/machine/machineSession'

it('Control says the recorded reason before generation, including a failed generation', async () => {
  const original = useCamStore.getState()
  const project = JSON.parse(readFileSync('examples/06-knob-handwheel/knob-handwheel.camproject', 'utf8')) as Project
  const setup = project.setups[0]
  setup.operations = [{ ...setup.operations[0], status: 'outdated', outdatedReason: { kind: 'tool' } }]
  useMachineControl.setState({ consoleLines: [] })
  const message = 'Regenerating 3D Rough 1: its tool changed.'
  const compute = vi.fn(async () => {
    expect(useMachineControl.getState().consoleLines.filter(line => line.text === message)).toHaveLength(1)
    throw new Error('generation failed')
  })
  useCamStore.setState({ project, computeOperationToolpath: compute })
  try {
    await expect(loadSetupToolpathProgram(setup.id)).rejects.toThrow('generation failed')
    expect(compute).toHaveBeenCalledOnce()
    expect(useCamStore.getState().consoleEvents.filter(event => event.message === message)).toHaveLength(1)
  } finally {
    useCamStore.setState({ project: original.project, computeOperationToolpath: original.computeOperationToolpath })
  }
})

it('disconnected Control Load says why before regenerating on the posted-text route', async () => {
  const original = useCamStore.getState()
  const project = JSON.parse(readFileSync('examples/06-knob-handwheel/knob-handwheel.camproject', 'utf8')) as Project
  const setup = project.setups[0]
  setup.operations = [{ ...setup.operations[0], status: 'outdated', outdatedReason: { kind: 'tool' } }]
  const message = 'Regenerating 3D Rough 1: its tool changed.'
  useMachineControl.setState({ consoleLines: [] })
  const compute = vi.fn(async () => {
    expect(useMachineControl.getState().consoleLines.filter(line => line.text === message)).toHaveLength(1)
    throw new Error('generation failed')
  })
  useCamStore.setState({ project, toolLibrary: project.toolLibrary, computeOperationToolpath: compute })
  try {
    render(createElement(ProgramPanel))
    fireEvent.click(screen.getByTestId('control-load-menu'))
    await act(async () => { fireEvent.click(screen.getByTestId(`control-load-setup-item-${setup.id}`)) })
    await waitFor(() => expect(compute).toHaveBeenCalledOnce(), { timeout: 30_000 })
    expect(useMachineControl.getState().consoleLines.filter(line => line.text === message)).toHaveLength(1)
  } finally {
    cleanup()
    useCamStore.setState({ project: original.project, toolLibrary: original.toolLibrary, computeOperationToolpath: original.computeOperationToolpath })
  }
})
