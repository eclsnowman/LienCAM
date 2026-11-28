// M3 (B3): a right-click selects what it opens on, as a left click on its row would, so the menu
// and the rest of the screen (the lit row, the view, Properties) talk about the same object. Each
// kind uses the selection the tree already uses for it.
import { useCamStore } from '../../store'
import { getViewport, selectPart } from '../../store/slices/setup'
import { focusBed } from '../beds/bedMachineSync'
import type { MenuTarget } from '../registry/types'
import { selectOperation } from '../toolpath/actions'
import { definitionOf, instanceOf, linkOf, setupOf } from './targets'

const store = () => useCamStore.getState()

function selectSetup(setupId: string): void {
  const s = store()
  s.setSelectedStock(null); s.setActiveSetup(setupId); s.setSelectedGeometry(null); getViewport()?.setSelectedPart?.(null)
}

/** Select `target` the way its tree row's click does. */
export function selectTarget(target: MenuTarget): void {
  const s = store()
  const project = s.project
  switch (target.kind) {
    case 'bed': {
      focusBed(target.bedId)
      return
    }
    case 'setup':
      selectSetup(target.setupId)
      return
    case 'work-origin':
      if (project.activeSetupId !== target.setupId) s.setActiveSetup(target.setupId)
      return
    case 'stock': {
      const id = setupOf(project, target.setupId)?.wcs.stockId
      if (project.activeSetupId !== target.setupId) s.setActiveSetup(target.setupId)
      if (id) s.setSelectedStock(id)
      return
    }
    case 'table-item': case 'hold-down': {
      // gear is selected through its fixed body, as the view selects it
      const inst = instanceOf(project, target.instanceId)
      const def = inst === undefined ? undefined : definitionOf(project, inst)
      const body = def?.components.find(c => !c.joint) ?? def?.components[0]
      if (body?.geometryId) selectPart(body.geometryId)
      return
    }
    case 'part-link': {
      const link = linkOf(project, target.setupId, target.linkId)
      if (link?.partKind === 'geometry') selectPart(link.partId)
      return
    }
    case 'part':
      if (target.partKind === 'geometry') selectPart(target.partId)
      return
    case 'operation':
      selectOperation(target.setupId, target.operationId)
      return
    case 'part-layer':
      s.setSelectedLayer(target.layerId, target.geometryId)
      return
    case 'part-folder':
      s.setSelectedFolder(target.folderId, 'geometry')
      return
    default:
      return
  }
}
