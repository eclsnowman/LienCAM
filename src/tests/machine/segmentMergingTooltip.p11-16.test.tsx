// @vitest-environment jsdom
// P11-16 (nightly IDs 17/18/38): the board sample's error or sampled time rides on the kit
// tooltip, not a native title, so the ui-debt titleTooltip ratchet stays at 0.
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { SegmentMergingSection } from '../../ui2/machine/areas/SegmentMergingSection'
import type { SettingSource } from '../../components/machine/definition/DefinitionFields'
import { createDefaultControllerDefinition, type MachineConfig } from '../../types'

afterEach(cleanup)

it('keeps the sample error and sampled time on the kit tooltip, with no native title', () => {
  const draft = { id: 'm', controller: 'uccnc', controllerDefinition: createDefaultControllerDefinition() } as MachineConfig
  const unsent = { read: () => '2' } as unknown as SettingSource
  const hello = (segmentMerging: unknown) => ({ protocol: 1, bridge: 't', readOnly: true, capabilities: {}, segmentMerging }) as never
  const props = { draft, unsent, editsConnectedMachine: true, connectionPhase: 'connected' as const }
  const sampledAt = '2026-11-26T12:00:00.000Z'
  const view = render(<SegmentMergingSection {...props} bridgeHello={hello({ ok: true, maxLinearUnificationLength: 83, maxLinearAddLength: 47, sampledAt, error: null })} />)
  const cell = () => screen.getByTestId('machine-segment-merging-maxLinearUnificationLength')
  expect(cell().getAttribute('title')).toBeNull()
  expect(cell().getAttribute('data-tooltip')).toBe(sampledAt)
  view.rerender(<SegmentMergingSection {...props} bridgeHello={hello({ ok: false, maxLinearUnificationLength: null, maxLinearAddLength: null, sampledAt: null, error: 'read rc 7' })} />)
  expect(cell().getAttribute('title')).toBeNull()
  expect(cell().getAttribute('data-tooltip')).toBe('read rc 7')
  // P5-8 (#2307, now on main): saved lengths use fmtMachineLength's decimal precision.
  expect(cell().textContent).toBe('Board not read; saved 2.00 mm')
})
