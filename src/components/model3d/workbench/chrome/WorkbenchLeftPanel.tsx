// WO-3300 (UI M2 W2-7a): the old page's left panel (model header, feature tree, bodies, parameters, inspect).
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { isFolderSuppressed } from '../../../../doc'
import { documentIdForProject } from '../../../../doc/documentHolder'
import { useCamStore } from '../../../../store'
import { PanelCollapseToggle } from '../../../common/CollapsiblePanel'
import { AppearancePanel } from '../../appearance'
import { bodyFeatureIds, liveBodyFeatureIds, featureLabel } from '../../bodyLineage'
import { BodyListPanel } from '../../BodyListPanel'
import { DrawingEntry } from '../../drawing/DrawingEntry'
import { MassPropertiesPanel } from '../../massProperties'
import { MeasurePanel } from '../../measure'
import { ModelWorkspaceHeader } from '../../ModelWorkspaceHeader'
import { ParametersTable } from '../../params'
import { nextTreeSketchPickNonce } from '../../runtime/previewTypes'
import type { WorkbenchScope } from '../../runtime/scope'
import { WORKBENCH_LEFT_PANEL_KEY, bodyColorFromHex, bodyColorToHex } from '../../runtime/workbenchBasics'
import { currentBodyOwnerForRenderedHit, treeDiagnosticText } from '../../runtime/workbenchDiagnostics'
import { SectionControls } from '../../section'
import { FeatureTree } from '../../tree'
import { StlEditTree } from '../../tree/StlEditTree'
import { VisibilityPanel } from '../../visibility'
import { isStlModelBodyId } from '../stlModelBody'
import { ChevronRight, ChevronDown } from 'lucide-react'
import type { ReactElement } from 'react'

export function WorkbenchLeftPanel({ w }: { w: Pick<WorkbenchScope, 'activeUi4Tool' | 'addModelItemAction' | 'anyPickModeArmed' | 'appearance' | 'appearanceStoreRef' | 'autosaveProjectId' | 'bodies' | 'bodyCamRowByBodyId' | 'bodyHandlesRef' | 'bridgeSessionRef' | 'clientRef' | 'collapsedFoldersRef' | 'currentLiveBodyIds' | 'customDensity' | 'dag' | 'dagVersion' | 'dialog' | 'disposeFeatureBody' | 'drawingBodies' | 'drawingSourceStatus' | 'editEntryFor' | 'featureCount' | 'finishModelItemWithLine' | 'folders' | 'foldersVersion' | 'handleCreateFolder' | 'handleDelete' | 'handleDeleteFolder' | 'handleExtrudeEndTargetTreePick' | 'handleMoveMarker' | 'handleMoveToFolder' | 'handleParamChanged' | 'handleParamDelete' | 'handleRenameFolder' | 'handleReorder' | 'handleShowBodyInCam' | 'handleToggleBodyVisible' | 'handleToggleFolderCollapse' | 'handleToggleFolderSuppress' | 'handleToggleHidden' | 'handleToggleSuppress' | 'hiddenGenesisIds' | 'isWorkbenchSectionCollapsed' | 'leftPanelCollapsed' | 'massBodyCandidateIds' | 'massBodyId' | 'massBusy' | 'massProps' | 'materialId' | 'measure' | 'measureFilterMode' | 'modelItemId' | 'modelStlColor' | 'modelStlMeshEdits' | 'openModelItemAction' | 'paramTable' | 'paramsVersion' | 'persistBodyColor' | 'refreshBodiesList' | 'renameModelItemAction' | 'runtimeState' | 'scheduler' | 'section' | 'selectOffsetPlaneSource' | 'selectedBodyIdsForVisibility' | 'selectedBodyRowId' | 'selectedFaceIdsForUi4' | 'selectedFacePickRef' | 'selectedId' | 'setActiveUi4Tool' | 'setCustomDensity' | 'setDialogState' | 'setHoveredTreeId' | 'setMassBodySelectId' | 'setMaterialId' | 'setMeasureFilterMode' | 'setSelectedBodyRowId' | 'setSelectedId' | 'setStlBodyVisible' | 'setStlSelection' | 'sketchMode' | 'stlBody' | 'stlBodyVisible' | 'stlDrawingBody' | 'stlInModel' | 'stlSelection' | 'toggleGenesisHidden' | 'toggleWorkbenchSection' | 'visibilityStoreRef' | 'workbenchText' | 'workspaceHeaderActiveItem' | 'workspaceHeaderItems'> }): ReactElement {
  const {
    activeUi4Tool, addModelItemAction, anyPickModeArmed, appearance, appearanceStoreRef, autosaveProjectId,
    bodies, bodyCamRowByBodyId, bodyHandlesRef, bridgeSessionRef, clientRef, collapsedFoldersRef,
    currentLiveBodyIds, customDensity, dag, dagVersion, dialog, disposeFeatureBody, drawingBodies,
    drawingSourceStatus, editEntryFor, featureCount, finishModelItemWithLine, folders, foldersVersion,
    handleCreateFolder, handleDelete, handleDeleteFolder, handleExtrudeEndTargetTreePick, handleMoveMarker,
    handleMoveToFolder, handleParamChanged, handleParamDelete, handleRenameFolder, handleReorder,
    handleShowBodyInCam, handleToggleBodyVisible, handleToggleFolderCollapse, handleToggleFolderSuppress,
    handleToggleHidden, handleToggleSuppress, hiddenGenesisIds, isWorkbenchSectionCollapsed,
    leftPanelCollapsed, massBodyCandidateIds, massBodyId, massBusy, massProps, materialId, measure,
    measureFilterMode, modelItemId, modelStlColor, modelStlMeshEdits, openModelItemAction, paramTable,
    paramsVersion, persistBodyColor, refreshBodiesList, renameModelItemAction, runtimeState, scheduler,
    section, selectOffsetPlaneSource, selectedBodyIdsForVisibility, selectedBodyRowId, selectedFaceIdsForUi4,
    selectedFacePickRef, selectedId, setActiveUi4Tool, setCustomDensity, setDialogState, setHoveredTreeId,
    setMassBodySelectId, setMaterialId, setMeasureFilterMode, setSelectedBodyRowId, setSelectedId,
    setStlBodyVisible, setStlSelection, sketchMode, stlBody, stlBodyVisible, stlDrawingBody, stlInModel, stlSelection,
    toggleGenesisHidden, toggleWorkbenchSection, visibilityStoreRef, workbenchText, workspaceHeaderActiveItem,
    workspaceHeaderItems
  } = w
  return (
      <aside data-testid="workbench-left-panel" className="panel-left" style={{ width: '100%', minWidth: 0 }}>
        {/* WO GEO-UNIFY-S1b (Operator finding): replaces the old floating
            "Editing: <name> [Finish]" banner (App.tsx's since-deleted
            .model-item-editing-banner) with a real row in this panel's own
            header -- rename/switch/new-model/Finish, all in one place that
            actually aligns with the panel it edits. */}
        <div style={{ display: 'flex', alignItems: 'stretch', flex: '0 0 auto', background: 'var(--bg-panel-alt)', borderBottom: '1px solid var(--border)' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <ModelWorkspaceHeader
              activeItem={workspaceHeaderActiveItem}
              items={workspaceHeaderItems}
              onRename={renameModelItemAction}
              onSwitch={openModelItemAction}
              onNewModel={addModelItemAction}
              onFinish={finishModelItemWithLine}
              finishShown={sketchMode.kind !== 'package'}
            />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', paddingRight: 4 }}>
            <PanelCollapseToggle
              panelKey={WORKBENCH_LEFT_PANEL_KEY}
              testId="workbench-left-panel-collapse"
              collapseTip="Collapse the design tree"
              expandTip="Expand the design tree"
            />
          </div>
        </div>
        {!leftPanelCollapsed && (
        <div className="panel-body">
          <div className="tree-section" data-testid="workbench-section-model">
            <div
              className="tree-section-header tree-section-header-btn"
              data-testid="workbench-section-model-header"
              data-ui78-sanctioned=""
              onClick={() => toggleWorkbenchSection('model')}
            >
              {workbenchText('SolidsWorkbenchPage.model2')}<span className="tree-count">{featureCount}</span>
              <span className="tree-section-header-chevron">
                {isWorkbenchSectionCollapsed('model') ? <ChevronRight size={11} /> : <ChevronDown size={11} />}
              </span>
            </div>
            {!isWorkbenchSectionCollapsed('model') && (
              <FeatureTree
                key={`${dagVersion}-${foldersVersion}`}
                dag={dag}
                scheduler={scheduler}
                chrome="flush"
                selectedId={selectedId}
                onSelect={(id) => {
                  if (handleExtrudeEndTargetTreePick(id)) return
                  setStlSelection(null)
                  if (
                    dag.getNode(id)?.kind === 'sketch' &&
                    (dialog.kind === 'extrude' || dialog.kind === 'revolve' || dialog.kind === 'sweep' || dialog.kind === 'loft')
                  ) {
                    setDialogState((current) => {
                      if (current.kind !== 'extrude' && current.kind !== 'revolve' && current.kind !== 'sweep' && current.kind !== 'loft') return current
                      return {
                        ...current,
                        treeSketchPick: {
                          sketchId: id,
                          nonce: nextTreeSketchPickNonce(),
                        },
                      }
                    })
                  }
                  const bodyIds = bodyFeatureIds(dag)
                  if (!bodyIds.includes(id)) {
                    setSelectedBodyRowId(null)
                    setSelectedId(id)
                    selectOffsetPlaneSource(id)
                    return
                  }
                  const currentBodyIds = liveBodyFeatureIds(dag, (candidateId) => bodyHandlesRef.current.has(candidateId))
                  const ownerId = currentBodyOwnerForRenderedHit(dag, id, currentBodyIds)
                  bridgeSessionRef.current?.selection.clearSelection()
                  selectedFacePickRef.current = null
                  setSelectedId(id)
                  setSelectedBodyRowId(ownerId)
                }}
                onHover={setHoveredTreeId}
                genesisVisibility={{
                  isVisible: (id) => !hiddenGenesisIds.includes(id),
                  onToggle: toggleGenesisHidden,
                }}
                suppress={{ onToggleSuppress: handleToggleSuppress }}
                hide={{ isHidden: (id) => dag.getNode(id)?.hidden === true, onToggleHidden: handleToggleHidden }}
                rollback={{ marker: dag.getRollbackMarker(), onMoveMarker: handleMoveMarker }}
                diagnosticText={treeDiagnosticText}
                reorder={{ checkReorder: (id, targetIndex) => dag.checkReorder(id, targetIndex), onReorder: handleReorder }}
                del={{ consumersOf: (id) => dag.transitiveConsumersOf(id), onDelete: handleDelete }}
                edit={{ editEntryFor }}
                folders={{
                  list: folders.list(),
                  folderOf: (id) => folders.folderOf(id),
                  isCollapsed: (id) => collapsedFoldersRef.current.has(id),
                  isFolderSuppressed: (id) => isFolderSuppressed(dag, folders, id),
                  onToggleCollapse: handleToggleFolderCollapse,
                  onCreateFolder: handleCreateFolder,
                  onRenameFolder: handleRenameFolder,
                  onDeleteFolder: handleDeleteFolder,
                  onMoveToFolder: handleMoveToFolder,
                  onToggleFolderSuppress: handleToggleFolderSuppress,
                }}
              />
            )}
            {!isWorkbenchSectionCollapsed('model') && stlBody !== null && (
              <StlEditTree records={modelStlMeshEdits ?? []} selectedId={selectedId}
                onSelect={(id) => { setSelectedId(id); setSelectedBodyRowId(null); setStlSelection(null) }}
                editEntryFor={editEntryFor} />
            )}
          </div>

          <div className="tree-section" data-testid="workbench-section-bodies">
            <div
              className="tree-section-header tree-section-header-btn"
              data-testid="workbench-section-bodies-header"
              data-ui78-sanctioned=""
              onClick={() => toggleWorkbenchSection('bodies')}
            >
              {workbenchText('SolidsWorkbenchPage.bodies')}<span className="tree-count">{bodies.length + (stlBody === null || stlInModel ? 0 : 1)}</span>
              <span className="tree-section-header-chevron">
                {isWorkbenchSectionCollapsed('bodies') ? <ChevronRight size={11} /> : <ChevronDown size={11} />}
              </span>
            </div>
            {!isWorkbenchSectionCollapsed('bodies') && (
              <BodyListPanel
                variant="embedded"
                // WO UI-25 (A3): color read fresh from the store every render so the
                // swatch follows appearanceStoreRef changes (setBodyColor's emit ->
                // bumpUi4Repaint -> this component re-renders, per the subscription
                // wired at the "ui4RepaintTick" effect above).
                bodies={[
                  ...bodies.map((b) => ({
                    ...b,
                    color: appearanceStoreRef.current.bodyColor(b.bodyId),
                    // NAV-BODY-ROW: gates BOTH the inline icon and the
                    // context-menu item off the same forward lookup.
                    hasCamRow: bodyCamRowByBodyId.has(b.bodyId),
                  })),
                  // WO-1935: the STL shown as a mesh-backed body.
                  ...(stlBody === null || stlInModel ? [] : [{
                    bodyId: stlBody.bodyId,
                    name: stlBody.name,
                    visible: stlBodyVisible,
                    color: bodyColorFromHex(modelStlColor),
                  }]),
                ]}
                selectedBodyId={stlSelection !== null && stlBody !== null ? stlBody.bodyId : (selectedBodyRowId ?? selectedId)}
                onSelect={(id) => {
                  if (isStlModelBodyId(id)) {
                    // WO-1935: the row selects the STL body whole.
                    bridgeSessionRef.current?.selection.clearSelection()
                    selectedFacePickRef.current = null
                    setSelectedId(null)
                    setSelectedBodyRowId(null)
                    setStlSelection({ kind: 'body', distance: 0 })
                    return
                  }
                  setStlSelection(null)
                  // BODY-ROW-SELECTION: this is the no-tool, no-Inspect path.
                  // Clear any stale subshape lock before promoting the row to
                  // a whole-solid viewport selection.
                  bridgeSessionRef.current?.selection.clearSelection()
                  selectedFacePickRef.current = null
                  setSelectedId(id)
                  setSelectedBodyRowId(id)
                }}
                onShowInCam={handleShowBodyInCam}
                // WO UI-56: routed through the persisted/undoable
                // handleToggleBodyVisible (SetHiddenCommand + fullResync)
                // instead of a direct setFeatureVisible+refreshBodiesList --
                // see that handler's own doc comment. fullResync's own
                // refreshBodiesList call (WO UI-25 A2's fix, now inside the
                // resync pass) still re-derives `bodies` so the checkbox's
                // `checked` prop reflects the flip.
                onToggleVisibility={(id) => {
                  if (isStlModelBodyId(id)) setStlBodyVisible((v) => !v)
                  else handleToggleBodyVisible(id)
                }}
                onDispose={(id) => {
                  // WO-1935: removing the STL body closes it in the Model
                  // screen; its CAM row (and its file) are untouched.
                  if (isStlModelBodyId(id)) {
                    useCamStore.getState().closeStlInModelScreen()
                    return
                  }
                  void (async () => {
                    await disposeFeatureBody(id)
                    refreshBodiesList()
                  })()
                }}
                onSetColor={(id, color) => {
                  if (isStlModelBodyId(id) && stlBody !== null) {
                    // WO-1935: the STL's display colour is its CAM row's own.
                    useCamStore.getState().updateGeometryColor(stlBody.geoId, bodyColorToHex(color))
                    return
                  }
                  appearanceStoreRef.current.setBodyColor(id, color)
                  persistBodyColor(id, color)
                }}
              />
            )}
          </div>

          {/* WO-2994 (WO-2750 Slice C): this item's technical drawings. */}
          <DrawingEntry
            modelItemId={modelItemId}
            documentId={documentIdForProject(autosaveProjectId, modelItemId)}
            bodies={drawingBodies}
            // WO-3092: the STL row (or a feature on it) selected means the STL - never the kernel body beside it.
            selectedId={stlSelection !== null && stlDrawingBody !== null ? stlDrawingBody.bodyId : (selectedBodyRowId ?? selectedId)}
            getClient={() => clientRef.current}
            getBodyHandle={(id) => bodyHandlesRef.current.get(id)}
            sourceStatus={drawingSourceStatus}
          />

          {/* WO UI-13B Scope item 1: named-parameter table (DOC-4 engine wiring). */}
          <div className="tree-section" data-testid="workbench-section-parameters">
            <div
              className="tree-section-header tree-section-header-btn"
              data-testid="workbench-section-parameters-header"
              data-ui78-sanctioned=""
              onClick={() => toggleWorkbenchSection('parameters')}
            >
              {workbenchText('SolidsWorkbenchPage.parameters')}<span className="tree-count">{paramTable.names().length}</span>
              <span className="tree-section-header-chevron">
                {isWorkbenchSectionCollapsed('parameters') ? <ChevronRight size={11} /> : <ChevronDown size={11} />}
              </span>
            </div>
            {!isWorkbenchSectionCollapsed('parameters') && (
              <div style={{ padding: '4px 10px 8px' }}>
                <ParametersTable paramTable={paramTable} version={paramsVersion} onChanged={handleParamChanged} onDeleteParameter={handleParamDelete} />
              </div>
            )}
          </div>

          {/* WO UI-13B Scope item 2: the UI-4 panel suite, always mounted (docked
              panel layout) -- the scanner's own workbench-test-id sweep expects
              measure-panel/appearance-panel/section-controls/visibility-panel
              present simultaneously on a plain page load, so these are never
              toggled in/out of the DOM; only WHICH tool drives canvas picks
              toggles. WO UI-18 (D1): collapsing this section DOES remove them
              from the DOM (same as the other three sections) -- the scanner
              sweep runs against the section's default-EXPANDED state. */}
          <div className="tree-section" data-testid="workbench-section-inspect">
            <div
              className="tree-section-header tree-section-header-btn"
              data-testid="workbench-section-inspect-header"
              data-ui78-sanctioned=""
              onClick={() => toggleWorkbenchSection('inspect')}
            >
              {workbenchText('SolidsWorkbenchPage.inspect')}<span className="tree-section-header-chevron">
                {isWorkbenchSectionCollapsed('inspect') ? <ChevronRight size={11} /> : <ChevronDown size={11} />}
              </span>
            </div>
            {!isWorkbenchSectionCollapsed('inspect') && (
            <div style={{ padding: '6px 10px 10px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  data-testid="workbench-ui4-tool-measure"
                  className="modal-btn modal-btn-ghost"
                  aria-pressed={activeUi4Tool === 'measure'}
                  style={{ background: activeUi4Tool === 'measure' ? 'var(--select-ui-bg)' : undefined }}
                  disabled={anyPickModeArmed}
                  onClick={() => setActiveUi4Tool((t) => (t === 'measure' ? 'none' : 'measure'))}
                >
                  {workbenchText('SolidsWorkbenchPage.measure')}</button>
                <button
                  type="button"
                  data-testid="workbench-ui4-tool-appearance"
                  className="modal-btn modal-btn-ghost"
                  aria-pressed={activeUi4Tool === 'appearance'}
                  style={{ background: activeUi4Tool === 'appearance' ? 'var(--select-ui-bg)' : undefined }}
                  disabled={anyPickModeArmed}
                  onClick={() => setActiveUi4Tool((t) => (t === 'appearance' ? 'none' : 'appearance'))}
                >
                  {workbenchText('SolidsWorkbenchPage.appearance')}</button>
                {activeUi4Tool === 'measure' &&
                  (['face', 'edge', 'vertex', 'body'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      data-testid={`workbench-measure-filter-${mode}`}
                      aria-pressed={measureFilterMode === mode}
                      className="modal-btn modal-btn-ghost"
                      style={{ textTransform: 'capitalize', background: measureFilterMode === mode ? 'var(--select-ui-bg)' : undefined }}
                      onClick={() => setMeasureFilterMode(mode)}
                    >
                      {mode}
                    </button>
                  ))}
              </div>
              <MeasurePanel state={measure.state} onModeChange={measure.setMode} onClear={measure.clear} />
              <AppearancePanel
                state={appearance.state}
                onFilterModeChange={appearance.setFilterMode}
                onColorChange={appearance.applyColor}
                onClear={appearance.clearColor}
              />
              <VisibilityPanel
                selectedFaceIds={selectedFaceIdsForUi4}
                selectedBodyIds={selectedBodyIdsForVisibility}
                isolateActive={visibilityStoreRef.current.isolateActive}
                onHideSelectedFaces={() => {
                  for (const id of selectedFaceIdsForUi4) visibilityStoreRef.current.setFaceHidden(id, true)
                }}
                onIsolateSelection={() => {
                  const store = visibilityStoreRef.current
                  if (store.isolateActive) {
                    store.clearIsolate()
                    return
                  }
                  const bodyIds =
                    selectedBodyIdsForVisibility.length > 0
                      ? selectedBodyIdsForVisibility
                      : selectedFaceIdsForUi4.length > 0 && measure.state.hoveredBodyId !== null
                        ? [measure.state.hoveredBodyId]
                        : []
                  if (bodyIds.length === 0) return
                  store.isolateIds(bodyIds, selectedFaceIdsForUi4)
                }}
                onClearIsolate={() => visibilityStoreRef.current.clearIsolate()}
                onShowAll={() => visibilityStoreRef.current.showAll()}
              />
              <SectionControls
                controller={section}
                canDrag={
                  runtimeState !== null &&
                  currentLiveBodyIds.length > 0 &&
                  (section.state.dragEnabled || (!anyPickModeArmed && activeUi4Tool === 'none'))
                }
              />
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ color: 'var(--text-muted)' }}>{workbenchText('SolidsWorkbenchPage.massBody')}</span>
                <select
                  data-testid="mass-body-select"
                  value={massBodyId ?? ''}
                  onChange={(e) => setMassBodySelectId(e.target.value === '' ? null : e.target.value)}
                  style={{ flex: 1 }}
                >
                  {massBodyCandidateIds.length === 0 && <option value="">{workbenchText('SolidsWorkbenchPage.none')}</option>}
                  {massBodyCandidateIds.map((id) => (
                    <option key={id} value={id}>
                      {featureLabel(dag, id)}
                    </option>
                  ))}
                </select>
              </div>
              <MassPropertiesPanel
                bodyId={massBodyId}
                materialId={materialId}
                customDensityGPerCm3={customDensity}
                onMaterialChange={setMaterialId}
                onCustomDensityChange={setCustomDensity}
                properties={massProps}
                busy={massBusy}
              />
            </div>
            )}
          </div>
        </div>
        )}
      </aside>
  )
}
