// Design tree (11-01): the reads and writes of the project's Design settings and named views. Each
// write is a new project object (saved with the file); a named view belongs to one part.
import { useCamStore } from '../../store'
import type { DesignSettings, NamedView, SavedCamera } from '../../types/designDoc'

const NO_VIEWS: readonly NamedView[] = Object.freeze([])
const NO_SETTINGS: DesignSettings = Object.freeze({})

export function useDesignSettings(): DesignSettings {
  return useCamStore(s => s.project.designSettings ?? NO_SETTINGS)
}

export function setDesignSettings(change: Partial<DesignSettings>): void {
  useCamStore.setState(s => ({
    project: { ...s.project, designSettings: { ...s.project.designSettings, ...change }, updatedAt: new Date().toISOString() },
  }))
}

export function useNamedViews(partId: string | null): readonly NamedView[] {
  return useCamStore(s => (partId === null ? undefined : s.project.namedViews?.[partId]) ?? NO_VIEWS)
}

function writeViews(partId: string, edit: (views: readonly NamedView[]) => readonly NamedView[]): void {
  useCamStore.setState(s => {
    const all = s.project.namedViews ?? {}
    const next = edit(all[partId] ?? NO_VIEWS)
    const { [partId]: _old, ...rest } = all
    return {
      project: { ...s.project, namedViews: next.length === 0 ? rest : { ...rest, [partId]: [...next] }, updatedAt: new Date().toISOString() },
    }
  })
}

/** The first "View n" not taken yet. */
export function nextViewName(views: readonly NamedView[], word: (n: number) => string): string {
  const taken = new Set(views.map(v => v.name))
  let n = views.length + 1
  while (taken.has(word(n))) n++
  return word(n)
}

export function addNamedView(partId: string, name: string, camera: SavedCamera): string {
  const id = `view-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  writeViews(partId, views => [...views, { id, name, camera }])
  return id
}

export function renameNamedView(partId: string, id: string, name: string): void {
  writeViews(partId, views => views.map(v => (v.id === id ? { ...v, name } : v)))
}

export function deleteNamedView(partId: string, id: string): void {
  writeViews(partId, views => views.filter(v => v.id !== id))
}
