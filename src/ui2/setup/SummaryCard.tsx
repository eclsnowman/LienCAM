import type { ReactNode } from 'react'
import './summaryCard.css'
import { Button, Card, PropRow, Section, TextField } from '../../components/kit'
import { useText } from '../../i18n'
import { units } from '../../lib/units'
import { useCamStore } from '../../store'
import { isWorkholdingGeometry } from '../../store/dispatchGeo'
import { selectPart } from '../../store/slices/setup'
import { design } from '../context-menu/editPart'
import type { BoundingBox } from '../../types'
import { folderSummary, operationFolderSummary, summaryParts, unownedStockSummary, type SummaryPart } from './selectionSummary'

function Size({ box }: { box: BoundingBox | null | undefined }) {
  const t = useText('ui2-selection-summary')
  return <span className="ui2-readout">{box
    ? `${(['x', 'y', 'z'] as const).map(a => units.formatLength(box.max[a] - box.min[a], { withUnit: false, trim: true })).join(' x ')} ${units.unitLabel('length')}`
    : t('noSize')}</span>
}

function Counts({ parts, countParts = true }: { parts: readonly SummaryPart[]; countParts?: boolean }) {
  const t = useText('ui2-selection-summary')
  return <div className="ui2-summary-counts" data-testid="summary-counts">
    {countParts && <PropRow label={t('parts')}><span className="ui2-readout">{parts.length}</span></PropRow>}
    {(['bodies', 'loops', 'layers'] as const).map(key => <PropRow key={key} label={t(key)}><span className="ui2-readout">{parts.reduce((n, p) => n + p[key], 0)}</span></PropRow>)}
  </div>
}

function Uses({ part }: { part: SummaryPart }) {
  const t = useText('ui2-selection-summary')
  return <>
    <PropRow label={t('setups')}><span className="ui2-readout">{part.setups.join(', ') || t('none')}</span></PropRow>
    <PropRow label={t('stocks')}><span className="ui2-readout">{part.stocks.join(', ') || t('none')}</span></PropRow>
  </>
}

function PartList({ parts }: { parts: readonly SummaryPart[] }) {
  const t = useText('ui2-selection-summary')
  if (parts.length === 0) return null
  return <Section caption={t('parts')} defaultOpen>{parts.map(part => <div key={part.id}>
    <Button kind="momentary" form="text" emphasis="ghost" label={part.name} testId={`summary-part-${part.id}`}
      onPress={() => { if (part.geometryId) selectPart(part.geometryId); else design.editPart({ partId: part.id, partKind: 'model-item' }) }} />
    <PropRow label={t('size')}><Size box={part.box} /></PropRow>
    <Uses part={part} />
  </div>)}</Section>
}

/** Read-only facts for selections that have no existing property editor. */
export function SummaryCard() {
  const t = useText('ui2-selection-summary')
  const project = useCamStore(s => s.project)
  const viewer = useCamStore(s => s.viewer)
  useCamStore(s => s.appSettings.displayUnits)
  const store = useCamStore.getState()
  let title: string, kind: string, body: ReactNode
  if (viewer.selectedFolderKind === 'geometry' && viewer.selectedFolderId) {
    const model = folderSummary(project, viewer.selectedFolderId)
    if (!model) return null
    title = model.folder.name; kind = t('folder')
    body = <>
      <Section caption={t('contents')} defaultOpen>
        <PropRow label={t('name')}><TextField testId="summary-folder-name" ariaLabel={t('name')} value={title} onChange={v => { if (v.trim()) store.renameGeometryFolder(model.folder.id, v.trim()) }} /></PropRow>
        <Counts parts={model.parts} />
      </Section>
      <PartList parts={model.parts} />
    </>
  } else if (viewer.selectedFolderKind === 'operation' && viewer.selectedFolderId) {
    const model = operationFolderSummary(project, viewer.selectedFolderSetupId, viewer.selectedFolderId)
    if (!model) return null
    title = model.folder.name; kind = t('operationFolder')
    body = <Section caption={t('contents')} defaultOpen>
      <PropRow label={t('name')}><TextField testId="summary-folder-name" ariaLabel={t('name')} value={title} onChange={v => { if (v.trim()) store.renameOperationFolder(model.setup.id, model.folder.id, v.trim()) }} /></PropRow>
      <PropRow label={t('setup')}><span className="ui2-readout">{model.setup.name}</span></PropRow>
      <PropRow label={t('operations')}><span className="ui2-readout">{model.operations.length}</span></PropRow>
      <PropRow label={t('enabled')}><span className="ui2-readout">{model.operations.filter(o => o.enabled).length}</span></PropRow>
    </Section>
  } else if (viewer.selectedStockId) {
    const model = unownedStockSummary(project, viewer.selectedStockId)
    if (!model) return null
    title = model.stock.name; kind = t('stock')
    body = <>
      <Section caption={t('contents')} defaultOpen>
        <PropRow label={t('size')}><Size box={model.box} /></PropRow>
        <Counts parts={model.parts} />
        <PropRow label={t('setups')}><span className="ui2-readout">{t('none')}</span></PropRow>
      </Section>
      <PartList parts={model.parts} />
    </>
  } else {
    const geo = project.geometry.find(g => g.id === viewer.selectedGeometryId)
    if (!geo) return null
    const part = summaryParts(project, [geo])[0]
    title = geo.name; kind = t(isWorkholdingGeometry(geo) ? 'workholding' : geo.format === 'sketch' ? 'sketch' : 'part')
    body = <Section caption={t('contents')} defaultOpen>
      <PropRow label={t('size')}><Size box={part.box} /></PropRow>
      <Counts parts={[part]} countParts={false} />
      <Uses part={part} />
    </Section>
  }
  return <div className="ui2-setup-card ui2-objcard ui2-selection-summary" data-testid="selection-summary-card">
    <Card title={title} tag={{ label: kind, tone: 'accent' }}>
      <div className="ui2-card-body ui2-objcard-body">{body}</div>
    </Card>
  </div>
}
