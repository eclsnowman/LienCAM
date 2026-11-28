// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { useCamStore } from '../../store'
import { SegmentMergingSection } from '../../ui2/machine/areas/SegmentMergingSection'
import type { SettingSource } from '../../components/machine/definition/DefinitionFields'
import type { MachineConfig } from '../../types'

afterEach(() => { cleanup(); useCamStore.setState(s => ({ appSettings: { ...s.appSettings, displayUnits: 'mm' } })) })

it('formats saved segment lengths in selected display units without rewriting imported precision', () => {
  const stored = { 'Generalsettings.MaxLinearunificationlenght': '2.000123', 'Generalsettings.MaxLinearaddlenght': '1' }
  const before = JSON.stringify(stored)
  const unsent = { read: (key: string) => stored[key as keyof typeof stored] ?? null } as SettingSource
  useCamStore.setState(s => ({ appSettings: { ...s.appSettings, displayUnits: 'mm' } }))
  render(<SegmentMergingSection draft={{ id: 'lengths', controller: 'uccnc' } as MachineConfig} unsent={unsent} />)
  const merge = () => screen.getByTestId('machine-segment-merging-maxLinearUnificationLength')
  expect(merge().textContent).toBe('Board not connected; saved 2.00 mm')
  act(() => useCamStore.setState(s => ({ appSettings: { ...s.appSettings, displayUnits: 'inch' } })))
  expect(merge().textContent).toBe('Board not connected; saved 0.079 in')
  expect(merge().querySelector('.ui2-machine-mono')?.textContent).toBe('0.079 in')
  expect(JSON.stringify(stored)).toBe(before)
})
