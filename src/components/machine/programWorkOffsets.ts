import type { WcsId } from '../../lib/machine/types'

// Owner 11-18: the Work offsets card shows, by default, only the work offsets the loaded program
// runs in (plus the active one). This reads them from the program: every G54-G59 word outside a
// comment, and the work offset each staged setup names (a geometry program with no file text).
// G54.1 and other extended offsets are not one of the six and are not named.

const WCS: readonly WcsId[] = ['G54', 'G55', 'G56', 'G57', 'G58', 'G59']

/** The G54-G59 words a program's text uses, outside ( ) and ; comments. */
export function workOffsetsInText(text: string): Set<WcsId> {
  const found = new Set<WcsId>()
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\([^)]*\)?/g, ' ').replace(/;.*$/, '').toUpperCase()
    for (const m of line.matchAll(/G\s*(\d+(?:\.\d*)?)/g)) {
      const value = m[1]
      if (value.includes('.')) continue
      const n = Number(value)
      if (n >= 54 && n <= 59) found.add(`G${n}` as WcsId)
    }
  }
  return found
}

/** The work offsets a loaded program uses, in G54-G59 order, plus `active` (null: none). */
export function shownWorkOffsets(
  used: ReadonlySet<WcsId>,
  active: WcsId | null,
): WcsId[] {
  return WCS.filter((wcs) => used.has(wcs) || wcs === active)
}
