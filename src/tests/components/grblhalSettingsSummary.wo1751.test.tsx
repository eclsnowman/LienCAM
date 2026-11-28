// @vitest-environment jsdom
/**
 * WO-1751: GRBL and grblHAL declarations share one controller family. The
 * settings summary must therefore read the same definition-backed $27 and
 * $130-$132 facts for either declaration, without a device-specific branch.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createDefaultControllerDefinition,
  type ControllerType,
  type MachineConfig,
} from '../../types'

const { MachineWindow } = await import('../../ui2/machine/MachineWindow')
const { openMachineDefinition, closeMachineWindow } = await import('../../ui2/machine/windowState')
const { useCamStore } = await import('../../store')
const { useMachineControl } = await import('../../store/machineControlStore')

const originalProject = useCamStore.getState().project

function grblFamilyMachine(controller: Extract<ControllerType, 'grbl' | 'grblhal'>): MachineConfig {
  const definition = createDefaultControllerDefinition()
  return {
    ...originalProject.machine,
    id: `wo1751-${controller}`,
    name: controller === 'grbl' ? 'Bench GRBL' : 'Bench grblHAL',
    controller,
    travel: { x: 510, y: 405, z: 92 },
    grblSettings: { 24: '100', 27: '2.25', 130: '510', 131: '405', 132: '92' },
    controllerDefinition: {
      ...definition,
      axes: definition.axes.map((axis) => {
        const travel = axis.axis === 'X' ? 510 : axis.axis === 'Y' ? 405 : 92
        return { ...axis, softLimitMin: -travel, softLimitMax: 0 }
      }),
      homing: {
        ...definition.homing,
        perAxis: Object.fromEntries(Object.entries(definition.homing.perAxis)
          .map(([axis, homing]) => [axis, { ...homing!, backOff: 2.25 }])),
      },
    },
  }
}

beforeEach(() => {
  useMachineControl.setState({ connectionKind: 'serial', settings: {} })
})

afterEach(() => {
  act(() => useCamStore.getState().closeModal())
  cleanup()
  closeMachineWindow()
  useCamStore.setState({ project: originalProject })
  useMachineControl.setState({ connectionKind: null, settings: {} })
})

describe('WO-1751 GRBL-family settings summary', () => {
  it.each(['grbl', 'grblhal'] as const)(
    '%s shows definition-backed GRBL travel and back-off facts',
    (controller) => {
      act(() => {
        useCamStore.setState({ project: { ...originalProject, machine: grblFamilyMachine(controller) } })
        openMachineDefinition('machine')
      })
      render(<MachineWindow />)
      for (const [axis, travel] of [['X', '510'], ['Y', '405'], ['Z', '92']]) {
        expect(screen.getByTestId(`machine-axis-travel-${axis}`).textContent).toContain(travel)
        fireEvent.click(screen.getByTestId(`machine-axis-pick-${axis}`))
        expect(screen.getByTestId(`machine-def-grbl-homing-backoff-${axis}`).textContent).toBe('2.25')
      }
    },
  )
})
