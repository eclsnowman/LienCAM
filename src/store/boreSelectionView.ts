// View model for the operation card's Bore loop list (UI standard 10: screens
// read engine facts through the store, never from lib/cam directly).
import { boreLoopOmission, boreLoopSelection } from '../lib/cam/boreSelection'
import type { LoopData } from '../lib/cam/types'

/** The round loops a Bore picks when the person has picked none. */
export function boreAutoLoopIds(loops: readonly LoopData[]): string[] {
  return boreLoopSelection(loops, []).circles.map(loop => loop.id)
}

/**
 * The picked loops a Bore leaves out (not circular), each with its operator message. `numbered`
 * is the list the card shows, which gives an unnamed loop its "Loop n" number.
 */
export function boreOmittedLoops(loops: readonly LoopData[], picked: readonly string[], numbered: readonly { id: string }[]): { id: string; message: string }[] {
  return boreLoopSelection(loops, picked).omitted.map(loop => ({
    id: loop.id, message: boreLoopOmission(loop, numbered.findIndex(candidate => candidate.id === loop.id)),
  }))
}
