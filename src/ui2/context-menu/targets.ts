// M3 (B3): what a menu target is, read from the project: the object itself (for the commands), and
// the menu's title row ("Vise 1 · on the table"). Beds, links and gear are read through the M3
// contracts (src/lib/project/beds.ts), so a project without beds reads as one bed.
import { bedById, objectKey } from '../../lib/project/beds'
import type { ImportedGeometry, Operation, Project, Setup, WorkholdingDefinition, WorkholdingInstance } from '../../types'
import type { Bed, PartLink } from '../../types/beds'
import { partLinksOf } from '../../lib/project/beds'
import type { MenuTarget, RegistryState, WorkspaceRegistry } from '../registry/types'
import type { MessageKey } from '../../notices/types'
import { textFor } from '../../i18n'

export const AREA = 'ui2-context-menu.m3b3'
export const menuKey = (key: string): MessageKey => `${AREA}:${key}`

/** A stable key for a target (selection, tests, the open menu). */
export function objectKeyOf(target: MenuTarget): string {
  switch (target.kind) {
    case 'ribbon-action': return `ribbon-action:${target.workspace}:${target.actionId}`
    case 'part-folder': return `part-folder:${target.folderId}`
    case 'parts-section': return 'parts-section'
    case 'view': return 'view'
    case 'part-layer': return `part-layer:${target.geometryId}:${target.layerId}`
    case 'part-loop': return `part-loop:${target.geometryId}:${target.loopId}`
    case 'design-part': return `design-part:${target.partId}`
    default: return objectKey(target)
  }
}

type P = Pick<Project, 'beds' | 'setups' | 'machine' | 'geometry' | 'workholding' | 'modelItems' | 'geometryFolders'>

export const setupOf = (project: Pick<Project, 'setups'>, setupId: string): Setup | undefined => project.setups.find(s => s.id === setupId)
export const geometryOf = (project: Pick<Project, 'geometry'>, id: string): ImportedGeometry | undefined => project.geometry.find(g => g.id === id)
export const instanceOf = (project: Pick<Project, 'workholding'>, id: string): WorkholdingInstance | undefined =>
  project.workholding?.instances.find(i => i.id === id)
export const definitionOf = (project: Pick<Project, 'workholding'>, instance: WorkholdingInstance): WorkholdingDefinition | undefined =>
  project.workholding?.definitions.find(d => d.id === instance.definitionId)
export const operationOf = (project: Pick<Project, 'setups'>, setupId: string, opId: string): Operation | undefined =>
  setupOf(project, setupId)?.operations.find(o => o.id === opId)
export const linkOf = (project: P, setupId: string, linkId: string): PartLink | undefined => {
  const setup = setupOf(project, setupId)
  return setup === undefined ? undefined : partLinksOf(project, setup).find(l => l.id === linkId)
}

/** The part a part, a part link or a model-item link stands for (a geometry row), if any. */
export function partGeometry(project: P, target: MenuTarget): ImportedGeometry | undefined {
  if (target.kind === 'part') return target.partKind === 'geometry' ? geometryOf(project, target.partId) : undefined
  if (target.kind === 'part-link') {
    const link = linkOf(project, target.setupId, target.linkId)
    return link?.partKind === 'geometry' ? geometryOf(project, link.partId) : undefined
  }
  return undefined
}

export interface MenuTitle {
  /** A catalog key and its params; `name` is the object's own name. */
  readonly key: MessageKey
  readonly params: Readonly<Record<string, string>>
  /** The name is this catalog key's words (a ribbon tool's label). */
  readonly nameKey?: MessageKey
  readonly icon?: string
}

const partName = (project: P, partId: string, kind: PartLink['partKind']): string =>
  (kind === 'geometry' ? geometryOf(project, partId)?.name : project.modelItems?.find(m => m.id === partId)?.name) ?? partId

/** The title row of a menu on `target`; null when the object is gone (no menu then). */
export function menuTitle(state: RegistryState, target: MenuTarget, registry: WorkspaceRegistry): MenuTitle | null {
  const project = state.project
  const setupName = (id: string) => setupOf(project, id)?.name
  switch (target.kind) {
    case 'project': return { key: menuKey('titlePlain'), params: { name: project.name } }
    case 'view': return { key: menuKey('titleView'), params: {} }
    case 'bed': {
      const bed: Bed | null = bedById(project, target.bedId)
      return bed === null ? null : { key: menuKey('titlePlain'), params: { name: bed.name }, icon: 'stock-fixed' }
    }
    case 'table-item': case 'hold-down': {
      const inst = instanceOf(project, target.instanceId)
      if (inst === undefined) return null
      const def = definitionOf(project, inst)
      const name = def?.name ?? inst.id
      const icon = def?.kind === 'clamp' ? 'clamps' : def?.kind === 'fixture' ? 'fixture' : 'vise'
      if (target.kind === 'table-item') return { key: menuKey('titleOnTable'), params: { name }, icon }
      const setup = setupName(target.setupId)
      return setup === undefined ? null : { key: menuKey('titleOnSetup'), params: { name, setup }, icon }
    }
    case 'setup': {
      const name = setupName(target.setupId)
      return name === undefined ? null : { key: menuKey('titlePlain'), params: { name }, icon: 'setup-new' }
    }
    case 'work-origin': {
      const setup = setupName(target.setupId)
      return setup === undefined ? null : { key: menuKey('titleWorkOrigin'), params: { setup }, icon: 'work-origin' }
    }
    case 'stock': {
      const setup = setupName(target.setupId)
      return setup === undefined ? null : { key: menuKey('titleStock'), params: { setup }, icon: 'stock-fixed' }
    }
    case 'part-link': {
      const link = linkOf(project, target.setupId, target.linkId)
      const setup = setupName(target.setupId)
      return link === undefined || setup === undefined ? null
        : { key: menuKey('titleInSetup'), params: { name: partName(project, link.partId, link.partKind), setup }, icon: 'import-part' }
    }
    case 'operation': {
      const op = operationOf(project, target.setupId, target.operationId)
      return op === undefined ? null : { key: menuKey('titlePlain'), params: { name: op.name } }
    }
    case 'part': {
      const known = target.partKind === 'geometry' ? geometryOf(project, target.partId) !== undefined : project.modelItems?.some(m => m.id === target.partId) === true
      return known ? { key: menuKey('titlePlain'), params: { name: partName(project, target.partId, target.partKind) }, icon: 'import-part' } : null
    }
    case 'design-part': {
      const name = target.partKind === 'model-item' ? project.modelItems?.find(m => m.id === target.partId)?.name : geometryOf(project, target.partId.split('/')[0])?.name
      return name === undefined ? null : { key: menuKey('titlePlain'), params: { name }, icon: 'import-part' }
    }
    case 'part-folder': {
      const folder = project.geometryFolders?.find(f => f.id === target.folderId)
      return folder === undefined ? null : { key: menuKey('titlePlain'), params: { name: folder.name }, icon: 'block' }
    }
    case 'part-layer': {
      const layer = geometryOf(project, target.geometryId)?.layers2d?.find(l => l.id === target.layerId)
      return layer === undefined ? null : { key: menuKey('titlePlain'), params: { name: layer.name }, icon: 'layer' }
    }
    case 'part-loop': {
      const loop = geometryOf(project, target.geometryId)?.loops?.find(l => l.id === target.loopId)
      return loop === undefined ? null : { key: menuKey('titlePlain'), params: { name: loop.name ?? loop.type } }
    }
    case 'parts-section': return { key: menuKey('titlePlain'), params: { name: textFor('ui2-setup.wo3294')('sectionParts') }, icon: 'import-part' }
    case 'ribbon-action': {
      const place = registry.ribbonPlaces().find(p => p.action.id === target.actionId)
      return place === undefined ? null : { key: menuKey('titlePlain'), params: {}, nameKey: place.action.labelKey, icon: place.action.icon }
    }
  }
}
