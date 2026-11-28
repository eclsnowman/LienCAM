// @vitest-environment jsdom
// Shop-job QA 11-27 (findings 6 and 7): a subset of a whole part's loops is a loop list, not a "picked
// face"; a click on nothing while the card's Pick on part is armed must not close the new-operation card.
import { describe, expect, it } from 'vitest'
import { isFloorPick } from '../../ui2/operation-card/facePick'
import { cardPickArmed, markCardPickArmed } from '../../ui2/operation-card/cardPickArmed'
import type { ImportedGeometry } from '../../types'

const ring = (id: string, layerId: string) => ({ id, layerId, type: 'outer', closed: true, points: [] })
const plate = {
  id: 'g1', type: 'brep',
  layers2d: [{ id: 'L1', projectionPlane: { origin: { x: 0, y: 0, z: 0 } } }],
  loops: [ring('a', 'L1'), ring('b', 'L1'), ring('c', 'L1')],
} as unknown as ImportedGeometry

describe('isFloorPick', () => {
  it('is true for the whole of one face layer (a real face pick)', () => {
    expect(isFloorPick(plate, ['a', 'b', 'c'])).toBe(true)
  })
  it('is false once a loop is unticked: the card stays a loop list', () => {
    expect(isFloorPick(plate, ['a', 'c'])).toBe(false)
  })
})

describe('cardPickArmed', () => {
  it('is armed from arming until the pick ends, and ending twice does not go negative', () => {
    expect(cardPickArmed()).toBe(false)
    const end = markCardPickArmed()
    expect(cardPickArmed()).toBe(true)
    end(); end()
    expect(cardPickArmed()).toBe(false)
  })
})

describe('empty click while a card pick is armed', () => {
  it('keeps the new-operation draft', async () => {
    const { exitEmptyWorkspace } = await import('../../ui2/view/exitSelection')
    const { useOperationCreateTarget } = await import('../../ui2/operation-card/createTarget')
    const target = { setupId: 's', opType: 'contour_2d', draft: {} } as never
    useOperationCreateTarget.setState(target, true)
    const end = markCardPickArmed()
    exitEmptyWorkspace()
    expect(useOperationCreateTarget.getState()).not.toBeNull()
    end()
    exitEmptyWorkspace()
    expect(useOperationCreateTarget.getState()).toBeNull()
  })
})
