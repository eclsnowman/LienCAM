// WO-3365 O2: this file no longer prints "LienCAM X is available ... https://" on the status
// line; the title-bar pill (updateOffer.ts) is the one update surface. What stays is the
// semver order the offer and electron/update/version.cjs share, and the launch delay.

export const RELEASE_CHECK_DELAY_MS = 3000

type Version = { core: string[]; pre: string[] }

function parseVersion(value: string): Version | null {
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/.exec(value)
  if (!match) return null
  const pre = match[4]?.split('.') ?? []
  if (pre.some(id => /^\d+$/.test(id) && id.length > 1 && id[0] === '0')) return null
  return { core: match.slice(1, 4), pre }
}

// Compare decimal strings without losing precision on long numeric identifiers.
function compareNumeric(a: string, b: string): number {
  return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0)
}

/** Semver precedence; build metadata has no effect, and invalid tags are ignored. */
export function compareVersions(a: string, b: string): number | null {
  const left = parseVersion(a), right = parseVersion(b)
  if (!left || !right) return null
  for (let i = 0; i < 3; i++) {
    const order = compareNumeric(left.core[i], right.core[i])
    if (order) return order
  }
  if (!left.pre.length || !right.pre.length) return Number(!left.pre.length) - Number(!right.pre.length)
  for (let i = 0; i < Math.max(left.pre.length, right.pre.length); i++) {
    const x = left.pre[i], y = right.pre[i]
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1
    if (x === y) continue
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y)
    return nx && ny ? compareNumeric(x, y) : nx !== ny ? (nx ? -1 : 1) : x < y ? -1 : 1
  }
  return 0
}
