// UI M3 (A1): when removing a fixed stock re-sorts its parts into another stock (WO-1423 sends
// them to the catch-all Auto Stock), say so on the console, naming the parts and where they went,
// so a stock removed by accident is visible and Undo is the way back. Pure: the store posts it.
import { textFor } from '../i18n'
import type { Project } from '../types'
import { effectiveStockIdForCompute } from './stockAssignment'

const text = textFor('stock-removal.m3a1')

type NoticeProject = Pick<Project, 'geometry' | 'stocks' | 'sceneStock' | 'nests'>

function stockName(project: NoticeProject, id: string): string {
  return (project.sceneStock.fixedStocks ?? []).find(f => f.id === id)?.name
    ?? (project.sceneStock.autoStocks ?? []).find(a => a.id === id)?.name
    ?? (project.stocks ?? []).find(s => s.id === id)?.name
    ?? id
}

/** One line per stock the removed stock's parts moved to; none when it held no parts. */
export function stockRemovalMoveLines(before: NoticeProject, after: NoticeProject, removedId: string): string[] {
  const removed = stockName(before, removedId)
  const members = before.geometry.filter(g => g.stockId === removedId)
  const byTarget = new Map<string | undefined, string[]>()
  for (const member of members) {
    const now = after.geometry.find(g => g.id === member.id)
    if (!now) continue
    const target = effectiveStockIdForCompute(now, after.nests ?? [], after.stocks ?? [])
    byTarget.set(target, [...(byTarget.get(target) ?? []), member.name])
  }
  return [...byTarget].map(([target, parts]) => target === undefined
    ? text('partsWithoutStock', { stock: removed, parts: parts.join(', '), count: parts.length })
    : text('partsMoved', { stock: removed, parts: parts.join(', '), target: stockName(after, target), count: parts.length }))
}
