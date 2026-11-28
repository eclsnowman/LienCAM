// P1-H2 (TOOLPATH-SPEC H2, L5): feed height applies only where a vertical approach lands on
// uncut rough stock. Machined floors, open air and low links stay stock-aware and are never
// lifted to Feed.
import { expect, it } from 'vitest'
import type { ToolpathMove } from '../../types'
import { enforceOperationTravel } from '../../lib/heights/minimumTravelZ'
import { makeOp } from '../post/helpers'

const rapid = (x: number, z: number): ToolpathMove => ({ type: 'rapid', role: 'rapid', x, y: 0, z })
const helix = (x: number, z: number): ToolpathMove => ({ type: 'feed', role: 'helix', x, y: 0, z, feed: 300 })
const link = (x: number, z: number): ToolpathMove => ({ type: 'feed', role: 'link', x, y: 0, z, feed: 800 })
// Block top at Z 9, Top 0 + WCS 9, Feed 5 above it (Z 14), Retract 15 above (Z 24).
const heights = { ...makeOp().heights, topHeight: 0, feedHeight: 5, retractHeight: 15, clearanceHeight: 15 }
const roughStock = { stockBlock: { min: { x: 0, y: -20, z: 0 }, max: { x: 40, y: 20, z: 9 } }, toolRadius: 3 }

it('splits a rapid landing on uncut rough stock at Feed, and leaves machined floors, open air and low links rapid', () => {
  const moves: ToolpathMove[] = [rapid(10, 24), rapid(10, 10), helix(10.5, 8),
    link(20, 8.3), helix(20.5, 7),        // low link: never lifted to Feed
    rapid(20.5, 24), rapid(30, 24), rapid(30, 5), helix(30.5, 4), // machined floor below the block top
    rapid(30.5, 24), rapid(-10, 24), rapid(-10, 10), helix(-9.5, 8), // open air beside the block
    rapid(-9.5, 24), rapid(15, 24), { ...rapid(15, 9.5), preserveLinkGeometry: true }, helix(15.5, 8),
    rapid(15.5, 24)]
  for (const minimizeZTravel of [true, false]) {
    const out = enforceOperationTravel(moves, { ...heights, minimizeZTravel }, 9, 0, undefined, 'pocket_2d', roughStock)
    const at = (x: number, z: number) => out.findIndex(m => m.x === x && m.z === z)
    // Rough: rapid stops at Feed (14), then feeds to the original entry start.
    expect(out[at(10, 14)]).toMatchObject({ type: 'rapid' })
    expect(out[at(10, 10)]).toMatchObject({ type: 'feed', role: 'plunge' })
    // Machined floor and open air: the stock-aware rapid is unchanged.
    expect(out[at(30, 5)]).toMatchObject({ type: 'rapid' })
    expect(out[at(-10, 10)]).toMatchObject({ type: 'rapid' })
    // D12 / H1/E1: the live-stock proof already put this entry at its
    // material-top standoff. The original rough box must not turn it into feed.
    expect(out[at(15, 9.5)]).toMatchObject({ type: 'rapid', preserveLinkGeometry: true })
    expect(out.some(m => m.x === 15 && m.z === 14)).toBe(false)
    expect(out.some(m => m.z === 14 && (m.x === 30 || m.x === -10))).toBe(false)
    // L5: nothing is raised to Feed between engaged passes.
    expect(out[at(20, 8.3)]).toMatchObject({ role: 'link' })
    expect(out.some(m => m.x === 20.5 && m.z === 14)).toBe(false)
    // One shared rule, idempotent through the later post call (no stock there).
    expect(enforceOperationTravel(out, { ...heights, minimizeZTravel }, 9, 0, undefined, 'pocket_2d')).toEqual(out)
  }
})
