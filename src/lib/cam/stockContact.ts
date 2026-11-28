// WO-3372: an operation whose cutting moves never touch the stock says so. A note, never a
// refusal: the operation still generates, posts and simulates exactly as before. This module only
// READS the moves a generation already made; it changes no toolpath and no G-code.
//
// "Touches" is decided against the stock box the setup cuts, with the tool's full radius around
// every cutting move, so the note is only shown when the tool certainly removes nothing: every
// cutting move is above the stock's top, or wholly outside the stock's sides. A move that might
// graze the stock counts as cutting. Material other operations already removed is not counted
// (the box is the whole stock), so the note can be missing where material was gone; it is never
// shown where the tool reaches stock.
//
// Picture review S1 (Feature Tour Pocket and Contour): where earlier operations took ALL of an
// operation's material its passes are dropped as air (restAir2d) and no cutting move is left at
// all. That case has its own two kinds (OperationMiss), decided from the moves alone by
// hasStockCut, the same test the post uses to post such an operation as one line (WO-2870).
import type { ToolpathMove, Vec3 } from '../../types'
import { effectiveMoveRole, isStockCuttingRole, motionRoleClass } from '../heights/moveRoles'

export interface StockBox { readonly min: Vec3; readonly max: Vec3 }

/** 'above': every cutting move is above the stock's top. 'outside': every cutting move is wholly
 *  beside the stock. null: it cuts (or there is nothing to judge). */
export type StockMiss = 'above' | 'outside' | null

/** What an operation's note can say. 'removed': the path has no cutting move because earlier
 *  operations of the setup already took the material. 'no-cut': it has no cutting move. */
export type OperationMiss = StockMiss | 'removed' | 'no-cut'

/** Lengths closer than this (mm) count as touching: a cut exactly at the stock top cuts nothing,
 *  one a micron into it is a cut. */
const EPS = 1e-6

interface Span { minX: number; maxX: number; minY: number; maxY: number; minZ: number }

/** The box a cutting move sweeps, from the previous point to this one. An arc's span is its whole
 *  circle (a few microseconds of care for an always-safe answer). */
function moveSpan(from: { x: number; y: number; z: number }, move: ToolpathMove): Span {
  let minX = Math.min(from.x, move.x), maxX = Math.max(from.x, move.x)
  let minY = Math.min(from.y, move.y), maxY = Math.max(from.y, move.y)
  if ((move.type === 'arc_cw' || move.type === 'arc_ccw') && Number.isFinite(move.cx) && Number.isFinite(move.cy)) {
    const r = Math.hypot(move.x - move.cx!, move.y - move.cy!)
    minX = Math.min(minX, move.cx! - r); maxX = Math.max(maxX, move.cx! + r)
    minY = Math.min(minY, move.cy! - r); maxY = Math.max(maxY, move.cy! + r)
  }
  return { minX, maxX, minY, maxY, minZ: Math.min(from.z, move.z) }
}

const cache = new WeakMap<readonly ToolpathMove[], Map<string, StockMiss>>()

/**
 * Whether the operation's cutting moves (every move but rapids) remove nothing from the stock box.
 * `toolRadius` is the cutter's radius in mm. Answers once per generated move list (cached by the
 * list itself, which a generation replaces), so drawing a row or card again costs nothing.
 */
export function stockMiss(moves: readonly ToolpathMove[] | undefined, box: StockBox | null, toolRadius: number): StockMiss {
  if (!moves || moves.length === 0 || box === null || !(toolRadius >= 0)) return null
  const key = `${box.min.x},${box.min.y},${box.min.z},${box.max.x},${box.max.y},${box.max.z},${toolRadius}`
  let byBox = cache.get(moves)
  const hit = byBox?.get(key)
  if (hit !== undefined) return hit
  const answer = judge(moves, box, toolRadius)
  if (!byBox) { byBox = new Map(); cache.set(moves, byBox) }
  byBox.set(key, answer)
  return answer
}

function judge(moves: readonly ToolpathMove[], box: StockBox, r: number): StockMiss {
  if (![box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z].every(Number.isFinite)) return null
  if (box.max.x - box.min.x <= EPS || box.max.y - box.min.y <= EPS || box.max.z - box.min.z <= EPS) return null
  let cutting = 0
  let overStock = false
  let at = moves[0]
  for (let i = 0; i < moves.length; i++) {
    const move = moves[i]
    if (![move.x, move.y, move.z].every(Number.isFinite)) return null
    const from = i === 0 ? move : at
    at = move
    if (move.type === 'rapid') continue
    cutting++
    const span = moveSpan(from, move)
    const besideX = span.maxX + r <= box.min.x + EPS || span.minX - r >= box.max.x - EPS
    const besideY = span.maxY + r <= box.min.y + EPS || span.minY - r >= box.max.y - EPS
    if (besideX || besideY) continue
    overStock = true
    if (span.minZ < box.max.z - EPS) return null
  }
  if (cutting === 0) return null
  return overStock ? 'above' : 'outside'
}

const cutCache = new WeakMap<readonly ToolpathMove[], boolean>()

/**
 * Whether this generated move list holds one move that removes stock. Rapids remove none; a link
 * only joins cuts and a fed traverse removes none either (the WO-2870 post rule: an operation whose
 * only fed moves are links or travel has nothing to cut). This is the one test the post and the
 * screens share, answered once per generated list.
 */
export function hasStockCut(moves: readonly ToolpathMove[] | undefined): boolean {
  if (!moves || moves.length === 0) return false
  let cut = cutCache.get(moves)
  if (cut === undefined) {
    cut = moves.some(m => m.type !== 'rapid' && m.role !== 'link'
      && isStockCuttingRole(motionRoleClass(effectiveMoveRole(m), m.motionRole)))
    cutCache.set(moves, cut)
  }
  return cut
}
