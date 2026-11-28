// WO-3294: the Setup lane's Properties cards, one per selection kind: a Part (position, rotation,
// lock), the Project (notes) and the picked faces and edges.
// The shell draws the card title from the registration; these are the card bodies, built from kit
// parts. Every edit goes through the store action the shipped panel calls.
import { Section, NumberField, PropRow, TextField, Toggle, Button } from '../../components/kit'
import { useText } from '../../i18n'
import { units } from '../../lib/units'
import { useCamStore } from '../../store'
import {
  buildPartCardModel, clearSelection, commitPartTransform, getViewport, duplicatePart, removePart,
} from '../../store/slices/setup'
import { stockIdOfSetup } from './setupStock'
import { buildSelectionRows, type SurfaceKind } from './selectionRows'
import type { PropertiesCardRegistration } from '../registry'
import { b8Key, setupKey } from './commands'
import { NestContextSection, NestSummaryCard } from './NestContextSection'
import { NestCard } from './NestCard'
import { SetupFormCard } from './SetupFormCard'
import { projectRow } from './projectRow'
import { useClampUi } from '../../components/workholding/ClampEditor'
import { useMemo } from 'react'
import { LayerCard, pickedLayer } from './layerCard'
import { ModelPartCard, pickedModelBody } from './modelPartCard'
import { BedCard, HoldDownCard, PartLinkCard, SetupObjectCard, TableGearCard, bedPicked, gearPicked, linkOfSelection } from './objectCards'
import { SummaryCard } from './SummaryCard'
import { folderSummary, operationFolderSummary, unownedStockSummary } from './selectionSummary'
import './setup.css'

const SURFACE_TEXT = {
  plane: 'surfacePlane', cylinder: 'surfaceCylinder', cone: 'surfaceCone', sphere: 'surfaceSphere', torus: 'surfaceTorus',
  bezier: 'surfaceBezier', bspline: 'surfaceBspline', revolution: 'surfaceRevolution', extrusion: 'surfaceExtrusion',
  offset: 'surfaceOffset', other: 'surfaceOther',
} as const satisfies Record<SurfaceKind, string>

const AXES = ['x', 'y', 'z'] as const
const AXIS_TEXT = { x: 'fieldX', y: 'fieldY', z: 'fieldZ' } as const

// ---------------------------------------------------------------- Part
export function PartCard() {
  const t = useText('ui2-setup.wo3294')
  const project = useCamStore(s => s.project)
  const id = useCamStore(s => s.viewer.selectedGeometryId)
  const model = useMemo(() => buildPartCardModel(project, id), [project, id])
  const geo = model === null ? undefined : project.geometry.find(g => g.id === model.id)
  if (model === null || geo === undefined) return null
  const store = useCamStore.getState()
  const lockReason = model.locked ? { ready: false as const, reason: setupKey('reasonLocked'), lock: true } : undefined
  return (
    <div className="ui2-card-body" data-testid="part-card">
      <NestContextSection />
      <PropRow label={t('fieldName')}>
        <TextField testId="part-name" ariaLabel={t('fieldName')} value={model.name} onChange={v => store.updateGeometryName(model.id, v)} />
      </PropRow>
      <PropRow label={t('fieldSize')}>
        <span data-testid="part-size" className="ui2-readout">
          {AXES.map(a => units.formatLength(model.size[a], { withUnit: false, trim: true })).join(' x ')} {units.unitLabel('length')}
        </span>
      </PropRow>
      <Section caption={t('secPosition')} defaultOpen>
        {AXES.map(axis => (
          <PropRow key={axis} label={t(AXIS_TEXT[axis])}>
            <NumberField
              testId={`part-position-${axis}`} ariaLabel={`${t('secPosition')} ${t(AXIS_TEXT[axis])}`}
              quantity="length" value={model.position[axis]} availability={lockReason}
              onChange={v => { if (v !== null) commitPartTransform(geo, 'position', axis, v) }}
            />
          </PropRow>
        ))}
      </Section>
      <Section caption={t('secRotation')} defaultOpen>
        {AXES.map(axis => (
          <PropRow key={axis} label={t(AXIS_TEXT[axis])}>
            <NumberField
              testId={`part-rotation-${axis}`} ariaLabel={`${t('secRotation')} ${t(AXIS_TEXT[axis])}`}
              quantity="angle" value={model.rotation[axis]} availability={lockReason}
              onChange={v => { if (v !== null) commitPartTransform(geo, 'rotation', axis, v) }}
            />
          </PropRow>
        ))}
      </Section>
      <Toggle testId="part-lock" ariaLabel={t('fieldLock')} label={t('fieldLock')} on={model.locked} onChange={on => store.setGeometryLocked(model.id, on)} />
      <div className="ui2-card-actions">
        {geo.format !== 'model' && <Button kind="momentary" form="small" label={t('menuDuplicate')} testId="part-duplicate" onPress={() => { void duplicatePart(geo) }} />}
        <Button
          kind="momentary" form="small" emphasis="danger" label={t('menuRemove')} testId="part-remove"
          onPress={() => {
            void store.requestConfirm({ title: t('removeTitle', { name: geo.name }), body: t('removeBody'), confirmLabel: t('removeAction', { name: geo.name }), cancelLabel: t('cancel'), tone: 'danger' })
              .then(ok => { if (ok) removePart(geo) })
          }}
        />
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- Setup
/** M3 B8: the setup's card is the plan page's (name, bed, work origin, stock, parts, holding; then
 *  the holding method and notes), in its own frame. */
export function SetupCard() {
  return <SetupObjectCard />
}

/** W3: a stock picked in the tree or the view opens the card of the setup that cuts it (the active
 *  setup first), whose Stock section is the one place a stock is edited. */
function stockOwner(s: ReturnType<typeof useCamStore.getState>): string | null {
  const id = s.viewer.selectedStockId
  if (id === null) return null
  const cutting = s.project.setups.filter(x => stockIdOfSetup(x) === id)
  return (cutting.find(x => x.id === s.project.activeSetupId) ?? cutting[0])?.id ?? null
}
export function StockOwnerCard() {
  const setupId = useCamStore(stockOwner)
  return setupId === null ? null : <SetupObjectCard setupId={setupId} />
}

// ---------------------------------------------------------------- Project notes
export function ProjectCard() {
  const t = useText('ui2-setup.wo3294')
  const name = useCamStore(s => s.project.name)
  const notes = useCamStore(s => s.project.notes ?? '')
  const store = useCamStore.getState()
  return (
    <div className="ui2-card-body" data-testid="project-card">
      <PropRow label={t('fieldName')}><TextField testId="project-name" ariaLabel={t('fieldName')} value={name} onChange={v => store.updateProjectMeta({ name: v })} /></PropRow>
      <PropRow label={t('fieldNotes')}>
        <textarea
          className="ui2-textarea" data-testid="project-notes" aria-label={t('fieldNotes')} placeholder={t('notesPlaceholder')}
          rows={8} value={notes} onChange={e => store.updateProjectMeta({ notes: e.currentTarget.value })}
        />
      </PropRow>
    </div>
  )
}

// ---------------------------------------------------------------- Picked faces and edges
export function SelectionCard() {
  const t = useText('ui2-setup.wo3294')
  const selections = useCamStore(s => s.viewer.brepSelections)
  const geometry = useCamStore(s => s.project.geometry)
  const rows = buildSelectionRows(selections, geometry)
  return (
    <div className="ui2-card-body" data-testid="selection-card">
      {rows.map((row, i) => (
        <div key={row.key} className="ui2-selection-row">
          <span className="ui2-readout" data-testid="selection-label">
            {row.geoName} · {row.kind === 'face'
              ? t('selectionFace', { index: row.index, surface: t(SURFACE_TEXT[row.surface ?? 'other']) })
              : t('selectionEdge', { index: row.index })}
            {row.areaMm2 !== undefined && ` · ${units.format('none', row.areaMm2, { precision: 2, withUnit: false })} ${units.unitLabel('length')}²`}
            {row.lengthMm !== undefined && ` · ${units.formatLength(row.lengthMm, { precision: 2 })}`}
            {row.normal !== undefined && ` · ${t('selectionNormal', { x: units.format('none', row.normal.x, { precision: 3, withUnit: false }), y: units.format('none', row.normal.y, { precision: 3, withUnit: false }), z: units.format('none', row.normal.z, { precision: 3, withUnit: false }) })}`}
          </span>
          <Button kind="momentary" form="icon" icon="close" label={t('selectionClear')} testId={`selection-clear-${i}`} onPress={() => clearSelection(selections[i])} />
        </div>
      ))}
      {rows.length > 1 && <Button kind="momentary" form="small" label={t('selectionClearAll')} testId="selection-clear-all" onPress={() => clearSelection(null)} />}
    </div>
  )
}

void getViewport

/** Main's Properties cascade shows the active setup only when nothing with a card of its own is selected
 *  (geometry, stock, nest, layer, folder, toolpath move, clamp or vise). An operation left active by the
 *  Toolpath tab has no card in Setup, so here it never hides the setup's (new-user audit 4: the Setup tab
 *  showed an operation in the old Properties form). */
function isSetupSelected(s: ReturnType<typeof useCamStore.getState>): boolean {
  const v = s.viewer
  return s.project.activeSetupId !== null && v.setupSelectionDismissed !== true
    && v.selectedGeometryId === null && v.selectedStockId === null && v.selectedNestId === null
    && v.selectedLayerId === null && v.selectedLayerGeoId === null && v.selectedFolderId === null
    && v.selectedMove === null && v.brepSelections.length === 0
    && useClampUi.getState().selectedClampId === null
    && s.activeModal !== 'new-nest'
}

// ---------------------------------------------------------------- registration
export const propertiesCards: readonly PropertiesCardRegistration[] = [
  {
    id: 'setup-summary', workspace: 'setup', kind: 'summary', order: 40, frame: 'own',
    matches: s => {
      const v = s.viewer
      if (v.selectedFolderId) return v.selectedFolderKind === 'geometry'
        ? folderSummary(s.project, v.selectedFolderId) !== null
        : operationFolderSummary(s.project, v.selectedFolderSetupId, v.selectedFolderId) !== null
      if (v.selectedStockId) return unownedStockSummary(s.project, v.selectedStockId) !== null
      return s.project.geometry.some(g => g.id === v.selectedGeometryId)
    },
    Component: SummaryCard,
  },
  {
    id: 'setup-work-origin', workspace: 'setup', kind: 'work-origin', order: 0, titleKey: setupKey('cardWorkOrigin'),
    matches: s => s.activeModal === 'new-setup' || s.activeModal === 'edit-setup', Component: SetupFormCard, frame: 'own',
  },
  {
    id: 'setup-nest', workspace: 'setup', kind: 'nest', order: 1, titleKey: setupKey('cardNest'),
    matches: s => s.activeModal === 'new-nest', Component: NestCard,
  },
  {
    id: 'setup-nest-summary', workspace: 'setup', kind: 'nest-summary', order: 14, titleKey: setupKey('cardNest'),
    matches: s => s.viewer.selectedNestId !== null || s.project.geometry.some(g => g.id === s.viewer.selectedGeometryId && !!g.ownerNestId), Component: NestSummaryCard,
  },
  // M3 B8: the plan page's objects (a bed, table gear, a hold-down, a part link), each in its own frame
  {
    id: 'setup-bed', workspace: 'setup', kind: 'bed', order: 4, titleKey: b8Key('secBed'),
    matches: () => bedPicked(), Component: BedCard, frame: 'own',
  },
  {
    id: 'setup-table-gear', workspace: 'setup', kind: 'table-gear', order: 12, titleKey: b8Key('tagOnTable'),
    matches: s => s.activeModal !== 'new-nest' && gearPicked(s, 'table'), Component: TableGearCard, frame: 'own',
  },
  {
    id: 'setup-hold-down', workspace: 'setup', kind: 'hold-down', order: 13, titleKey: b8Key('secPlacedOn'),
    matches: s => s.activeModal !== 'new-nest' && gearPicked(s, 'hold-down'), Component: HoldDownCard, frame: 'own',
  },
  {
    id: 'setup-part-link', workspace: 'setup', kind: 'part-link', order: 18, titleKey: b8Key('fieldPart'),
    matches: s => s.viewer.brepSelections.length === 0 && linkOfSelection(s.project, s.viewer.selectedGeometryId) !== null, Component: PartLinkCard, frame: 'own',
  },
  {
    id: 'setup-project', workspace: 'setup', kind: 'project', order: 5, titleKey: setupKey('cardProject'),
    matches: s => projectRow.isSelected(s), Component: ProjectCard,
  },
  {
    id: 'setup-selection', workspace: 'setup', kind: 'selection', order: 10, titleKey: setupKey('cardSelection'),
    matches: s => s.viewer.brepSelections.length > 0, Component: SelectionCard,
  },
  {
    id: 'setup-part', workspace: 'setup', kind: 'part', order: 20, titleKey: setupKey('cardPart'),
    matches: s => buildPartCardModel(s.project, s.viewer.selectedGeometryId) !== null, Component: PartCard,
  },
  {
    // part editor audit: a part with a solid gets a kit card, not the old Properties form
    id: 'setup-model-part', workspace: 'setup', kind: 'model-part', order: 21, titleKey: setupKey('cardPart'),
    matches: s => s.viewer.brepSelections.length === 0 && linkOfSelection(s.project, s.viewer.selectedGeometryId) === null && pickedModelBody(s) !== null,
    Component: ModelPartCard, frame: 'own',
  },
  {
    // review A-26: a picked layer gets a kit card, not the old Properties form
    id: 'setup-layer', workspace: 'setup', kind: 'layer', order: 22, titleKey: 'ui2-setup-tree.m3b1:layerCardSection',
    matches: s => pickedLayer(s) !== null, Component: LayerCard, frame: 'own',
  },
  {
    id: 'setup-setup', workspace: 'setup', kind: 'setup', order: 25, titleKey: setupKey('cardSetup'),
    matches: isSetupSelected,
    Component: SetupCard, frame: 'own',
  },
  {
    id: 'setup-stock', workspace: 'setup', kind: 'stock', order: 30, titleKey: setupKey('cardStock'),
    matches: s => stockOwner(s) !== null,
    Component: StockOwnerCard, frame: 'own',
  },
]
