// WO-3309 (UI M2 W2-6b): what this lane adds to the New UI Sketch workspace. Import, Derive and
// Fit arcs in an Insert group; each opens its card in the Properties card. Export is the
// `sketch.export` command (File > Send out). Declares `sketch.import` for other lanes (Home > Import opens a drawing through it).
import { READY } from '../../commands/types'
import { CARD_MODAL_IDS, openCard, openFromAnywhere, openImportFromAnywhere, type SketchCard } from './cards'
import { SketchDeriveCard } from './DeriveCard'
import { SketchExportCard } from './ExportCard'
import { SketchFitArcsCard } from './FitArcsCard'
import { SketchImportCard } from './ImportCard'
import type { PropertiesCardRegistration, RegistryState, WorkspaceRegistration } from '../registry'
import './sketchImport.css'

const AREA = 'ui2-sketch-import.wo3309'
const key = <K extends string>(k: K) => `${AREA}:${k}` as const

const card = (id: SketchCard, order: number, titleKey: ReturnType<typeof key>, Component: PropertiesCardRegistration['Component']): PropertiesCardRegistration => ({
  id: `sketch-import.${id}`,
  workspace: 'sketch',
  kind: CARD_MODAL_IDS[id],
  order,
  titleKey,
  matches: (state: RegistryState) => state.activeModal === CARD_MODAL_IDS[id],
  Component,
})

export const registration: WorkspaceRegistration = {
  owner: 'sketch-import',
  ribbonGroups: [
    {
      id: 'sketch-import.insert',
      workspace: 'sketch',
      order: 700,
      captionKey: key('groupInsert'),
      actions: [
        { id: 'sketch-import.import', labelKey: key('import'), commandId: 'sketch.import', run: () => openCard('import') },
        { id: 'sketch-import.derive', labelKey: key('derive'), run: () => openCard('derive') },
        { id: 'sketch-import.fit-arcs', labelKey: key('fitArcs'), run: () => openCard('fitArcs') },
      ],
    },
  ],
  propertiesCards: [
    card('import', 100, key('importTitle'), SketchImportCard),
    card('fitArcs', 110, key('fitArcs'), SketchFitArcsCard),
    card('derive', 120, key('derive'), SketchDeriveCard),
    card('export', 130, key('exportTitle'), SketchExportCard),
  ],
  commands: [
    {
      id: 'sketch.import',
      labelKey: key('import'),
      helpKey: key('importHelp'),
      place: 'sketch',
      group: 'sketch-import.insert',
      kind: 'momentary',
      availability: () => READY,
      run: () => openImportFromAnywhere(),
    },
    {
      // M3 File/Help: Export lives in File > Send out (the ribbon's Output group is gone); the card is
      // the same one, opened in Sketch from anywhere.
      id: 'sketch.export',
      labelKey: key('export'),
      helpKey: key('exportHelp'),
      place: 'sketch',
      group: 'sketch-import.insert',
      kind: 'momentary',
      availability: () => READY,
      run: () => openFromAnywhere('export'),
    },
  ],
}
