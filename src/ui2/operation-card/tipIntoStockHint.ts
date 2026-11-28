// P1-129 (owner 11-25 21:35Z): a Chamfer whose V tip cuts full depth into material no earlier
// operation removed shows a warning sign on its card, the loops named in its hover words (the owner's
// UI rule, P11-10: a sign, the words on hover, no printed caption). The cut is unchanged.
import { resolveMessage, type MessageKey } from '../../notices'
import { units } from '../../lib/units'
import type { ImportedGeometry, Loop2D, Operation } from '../../types'
import { chamferLoopType, holeFeatureLoopIds } from '../../lib/project/holeFeatureLoops'

const word = (key: string, params?: Readonly<Record<string, string | number>>) =>
  resolveMessage(`ui2-operation-card.wo3295:${key}` as MessageKey, params)

/** A loop as the card's own loop list names it; a plain round hole by its size. */
function loopLabel(loop: Loop2D, index: number, holeIds: ReadonlySet<string>): string {
  const name = loop.name?.trim()
  if (name) return name
  if (chamferLoopType(loop, holeIds) === 'hole' && loop.points.length > 2) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const p of loop.points) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y) }
    const w = maxX - minX
    const h = maxY - minY
    if (w > 0 && Math.abs(w - h) <= 0.02 * Math.max(w, h)) return word('card.tipUncutHole', { size: units.formatLength(w, { trim: true }) })
  }
  return word('card.loop', { index: index + 1 })
}

/** The sign's hover words for this operation, or null when it has no sign. */
export function tipIntoStockText(
  op: Pick<Operation, 'type' | 'status' | 'tipIntoStock' | 'params'>,
  geometry: readonly Pick<ImportedGeometry, 'id' | 'loops' | 'layers2d'>[],
): string | null {
  const found = op.tipIntoStock
  if (op.type !== 'chamfer' || op.status !== 'ready' || !Array.isArray(found?.loopIds) ||
    found.loopIds.length === 0 || !found.loopIds.every(id => typeof id === 'string')) return null
  const source = geometry.find(g => g.id === String(op.params.geometryId ?? ''))
  const loops = source?.loops ?? []
  const holeIds = holeFeatureLoopIds(source)
  // same labels counted once each: "Ø6 hole × 4, Ø10 hole"
  const counts = new Map<string, number>()
  for (const id of found.loopIds) {
    const index = loops.findIndex(loop => loop.id === id)
    const label = index >= 0 ? loopLabel(loops[index], index, holeIds) : word('card.loop', { index: counts.size + 1 })
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  const where = [...counts].map(([label, n]) => (n > 1 ? `${label} × ${n}` : label)).join(', ')
  return word('card.tipUncut', { where })
}
