// Compare the first program work offset against the active one; never change the program.
import { stripGcodeComments } from '../gcode/text'
import type { WcsId } from './types'
import { textFor } from '../../i18n'

const viewText = textFor('ui2-control-view.m3b13')

export interface ProgramStart {
  /** The first work offset word in the program, or null when it names none (it runs in the active one). */
  readonly wcs: WcsId | null
}

// a word starts the line or follows a non-letter (packed words: N10G21G90G55)
const WCS_WORD = /(?:^|[^A-Z])G0*5([4-9])(?![.\d])/i

/** The program's own start: its first work offset word. */
export function programStart(text: string): ProgramStart {
  let wcs: WcsId | null = null
  if (!text) return { wcs }
  let from = 0
  while (from <= text.length && wcs === null) {
    const end = text.indexOf('\n', from)
    const line = stripGcodeComments(text.slice(from, end === -1 ? text.length : end))
    if (line !== '') {
      if (wcs === null) {
        const w = WCS_WORD.exec(line)
        if (w) wcs = `G5${w[1]}` as WcsId
      }
    }
    if (end === -1) break
    from = end + 1
  }
  return { wcs }
}

export interface ProgramMismatch {
  /** The program cuts in this offset while another one is active now. */
  readonly wcs: { readonly program: WcsId; readonly active: WcsId } | null
}

/** Where the program's start differs from what the machine's screen shows now; null when it does not. */
export function programMismatch(start: ProgramStart, activeWcs: WcsId | null): ProgramMismatch | null {
  const wcs = start.wcs !== null && activeWcs !== null && start.wcs !== activeWcs ? { program: start.wcs, active: activeWcs } : null
  return wcs === null ? null : { wcs }
}

/** Architect 11-18: the one sentence for a program cutting in another work
 *  offset - the marked button's tooltip and Cycle Start's console line. */
export function wcsMismatchSentence(program: WcsId, active: WcsId): string {
  return viewText('mismatchWcs', { program, active })
}

/** The sentence for this program text against the active offset; null when they agree. */
export function programWcsMismatchSentence(programText: string | null, activeWcs: WcsId | null): string | null {
  const found = programMismatch(programStart(programText ?? ''), activeWcs)?.wcs
  return found ? wcsMismatchSentence(found.program, found.active) : null
}
