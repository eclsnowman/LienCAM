// @vitest-environment jsdom
// In-view handles B1: a tool's card carries its handles to the view and the Model port, and a
// card without handles publishes exactly as before.
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { createElement } from 'react'
import { getRunningCard, usePublishRunningCard, type RunningCard } from '../../../components/model3d/runtime/runningCard'

const noop = (): void => undefined
const spec = {
  fieldId: 'distance', kind: 'linear', label: 'Distance', quantity: 'length', value: 15,
  anchor: [10, 5, 0], dir: [0, 0, 1], scale: 1, min: 0.001,
} as const

function Publisher({ card }: { card: Omit<RunningCard, 'setField' | 'apply' | 'cancel'> }) {
  usePublishRunningCard({ ...card, setField: noop, apply: noop, cancel: noop })
  return null
}

afterEach(cleanup)

describe('running card handles', () => {
  it('publishes the handles a tool lists', () => {
    render(createElement(Publisher, { card: { kind: 'extrude', sections: [], handles: [spec] } }))
    expect(getRunningCard()?.handles).toEqual([spec])
  })
  it('publishes no handles key for a tool that lists none', () => {
    render(createElement(Publisher, { card: { kind: 'fillet', sections: [] } }))
    expect(getRunningCard()?.kind).toBe('fillet')
    expect(getRunningCard() !== null && 'handles' in getRunningCard()!).toBe(false)
  })
})
