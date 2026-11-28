// WO-3372: whether an operation's cutting moves touch the stock box. The note is shown only
// where the tool certainly removes nothing; a move that might graze the stock counts as cutting.
import { describe, expect, it } from 'vitest'
import { stockMiss } from '../../lib/cam/stockContact'
import type { ToolpathMove } from '../../types'

const BOX = { min: { x: 0, y: 0, z: -10 }, max: { x: 100, y: 50, z: 0 } }
const rapid = (x: number, y: number, z: number): ToolpathMove => ({ type: 'rapid', x, y, z })
const feed = (x: number, y: number, z: number): ToolpathMove => ({ type: 'feed', x, y, z, feed: 500 })

describe('stockMiss', () => {
  it('an ordinary cut into the stock: no note', () => {
    expect(stockMiss([rapid(10, 10, 5), feed(10, 10, -2), feed(60, 10, -2)], BOX, 3)).toBeNull()
  })

  it('every cut above the stock top: "above"', () => {
    expect(stockMiss([rapid(10, 10, 15), feed(10, 10, 5), feed(60, 10, 5), feed(60, 40, 0.5)], BOX, 3)).toBe('above')
  })

  it('a cut exactly at the stock top removes nothing; a micron into it cuts', () => {
    expect(stockMiss([rapid(10, 10, 5), feed(10, 10, 0), feed(60, 10, 0)], BOX, 3)).toBe('above')
    expect(stockMiss([rapid(10, 10, 5), feed(10, 10, -0.001), feed(60, 10, -0.001)], BOX, 3)).toBeNull()
  })

  it('every cut beside the stock, tool radius included: "outside"', () => {
    expect(stockMiss([rapid(200, 10, 5), feed(200, 10, -5), feed(300, 40, -5)], BOX, 3)).toBe('outside')
  })

  it('a path whose tool edge reaches the stock side cuts (it grazes)', () => {
    // centre 2 mm outside the X-max side, radius 3: the edge is 1 mm into the stock
    expect(stockMiss([rapid(102, 10, 5), feed(102, 10, -5), feed(102, 40, -5)], BOX, 3)).toBeNull()
  })

  it('an arc is judged by its whole circle', () => {
    // ends beside the stock, but the arc bulges into it
    const arc: ToolpathMove = { type: 'arc_cw', x: 120, y: -20, z: -5, cx: 120, cy: 20, feed: 500 }
    expect(stockMiss([rapid(120, 60, 5), feed(120, 60, -5), arc], BOX, 1)).toBeNull()
  })

  it('rapids do not count, and an operation with no cutting moves gets no note', () => {
    expect(stockMiss([rapid(10, 10, -5), rapid(50, 10, -5)], BOX, 3)).toBeNull()
    expect(stockMiss([], BOX, 3)).toBeNull()
    expect(stockMiss(undefined, BOX, 3)).toBeNull()
  })

  it('no stock or a flat stock: no note', () => {
    const moves = [rapid(10, 10, 15), feed(10, 10, 5)]
    expect(stockMiss(moves, null, 3)).toBeNull()
    expect(stockMiss(moves, { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 50, z: 0 } }, 3)).toBeNull()
  })

  it('answers once per generated move list', () => {
    const moves = [rapid(10, 10, 15), feed(10, 10, 5)]
    expect(stockMiss(moves, BOX, 3)).toBe('above')
    ;(moves[1] as { z: number }).z = -5 // the same list object again: the answer is the cached one
    expect(stockMiss(moves, BOX, 3)).toBe('above')
    expect(stockMiss([...moves], BOX, 3)).toBeNull() // a new generation is a new list
  })
})
