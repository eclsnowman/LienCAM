// Design tree gaps (11-01): one Inspect tool's panel for the New UI's Inspect card. The same panels
// and handlers the old page's Inspect and Parameters sections draw (WorkbenchLeftPanel), one tool at
// a time, so nothing is rebuilt: Measure (with its face/edge/vertex/body filter), Section, Mass
// properties (with its body choice), Appearance and the parameter table.
import type { ReactElement } from 'react'
import { AppearancePanel } from '../../appearance'
import { featureLabel } from '../../bodyLineage'
import { MassPropertiesPanel } from '../../massProperties'
import { MeasurePanel } from '../../measure'
import { ParametersTable } from '../../params'
import type { InspectTool } from '../../runtime/inspectSlot'
import type { WorkbenchScope } from '../../runtime/scope'
import { SectionCardControls } from '../../section'
import { PropRow, Select } from '../../../kit'
import './inspectBody.css'
import { useOpenPartId } from '../../../../ui2/model/openPart'
import { useCamStore } from '../../../../store'

type InspectScope = Pick<WorkbenchScope, 'activeUi4Tool' | 'anyPickModeArmed' | 'appearance' | 'currentLiveBodyIds' | 'customDensity' | 'dag'
  | 'handleParamChanged' | 'handleParamDelete' | 'massBodyCandidateIds' | 'massBodyId' | 'massBusy' | 'massProps' | 'materialId' | 'measure'
  | 'measureFilterMode' | 'paramTable' | 'paramsVersion' | 'runtimeState' | 'section' | 'setCustomDensity' | 'setMassBodySelectId'
  | 'setMaterialId' | 'setMeasureFilterMode' | 'workbenchText'>

export function WorkbenchInspectBody({ w, tool }: { w: InspectScope; tool: InspectTool }): ReactElement {
  const { workbenchText } = w
  const openPartId = useOpenPartId()
  const selectedPartId = useCamStore(s => s.viewer.selectedGeometryId)
  const meshPartId = useCamStore(s => s.modelStlGeoId)
  return (
    <div className="model-inspect-body" data-testid={`model-inspect-${tool}`}>
      {tool === 'measure' && (
        <>
          <div className="model-inspect-filters">
            {(['face', 'edge', 'vertex', 'body'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                data-testid={`model-inspect-measure-filter-${mode}`}
                aria-pressed={w.measureFilterMode === mode}
                className="modal-btn modal-btn-ghost model-inspect-filter"
                onClick={() => w.setMeasureFilterMode(mode)}
              >
                {mode}
              </button>
            ))}
          </div>
          <MeasurePanel state={w.measure.state} onModeChange={w.measure.setMode} onClear={w.measure.clear} />
        </>
      )}
      {tool === 'appearance' && (
        <AppearancePanel
          partId={meshPartId ?? openPartId ?? selectedPartId}
          state={w.appearance.state}
          onFilterModeChange={w.appearance.setFilterMode}
          onColorChange={w.appearance.applyColor}
          onClear={w.appearance.clearColor}
        />
      )}
      {tool === 'section' && (
        <SectionCardControls
          controller={w.section}
          canDrag={w.runtimeState !== null && w.currentLiveBodyIds.length > 0 && (w.section.state.dragEnabled || (!w.anyPickModeArmed && w.activeUi4Tool === 'none'))}
        />
      )}
      {tool === 'mass' && (
        <>
          <PropRow label={workbenchText('SolidsWorkbenchPage.massBody')}>
          <Select
            testId="model-inspect-mass-body"
            ariaLabel={workbenchText('SolidsWorkbenchPage.massBody')}
            value={w.massBodyId ?? ''}
            options={w.massBodyCandidateIds.length === 0
              ? [{ value: '', label: workbenchText('SolidsWorkbenchPage.none') }]
              : w.massBodyCandidateIds.map((id) => ({ value: id, label: featureLabel(w.dag, id) }))}
            onChange={(v) => w.setMassBodySelectId(v === '' ? null : v)}
          />
          </PropRow>
          <MassPropertiesPanel
            bodyId={w.massBodyId}
            materialId={w.materialId}
            customDensityGPerCm3={w.customDensity}
            onMaterialChange={w.setMaterialId}
            onCustomDensityChange={w.setCustomDensity}
            properties={w.massProps}
            busy={w.massBusy}
          />
        </>
      )}
      {tool === 'parameters' && (
        <ParametersTable heading={false} paramTable={w.paramTable} version={w.paramsVersion} onChanged={w.handleParamChanged} onDeleteParameter={w.handleParamDelete} />
      )}
    </div>
  )
}
