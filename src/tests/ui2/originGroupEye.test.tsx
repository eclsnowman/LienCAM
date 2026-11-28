// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { OriginSection } from '../../ui2/model/originSection'
import { EMPTY_SNAPSHOT, setModelPort, type FeatureRow } from '../../ui2/model/modelPort'
import { useUiPrefs } from '../../store/uiPrefs'
import { useCamStore } from '../../store'

const ids = ['origin', 'datum:XY', 'datum:XZ', 'datum:YZ', 'axis:X', 'axis:Y', 'axis:Z']
const originalHidden = useUiPrefs.getState().workbenchHiddenGenesisIds
const snap = {
  ...EMPTY_SNAPSHOT,
  loading: false,
  features: ids.slice(0, 4).map(id => ({
    id, name: id === 'origin' ? 'Origin' : id.replace('datum:', ''), kind: 'datum', genesis: true,
    hidden: false, suppressed: false, inheritedSuppressed: false, rolledBack: false, degraded: false,
  } satisfies FeatureRow)),
}
const groupEye = () => screen.getByTestId('model-origin-group-eye')
const closed = () => groupEye().closest('.ui2-model-eye-off') !== null
const openChildren = () => fireEvent.click(screen.getByTestId('model-group-origin'))

beforeEach(() => {
  useUiPrefs.setState({ workbenchHiddenGenesisIds: [] })
  setModelPort({ snapshot: () => snap, subscribe: () => () => {}, actions: {} })
})
afterEach(() => {
  cleanup()
  setModelPort(undefined)
  useUiPrefs.setState({ workbenchHiddenGenesisIds: originalHidden })
})

it('hides all seven items and shows them all, including while the group is folded', () => {
  render(<OriginSection />)
  expect(closed()).toBe(false)
  fireEvent.click(groupEye())
  expect(screen.getByTestId('model-section-origin').getAttribute('data-open')).toBe('false')
  expect(useUiPrefs.getState().workbenchHiddenGenesisIds).toEqual(ids)
  expect(closed()).toBe(true)
  expect(groupEye().getAttribute('aria-label')).toBe('Show Origin')
  openChildren()
  for (const id of ids) expect(screen.getByTestId(`model-origin-eye-${id}`).closest('.ui2-model-eye-off')).not.toBeNull()
  fireEvent.click(groupEye())
  expect(useUiPrefs.getState().workbenchHiddenGenesisIds).toEqual([])
  expect(closed()).toBe(false)
  for (const id of ids) expect(screen.getByTestId(`model-origin-eye-${id}`).closest('.ui2-model-eye-off')).toBeNull()
})

it('uses an open eye for mixed visibility and hides all without changing unrelated preferences', () => {
  useUiPrefs.setState({ workbenchHiddenGenesisIds: ['datum:XY', 'axis:X', 'other-item'] })
  render(<OriginSection />)
  expect(closed()).toBe(false)
  expect(groupEye().getAttribute('aria-label')).toBe('Hide Origin')
  fireEvent.click(groupEye())
  expect(new Set(useUiPrefs.getState().workbenchHiddenGenesisIds)).toEqual(new Set([...ids, 'other-item']))
  fireEvent.click(groupEye())
  expect(useUiPrefs.getState().workbenchHiddenGenesisIds).toEqual(['other-item'])
})

it('updates the group eye when the last visible child hides or a hidden child shows', () => {
  useUiPrefs.setState({ workbenchHiddenGenesisIds: ids.filter(id => id !== 'axis:Z') })
  render(<OriginSection />)
  openChildren()
  expect(closed()).toBe(false)
  fireEvent.click(screen.getByTestId('model-origin-eye-axis:Z'))
  expect(closed()).toBe(true)
  fireEvent.click(screen.getByTestId('model-origin-eye-datum:XZ'))
  expect(closed()).toBe(false)
  expect(useUiPrefs.getState().workbenchHiddenGenesisIds).toEqual(ids.filter(id => id !== 'datum:XZ'))
})

it('persists group changes through the row preference and leaves document undo state alone', async () => {
  const documentState = useCamStore.getState()
  render(<OriginSection />)
  fireEvent.click(groupEye())
  await act(async () => { await useUiPrefs.persist.rehydrate() })
  expect(useUiPrefs.getState().workbenchHiddenGenesisIds).toEqual(ids)
  expect(useCamStore.getState()).toBe(documentState)
  fireEvent.click(groupEye())
  await act(async () => { await useUiPrefs.persist.rehydrate() })
  expect(useUiPrefs.getState().workbenchHiddenGenesisIds).toEqual([])
  expect(useCamStore.getState()).toBe(documentState)
})
