// M3 (B2): the Show card's rows that every workspace with the 3D view shares. "In the view": stock,
// parts, fixtures and clamps, the machine (Setup and Design), work origin, and the grid with its
// spacing; then the fold-out rows: height planes, the section view and the nest seed outline. Rows
// that do not apply are left out, never greyed (a fixture row with no fixture, height planes with
// no operation, a seed outline with no nest). They set the store state the Display menu set.
import { useCamStore } from '../../store'
import { useUiPrefs } from '../../store/uiPrefs'
import { isWorkholdingGeometry } from '../../store/dispatchGeo'
import type { MessageKey } from '../../notices/types'
import type { RegistryState, ShowRowRegistration, Workspace } from '../registry'
import { sectionOnPatch } from './sectionRange'
import { SectionSettings } from './SectionControls'
import { GridSpacing, HeightPlanes, SeedOutline } from './showFolds'
import { contactShadingEnabled, setContactShadingEnabled, subscribeContactShading } from '../../lib/viewport/contactShadingPreferences'

const VIEW_3D: readonly Workspace[] = ['setup', 'sketch', 'toolpath', 'simulate']
/** Play draws the carved stock, the model and the fixtures with rows of its own, and (its M1 card) no grid or origin. */
const NOT_PLAY: readonly Workspace[] = ['setup', 'sketch', 'toolpath']
const k = (name: string): MessageKey => `ui2-shell.wo3285:${name}`

type Flag = 'showStock' | 'showWorkpiece' | 'showFixtures' | 'showMachine' | 'showAxes' | 'showGrid'
const flagRow = (id: Flag, workspace: readonly Workspace[], order: number, labelKey: MessageKey, extra: Partial<ShowRowRegistration> = {}): ShowRowRegistration => ({
  id: `view-${id}`, workspace, order, group: 'view', labelKey,
  isOn: s => s.viewer[id], toggle: () => useCamStore.getState().toggleViewerFlag(id), ...extra,
})

const hasFixtures = (s: RegistryState) => s.project.geometry.some(isWorkholdingGeometry) || (s.project.workholding?.instances?.length ?? 0) > 0

/** A fold-out row: its eye is not drawn; what it shows is in its Fold. */
const foldRow = (id: string, order: number, labelKey: MessageKey, Fold: ShowRowRegistration['Fold'], present?: ShowRowRegistration['present']): ShowRowRegistration => ({
  id, workspace: VIEW_3D, order, group: 'more', labelKey, Fold, ...(present ? { present } : {}),
  isOn: () => true, toggle: () => undefined,
})

export const VIEW_SHOW_ROWS: readonly ShowRowRegistration[] = [
  {
    id: 'view-edit-in-view', workspace: 'toolpath', order: 195, group: 'view', labelKey: k('editInView'),
    isOn: () => useUiPrefs.getState().editInView,
    toggle: () => useUiPrefs.getState().setEditInView(!useUiPrefs.getState().editInView),
    subscribe: notify => useUiPrefs.subscribe(notify),
  },
  flagRow('showStock', NOT_PLAY, 10, k('showStock')),
  flagRow('showWorkpiece', NOT_PLAY, 20, k('showParts')),
  flagRow('showFixtures', NOT_PLAY, 30, k('showFixtures'), { present: hasFixtures }),
  flagRow('showMachine', ['setup', 'sketch'], 40, k('showMachine')),
  flagRow('showAxes', NOT_PLAY, 170, k('showWorkOrigin')),
  flagRow('showGrid', NOT_PLAY, 180, k('showGrid'), { After: GridSpacing }),
  { ...foldRow('view-height-planes', 900, k('showPlanes'), HeightPlanes, s => s.project.setups.some(st => st.operations.length > 0)),
    toggleFold: true, isOn: s => s.viewer.showHeightPlanes, toggle: () => useCamStore.getState().toggleViewerFlag('showHeightPlanes') },
  { ...foldRow('view-section', 910, k('showSection'), SectionSettings),
    toggleFold: true, isOn: s => s.viewer.sectionEnabled, toggle: () => {
      const s = useCamStore.getState()
      s.setSectionView(sectionOnPatch(s.project, s.viewer, !s.viewer.sectionEnabled))
    } },
  foldRow('view-seed', 920, k('showSeed'), SeedOutline, s => (s.project.nests?.length ?? 0) > 0),
  // V2-CONTACT-AO: one checkbox, off by default, below the view rows (not counted in the header).
  {
    id: 'view-contact-shading', workspace: ['model', ...VIEW_3D], order: 950, group: 'more', labelKey: k('showContactShading'),
    isOn: () => contactShadingEnabled(),
    toggle: () => setContactShadingEnabled(!contactShadingEnabled()),
    subscribe: notify => subscribeContactShading(notify),
  },
]
