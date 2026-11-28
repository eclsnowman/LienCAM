import { materialById, MATERIAL_CATALOGUE, type CatalogueMaterial } from '../materials/catalogue'
import type { Project } from '../../types'
import type { PartAppearance } from '../../types/parts'
import { partLinksOf } from '../project/beds'
import { resolveOwningModelItemId } from '../cam/modelOrigin'
import { DEFAULT_RENDERED_SURFACE, RENDERED_METALS, type RenderedMetal, type RenderedSurface } from './renderedMaterials'

/** Model bodies share the owning Design part's appearance; imported parts own theirs directly. */
export function appearanceOwner(project: Project, id: string) {
  const row = project.geometry.find(g => g.id === id)
  // A mesh editor's wrapper is temporary. The STL/OBJ row remains the saved part
  // when that wrapper is removed on leaving Design.
  if (row && (row.format === 'stl' || row.format === 'obj')) return row
  const itemId = row ? row.partItemId ?? row.pendingModelItemId ?? resolveOwningModelItemId(row) : id
  return project.modelItems?.find(m => m.id === itemId) ?? row
}

/** The catalogue material a part with no material of its own uses: a recognized stock catalogue ID wins over
 * the Design document's material. Read only setups containing this part; use project order so changing the
 * active setup does not change the part's appearance. */
export function defaultPartMaterialEntry(project: Project, id: string): CatalogueMaterial {
  const owner = appearanceOwner(project, id)
  const rowIds = new Set(project.geometry.filter(g => appearanceOwner(project, g.id)?.id === owner?.id).map(g => g.id))
  for (const setup of project.setups) {
    if (!partLinksOf(project, setup).some(l => l.partId === owner?.id || rowIds.has(l.partId))) continue
    const material = materialById(setup.stock?.material)
    if (material) return material
  }
  return materialById(project.designSettings?.materialId) ?? MATERIAL_CATALOGUE[0]
}

export function defaultPartMaterial(project: Project, id: string): RenderedMetal {
  return defaultPartMaterialEntry(project, id).defaultRenderedLook
}

export function partRenderedSurface(project: Project, id: string): RenderedSurface {
  const owner = appearanceOwner(project, id)
  const color = project.geometry.find(g => g.id === id)?.color
    ?? (owner && 'color' in owner ? owner.color : undefined)
  // The part's own catalogue material, else an old saved look key, else the machining/document material.
  const chosen = materialById(owner?.materialId)
  const legacy = owner?.material && Object.hasOwn(RENDERED_METALS, owner.material) ? owner.material : undefined
  const entry = chosen ?? (legacy ? undefined : defaultPartMaterialEntry(project, id))
  return {
    ...DEFAULT_RENDERED_SURFACE,
    ...(entry?.defaultFinish ? { finish: entry.defaultFinish } : {}),
    ...owner?.finish,
    ...(color ? { color } : {}),
    metal: chosen?.defaultRenderedLook ?? legacy ?? entry!.defaultRenderedLook,
  }
}

export function withPartAppearance(project: Project, id: string, patch: Partial<PartAppearance>): Project {
  const owner = appearanceOwner(project, id)
  if (!owner) return project
  return {
    ...project,
    modelItems: project.modelItems?.map(m => m === owner ? { ...m, ...patch } : m),
    geometry: project.geometry.map(g => g === owner ? { ...g, ...patch } : g),
  }
}
