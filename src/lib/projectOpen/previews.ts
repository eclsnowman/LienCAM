import { readRegisteredLocalData, writeRegisteredLocalData } from '../../store/persistedKeys'
import { projectThumbnail } from './host'

interface ProjectPreview { readonly id: string; readonly thumbnail: string }
// ~40-85 KB each; 12 covers Home Recents and keeps local storage far below its quota (app state shares it).
const LIMIT = 12
let cached: readonly ProjectPreview[] | undefined
const listeners = new Set<() => void>()

/** Browser job cards have project identities, not native file paths. Keep their pictures
 * separately from authored project data, undo and the save fingerprint. */
export function projectPreviews(): readonly ProjectPreview[] {
  if (cached !== undefined) return cached
  try {
    const parsed: unknown = JSON.parse(readRegisteredLocalData('projectPreviews') ?? '[]')
    cached = Array.isArray(parsed) ? parsed.filter((row): row is ProjectPreview =>
      row !== null && typeof row === 'object' && typeof row.id === 'string' &&
      projectThumbnail(row.thumbnail) !== undefined).slice(0, LIMIT) : []
  } catch { cached = [] }
  return cached
}

export function subscribeProjectPreviews(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** An absent file picture clears an older copy of that identity on Open. Storage being
 * unavailable must never stop a project from opening or saving. */
export function rememberProjectPreview(id: string, value: unknown): void {
  const thumbnail = projectThumbnail(value)
  const others = projectPreviews().filter(row => row.id !== id)
  cached = (thumbnail ? [{ id, thumbnail }, ...others] : others).slice(0, LIMIT)
  try { writeRegisteredLocalData('projectPreviews', JSON.stringify(cached)) } catch { /* this run only */ }
  for (const listener of [...listeners]) listener()
}
