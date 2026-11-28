import { useUiPrefs } from '../../store/uiPrefs'
import { unitPrefsFrom } from '../../lib/units/format/appPrefs'
import { boreAutoLoopIds, boreOmittedLoops } from '../../store/boreSelectionView'
import { linkingNotesOf } from './linkingNotes'
import { geometryDisplayName, pickedFaceDisplayName } from '../../lib/operatorLabels'
// WO-3295 (UI M2 W2-2a): the Operation card. One card for every operation type the schema list
// holds, creating and editing alike: the fields come from the type's parameter schema
// (src/lib/opschema), drawn by the schema renderer in spec 6.4 order, with the card's own parts
// in the sections they belong to - the tool picker and drawing under Tool, the source and loops
// under Geometry, the height figure and its "How was this calculated" row under Heights, the
// feeds under Feeds, and a folded Diagnostics section for adaptive clearing. The header pill
// gives the operation's state and its reason. Every store change goes through
// src/store/slices/toolpaths.ts, so a field stores what today's editors store.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Button, Card, NumberField, PropRow, Section, Segmented, Select, TextField, Toggle, Tooltip, fullTextTip } from '../../components/kit'
import { OpSchemaForm } from '../../components/opschema'
import { ResolvedHeightPlanInspector } from '../../components/cam/ResolvedHeightPlanInspector'
import type { Availability } from '../../commands/types'
import {
  heightAuthoringKeys, opSchema, readValues, type OpSchema, type ParamDecl, type ParamGroup, type ParamValue, type ParamValues,
  type StoredOperation,
} from '../../lib/opschema'
import { schemaFor } from '../../lib/opschema/schemas'
import { THREAD_PRESET_CHOICES, THREAD_PRESET_KEY } from '../../lib/opschema/schemas/2d/threadMill'
import { RUN_MACRO_KEY } from '../../lib/opschema/schemas/2d/machineActions'
import { resolveMessage, type MessageKey } from '../../notices'
import { NO_VALUE, units } from '../../lib/units'
import { useCamStore } from '../../store'
import { contourAutoFloors } from '../../lib/project/contourSideDefault'
import { textFor } from '../../i18n'
import {
  draftFlatHeights, draftReadiness, editMachineAction, editStoredFeed, editStoredFlatHeights, editStoredOperation, feedsOf,
  editStoredLoops, flatPickValue, geometryChoices, type GeometryChoice, loadSourceChains, reauthorsOnCard, isMachineActionKind, previewOperation, selectedItem, solidChoices,
  storedFlatHeights, type FlatHeightAt, type FlatPartHeights,
} from '../../store/slices/toolpaths'
import { callableMachineMacros, machineActionLabel, type HeightPlaneName, type ImportedGeometry, type Loop2D, type MachineAction, type Operation, type Tool } from '../../types'
import type { ResolvedHeightPlanV2 } from '../../lib/cam/smartHeights/types'
import {
  addToolsForLiveDraft, cancelOperationCreate, createFromDraft, editLiveDraft, editLiveFlatPicks, openWholePartRough, pickLiveBores, pickLiveFloor, pickLiveModelReferences, selectLiveDraftLoops, useOperationCreateTarget, type CreateTarget,
} from './createTarget'
import { iconOf } from './icons'
import { readableInternalIds } from '../../lib/operatorLabels'
import { NEW_TOOL_TYPES, STARTER_SET, newToolTypeFor, type NewToolSpec, type NewToolType } from './starterTools'
import { operationState } from './operationState'
import { isNoDeckRefusal, plainReason } from './plainReason'
import { planeNote, shownHeights } from './heights'
import { FACE_EDGE_TYPES, faceSolids, floorFace, floorInsidePart, isFloorPick, pickableSolids, plainFaceError, startFloorPick, type FloorPicked, type ModelFacePicked } from './facePick'
import { operationTarget, type OperationTarget } from './target'
import { openFullEditor } from './route'
import { ReferencePlaneSlot } from './datumSlot'
import { SECTION_TYPES, sectionHasOpening, sectionSolids, sectionZRange, takeSection } from './section'
import { detectedBores, detectedHoles, findBores, findHoles, holeGroups, holesForDrill, showPickedHoles, startHolePick } from './holes'
import { flatDrillHolesOf, holesSmallerThanDrill } from '../../store/slices/toolpaths'
import { draftEdgeChainGeometry, draftModelReferences, drillTappedThreads, edgeChainSolids, MODEL_BORE_BINDING, modelDrillTargetsReference, picksModelEdges } from '../../store/slices/cardModelReferences'
import { startEdgeChainPick, type EdgeChainPickSession, type EdgeChainPickState } from './edgePick'
import type { ModelBoreBinding } from '../../store/modelBoreAuthoring'
import type { ModelReference } from '../../store/slices/cardModelReferences'
import { chamferAutoClosedSide, chamferAutoOpenSide } from '../../store/slices/toolpaths'
import { chamferLoopType, holeFeatureLoopIds } from '../../lib/project/holeFeatureLoops'
import './opcard.css'
import { WarnSign } from '../../components/kit/inputs/WarnSign'
import { playOperation } from '../toolpath/play'
import { useStockMissNote } from '../toolpath/stockMissNote'
import { useOperationPostNotes } from '../toolpath/operationPostNotes'
import { cornerLoadText, switchPocketToAdaptive } from './cornerLoadHint'
import { chamferTipWarning } from './chamferTipHint'
import { tipIntoStockText } from './tipIntoStockHint'
import { cornerToolNote } from '../toolpath/cornerGapPick'

const AREA = 'ui2-operation-card.wo3295'
const word = (key: string, params?: Readonly<Record<string, string | number>>) => resolveMessage(`${AREA}:${key}` as MessageKey, params)
/** The full editor's own words, where the card's face pick says the same thing. */
const dialogText = textFor('cam-operations-new-operation')

// ─────────────────────────────────────────────────────────────── slots

interface SlotProps {
  readonly op: StoredOperation
  readonly opType: string
  onChange(key: string, value: ParamValue): void
  onLoops(loopIds: readonly string[]): void
  /** A stored operation: opens it in the full editor. */
  readonly onEdit?: () => void
  /** Creating (M3 B11): adds tools from the card and picks one. */
  readonly onNewTools?: (specs: readonly NewToolSpec[]) => void
  /** Creating (M3 B11): a face picked on the part becomes the source and the bottom of cut. */
  readonly onFloor?: (floor: FloorPicked) => void
  /** WO-3388 slice 3, creating: a pick on a modelled part (a face, the found holes) makes the part
   *  the source and keeps the model references the window's Save writes for it. */
  readonly onReferences?: (geometryId: string, role: ModelReference['role'], refs: readonly ModelReference[]) => void
  /** M3 B11: the height plan the card shows (a picked floor's depth is its bottom). */
  readonly plan?: ResolvedHeightPlanV2
}

/** A small drawing of the cutter in the theme's tokens (shank, flutes and its end), as M1 draws
 *  the tool in its picker. */
export function ToolGlyph({ tool }: { tool: Tool }) {
  const type = String(tool.type)
  const pointed = /drill|v_bit|chamfer|engrav|spot|countersink|taper/.test(type)
  const ball = /ball/.test(type)
  const bull = /bull/.test(type)
  const tip = pointed ? 'M5 36 L15 36 L10 46 Z' : ball ? 'M5 36 L15 36 A5 5 0 0 1 5 36 Z' : bull ? 'M5 36 L15 36 L15 40 Q15 43 12 43 L8 43 Q5 43 5 40 Z' : 'M5 36 L15 36 L15 43 L5 43 Z'
  return (
    <svg className="opcard-toolglyph" viewBox="0 0 20 48" aria-hidden="true" focusable="false">
      <rect x="6.5" y="1" width="7" height="19" rx="1" fill="var(--tx3)" />
      <rect x="5" y="19" width="10" height="17" fill="var(--acc)" opacity="0.85" />
      <path d="M5 23 L15 20 M5 28 L15 25 M5 33 L15 30" stroke="var(--panel)" strokeWidth="1.2" />
      <path d={tip} fill="var(--acc)" opacity="0.85" />
    </svg>
  )
}

/** The tool pick as M1 draws it: one wide row with the cutter's drawing, its name and a detail
 *  line, over the kit's own list (the list is what is pressed). While creating (M3 B11), an empty
 *  library offers the starter set and New tool in place of the pick, and New tool stays under the
 *  pick, so the person never has to leave the card for the Tool library. */
function ToolSlot({ op, onChange, onNewTools }: SlotProps) {
  const tools = useCamStore(s => s.toolLibrary)
  const [making, setMaking] = useState(false)
  const toolId = String(op.toolId ?? '')
  const tool = tools.find(t => t.id === toolId)
  // WO-3378: a tool that would leave material in the operation's corners (or is wider than its
  // narrowest gap) says so in the list
  const project = useCamStore(s => s.project)
  const options = [{ value: '', label: word('card.chooseTool') }, ...tools.map(t => {
    const note = cornerToolNote(project, op as unknown as Operation, t)
    return { value: t.id, label: note ? `${t.name} · ${note}` : t.name }
  })]
  const detail = tool
    ? [word('card.flutes', { count: tool.numberOfFlutes }), resolveMessage(`setup-stock-tools-machine-post:ToolDiagram.toolTypes.${tool.type}` as MessageKey)].join(' · ')
    : ''
  const newTool = onNewTools && (
    <NewToolForm open={making} onOpen={setMaking} initialType={newToolTypeFor(String(op.type ?? ''))} onAdd={spec => { onNewTools([spec]); setMaking(false) }} />
  )
  if (tools.length === 0 && onNewTools) {
    return (
      <span className="opcard-notools" data-testid="operation-card-no-tools">
        <span className="opcard-note">{word('card.noTools')}</span>
        <span className="opcard-slot">
          <Button kind="momentary" form="text" label={word('card.addStarterTools')} testId="operation-card-starter-tools"
            onPress={() => { onNewTools(STARTER_SET); setMaking(false) }} />
        </span>
        {newTool}
      </span>
    )
  }
  return (
    <span className="opcard-notools">
      <span className="opcard-toolpick" data-tool={tool ? 'picked' : 'none'}>
        {tool && <span className="opcard-toolpick-figure" data-testid="operation-card-tool-drawing"><ToolGlyph tool={tool} /></span>}
        <span className="opcard-toolpick-text" aria-hidden="true">
          <span className="opcard-toolpick-name" onPointerEnter={fullTextTip}>{tool ? (tool.toolNumber ? `T${tool.toolNumber} · ${tool.name}` : tool.name) : word('card.chooseTool')}</span>
          {tool && <span className="opcard-toolpick-detail">{detail}</span>}
        </span>
        <Select
          ariaLabel={word('field.tool')} testId="operation-card-tool-select" value={toolId} options={options}
          onChange={v => onChange('toolId', v)}
        />
      </span>
      {newTool}
    </span>
  )
}

/** New tool in the card: the type, diameter and flutes a first job needs; Add tool puts it in the
 *  library and picks it. Everything else is the library's defaults, edited in the Tool library. */
function NewToolForm({ open, onOpen, onAdd, initialType = 'flat_end_mill' }: { open: boolean; onOpen(open: boolean): void; onAdd(spec: NewToolSpec): void; initialType?: NewToolType }) {
  const [type, setType] = useState<NewToolType>(initialType)
  const [diameter, setDiameter] = useState<number | null>(6)
  const [flutes, setFlutes] = useState<number | null>(initialType === 'v_bit' ? 1 : 2)
  if (!open) {
    return (
      <span className="opcard-slot">
        <Button kind="momentary" form="text" icon="plus" label={word('card.newTool')} testId="operation-card-new-tool" onPress={() => onOpen(true)} />
      </span>
    )
  }
  const ready = diameter !== null && diameter > 0 && flutes !== null && flutes >= 1
  return (
    <span className="opcard-newtool" data-testid="operation-card-new-tool-form">
      <PropRow label={word('card.toolType')}>
        <Select
          ariaLabel={word('card.toolType')} testId="operation-card-new-tool-type" value={type}
          options={NEW_TOOL_TYPES.map(t => ({ value: t, label: resolveMessage(`setup-stock-tools-machine-post:ToolDiagram.toolTypes.${t}` as MessageKey) }))}
          onChange={v => { setType(v); if (v === 'v_bit') setFlutes(1) }}
        />
      </PropRow>
      <PropRow label={word('card.toolDiameter')}>
        <NumberField ariaLabel={word('card.toolDiameter')} testId="operation-card-new-tool-diameter" quantity="length" value={diameter} min={0.1} onChange={setDiameter} />
      </PropRow>
      <PropRow label={word('card.toolFlutes')}>
        <NumberField ariaLabel={word('card.toolFlutes')} testId="operation-card-new-tool-flutes" quantity="count" value={flutes} min={1} max={8} step={1} precision={0} onChange={setFlutes} />
      </PropRow>
      <span className="opcard-slot">
        <Button kind="momentary" form="text" label={word('card.cancel')} onPress={() => onOpen(false)} />
        <Button kind="momentary" form="text" label={word('card.addTool')} testId="operation-card-new-tool-add"
          availability={ready ? undefined : { ready: false, reason: `${AREA}:card.toolSizeNeeded` as MessageKey }}
          onPress={() => { if (ready) onAdd({ type, diameter: diameter!, flutes: Math.round(flutes!) }) }} />
      </span>
    </span>
  )
}

/** The faces a 3D pass is aimed at: how many are picked (none is the whole part). Faces are picked
 *  in the viewport by the full editor's face picker; a stored operation's row opens it. */
function FacesSlot({ op, onEdit }: SlotProps) {
  const scope = ((op.params ?? {}) as Record<string, unknown>).faceScope as { faceIds?: readonly number[] } | undefined
  const count = scope?.faceIds?.length ?? 0
  return (
    <span className="opcard-slot" data-testid="operation-card-faces">
      <span>{count > 0 ? word('card.facesPicked', { count }) : word('card.facesAll')}</span>
      {onEdit && <Button kind="momentary" form="text" label={word('card.edit')} testId="operation-card-faces-edit" onPress={onEdit} />}
    </span>
  )
}

// M3 B11: the Adaptive rough's roughing scope, as the full editor names it: a choice of two, stored
// as the same useStockBoundary the full editor stores (Clear all stock = true, Around part = false).
const ROUGH_SCOPE_KEY = 'params.useStockBoundary'
const SCOPE_TYPES: ReadonlySet<string> = new Set(['adaptive_3d'])
const word3d = (key: string) => resolveMessage(`ui2-operation-card-3d.wo3307:${key}` as MessageKey)
const scopeLabel = (all: boolean) => word3d(all ? 'field.clearAllStock' : 'field.aroundPart')

function ScopeSlot({ op, onChange }: SlotProps) {
  const all = ((op.params ?? {}) as Record<string, unknown>).useStockBoundary === true
  return (
    <Segmented
      ariaLabel={word3d('field.roughingScope')} testId="operation-card-rough-scope" value={all ? 'all' : 'around'}
      options={[{ value: 'all', label: scopeLabel(true) }, { value: 'around', label: scopeLabel(false) }]}
      onChange={v => onChange(ROUGH_SCOPE_KEY, v === 'all')}
    />
  )
}

/** A stored operation's field that authors its height plan, as today's Properties panel shows it:
 *  the value, and Edit, which opens the full editor where the plan is re-authored with it. */
function AuthoringValue({ decl, op, opType, values, onEdit }: SlotProps & { readonly decl: ParamDecl; readonly values: Record<string, ParamValue> }) {
  const geometry = useCamStore(s => s.project.geometry)
  const value = values[decl.key]
  let shown: string
  if (decl.key === 'params.geometryId') {
    const params = (op.params ?? {}) as Record<string, unknown>
    const source = geometryChoices(opType, values).find(c => c.id === value)
    const picked = Array.isArray(params.loopIds) ? params.loopIds.length : 0
    const name = geometry.find(g => g.id === value)?.name ?? NO_VALUE
    shown = source ? `${name} · ${word('card.loopsPicked', { picked: picked || source.loops.length, total: source.loops.length })}` : name
  } else if (decl.type === 'choice') {
    const choice = (decl.choices ?? []).find(c => c.value === value)
    shown = choice ? resolveMessage(choice.labelKey) : NO_VALUE
  } else if (decl.type === 'boolean') {
    shown = word(value === true ? 'card.on' : 'card.off')
  } else if (typeof value === 'number') {
    shown = decl.quantity === 'length' ? units.formatLength(value) : String(value)
  } else {
    shown = NO_VALUE
  }
  return (
    <span className="opcard-slot" data-testid={`operation-card-authoring-${decl.key}`}>
      <span>{shown}</span>
      {onEdit && <Button kind="momentary" form="text" label={word('card.edit')} onPress={onEdit} />}
    </span>
  )
}

/** The geometry pick as M1 draws its Regions row: a chip with the source, how many loops are
 *  picked, and a clear button, over the kit's own list of sources. The loops fold under it, one
 *  switch each, so any subset can be picked (every loop when none is). A Pocket, an Adaptive clear
 *  or a 2D Contour can also pick a flat face on an imported solid (M3 B11): the chip then names
 *  the face ("Pocket floor") and the solid is the source. */
function GeometrySlot({ op, opType, onChange, onLoops, onFloor, onReferences, plan }: SlotProps) {
  const params = (op.params ?? {}) as Record<string, unknown>
  const schema = schemaFor(opType)
  const values = schema ? readValues(schema, op) : {}
  const geometry = useCamStore(s => s.project.geometry)
  const modelItems = useCamStore(s => s.project.modelItems)
  const meshOnly = pickableSolids(geometry).length === 0 && geometry.some(g => g.type === 'mesh')
  // the shortcut to a whole-part rough replaces the draft, so it shows only on a new operation
  const creating = useOperationCreateTarget(t => t !== null && t.draft === op)
  const geometryId = String(params.geometryId ?? '')
  // P2-41: an edge chain picked on a modelled part is the source, named as the part, with the
  // chain's loops (the window's Pick edges)
  const chainPart = geometry.find(g => g.id === geometryId)
  const edgeChain = picksModelEdges(opType) ? draftEdgeChainGeometry(opType, op, chainPart) : undefined
  const chainChoice: GeometryChoice | undefined = edgeChain && chainPart
    ? { id: geometryId, name: geometryDisplayName(chainPart, modelItems), loops: (edgeChain.loops ?? []).filter(l => opType === 'engrave' || l.closed).map(l => ({ id: l.id, closed: l.closed })) }
    : undefined
  const choices = [...geometryChoices(opType, values), ...(chainChoice ? [chainChoice] : [])]
  const source = choices.find(c => c.id === geometryId)
  // the card points at a pick on the part only when it shows one (P2-41)
  const edgePick = picksModelEdges(opType) && onReferences !== undefined && edgeChainSolids(geometry).length > 0
  const facePick = FACE_PICK_TYPES[opType] !== undefined && onFloor !== undefined && faceSolids(geometry, onReferences ? opType : '').length > 0
  const picked = Array.isArray(params.loopIds) ? (params.loopIds as string[]) : []
  const clearsGeometry = (opType === 'pocket_2d' || opType === 'adaptive_clearing_2d') && params.boundarySource !== 'stock'
  const options = [{ value: '', label: word('card.chooseSource') }, ...choices.map(c => ({ value: c.id, label: c.name }))]
  const all = source ? source.loops.map(l => l.id) : []
  // audit round 3 (P2): none picked after the person cleared them is none, as Create reads it
  const cleared = (op as { userClearedLoops?: boolean }).userClearedLoops === true
  const sourceGeo = geometry.find(g => g.id === geometryId)
  const autoLoops = opType === 'bore' && sourceGeo ? boreAutoLoopIds(sourceGeo.loops ?? [])
    // The owner 11-27: a Chamfer cuts every closed loop when none is picked (open paths when it has none)
    : opType === 'chamfer' && source ? (source.loops.some(l => l.closed) ? source.loops.filter(l => l.closed) : source.loops).map(l => l.id)
      : all
  const on = new Set(picked.length > 0 ? picked : cleared ? [] : autoLoops)
  const omittedBoreLoops = opType === 'bore' && sourceGeo && on.size > 0
    ? boreOmittedLoops(sourceGeo.loops ?? [], [...on], source?.loops ?? []) : []
  // C-03: a flat drawing's holes are its round loops; a solid's are the ones Find holes landed
  const flatHoles = opType === 'drill' ? flatDrillHolesOf(sourceGeo) : []
  const holes = opType === 'drill' ? (flatHoles.length > 0 ? flatHoles : detectedHoles(sourceGeo)) : []
  // WO-3388 slice 4: a Bore's bores found on the part (Find bores)
  const bores = opType === 'bore' ? detectedBores(sourceGeo, (op as Record<string, unknown>)[MODEL_BORE_BINDING] as ModelBoreBinding | undefined) : []
  const floorWord = FACE_PICK_TYPES[opType]
  // WO-3388 slice 3: a face picked on a modelled part names the chip as a floor picked on a solid does
  const modelFace = floorWord !== undefined && sourceGeo?.type === 'model' &&
    (draftModelReferences(opType, op, sourceGeo) ?? []).some(r => r.role === 'machining-boundary')
  const floor = modelFace || (floorWord !== undefined && !FACE_EDGE_TYPES.has(opType) && isFloorPick(geometry.find(g => g.id === geometryId), picked))
  const floorName = modelFace ? (floorWord === 'card.pickedFace' && sourceGeo
    ? pickedFaceDisplayName(geometryDisplayName(sourceGeo, modelItems)) : word(floorWord)) : floor ? pickedFaceName(floorWord, op, geometry.find(g => g.id === geometryId), picked, plan) : undefined
  // M3 B11 (audit A5): a Contour outside an outline that lies inside the part cuts into the part
  const intoPart = floor && opType === 'contour_2d' && params.side === 'outer' && params.pathType !== 'open' &&
    floorInsidePart(geometry.find(g => g.id === geometryId), picked)
  // WO-3388 step 3: an STL's edge chains load when it is chosen, as the window loads them; the
  // source is chosen again once they land, so its loops are picked as for any other source
  const [chains, setChains] = useState<{ readonly id: string; readonly error?: string } | null>(null)
  const choose = (id: string) => {
    onChange('params.geometryId', id)
    const g = geometry.find(x => x.id === id)
    if (!g || g.type !== 'mesh') { setChains(null); return }
    setChains({ id })
    loadSourceChains(id, opType).then(
      loaded => { setChains(null); if (loaded) onChange('params.geometryId', id) },
      (e: unknown) => setChains({ id, error: e instanceof Error ? e.message : String(e) }),
    )
  }
  const toggle = (id: string, next: boolean) => {
    const ids = all.filter(l => (l === id ? next : on.has(l)))
    onLoops(ids.length === all.length ? all : ids)
  }
  return (
    <span className="opcard-geometry">
      <span className="opcard-chip" data-picked={source ? 'yes' : 'no'} data-floor={floor ? 'yes' : undefined}>
        <span className="opcard-chip-name" data-testid="operation-card-geometry-name" aria-hidden="true">
          {floorName ?? (source ? source.name : word('card.chooseSource'))}
        </span>
        {source && !floor && <span className="opcard-chip-count" data-testid="operation-card-loop-count" aria-hidden="true">{on.size}</span>}
        {choices.length > 0 || source
          ? (
            <Select
              ariaLabel={word('field.geometry')} testId="operation-card-geometry-select" value={geometryId} options={options}
              onChange={choose}
            />
          )
          // review C-04: a mesh alone (STL, OBJ) gives the 2D types nothing to pick, here or on the part;
          // the row under the chip says so and points to what does work (not to a hidden Pick on part)
          : meshOnly ? null
            // M3 B11: nothing to choose yet; a list holding only "Choose geometry" says nothing
            : <span className="opcard-note" data-testid="operation-card-geometry-none">{word(opType === 'drill' ? 'card.noOutlinesDrill' : edgePick || facePick ? 'card.noOutlines' : 'card.noOutlinesBare')}</span>}
        {source && (
          <span className="opcard-chip-clear">
            <Button kind="momentary" form="icon" icon="close" label={word('card.clearSource')} testId="operation-card-geometry-clear"
              onPress={() => onChange('params.geometryId', '')} />
          </span>
        )}
      </span>
      {chains && chains.id === geometryId && (chains.error
        // P11-14 (owner 11-25): what went wrong finding chains is a sign, its words on hover
        ? <span className="opcard-signed"><WarnSign tone="error" testId="operation-card-chains" text={chains.error} /></span>
        : <span className="opcard-note" role="status" data-testid="operation-card-chains">
          {word(opType === 'drill' || opType === 'bore' || opType === 'thread_mill' ? 'card.findingHoles' : 'card.findingChains')}
        </span>
      )}
      {meshOnly && !source && choices.length === 0 && (
        <span className="opcard-signed" data-testid="operation-card-geometry-mesh">
          <WarnSign testId="operation-card-geometry-mesh-sign" text={word('card.meshOnly')} />
          {creating && <Button kind="momentary" form="small" icon="route" label={word('card.meshRough')} testId="operation-card-mesh-rough" onPress={openWholePartRough} />}
        </span>
      )}
      {intoPart && (
        // Owner 11-25: the sign carries the words on hover; the fix is the button beside it
        <span className="opcard-signed" data-testid="operation-card-inside-warn">
          <WarnSign text={word('card.intoPart')} testId="operation-card-inside-sign" />
          <Button kind="momentary" form="text" label={word('card.cutInside')} testId="operation-card-cut-inside" onPress={() => onChange('params.side', 'inner')} />
        </span>
      )}
      {floorWord !== undefined && onFloor && (
        <FacePickRow opType={opType} solidId={source && geometry.find(g => g.id === geometryId)?.type === 'brep' ? geometryId : null} onPicked={onFloor}
          onModelFace={onReferences && (face => onReferences(face.geometryId, 'machining-boundary', [face.reference]))} />
      )}
      {edgePick && (
        <EdgePickRow opType={opType} onBound={bound => onReferences!(bound.geoId, 'edge-chain', [bound.reference])} />
      )}
      {SECTION_TYPES.has(opType) && <SectionRow geometryId={geometryId} clears={clearsGeometry} onChange={onChange} onLoops={onLoops} />}
      {opType === 'drill' && onFloor && (
        <HoleRow op={op} geometryId={geometryId} holes={holes} flat={flatHoles.length > 0} picked={[...on]} onChange={onChange} onLoops={onLoops} onReferences={onReferences} />
      )}
      {omittedBoreLoops.length > 0 && (
        <span className="opcard-signed">
          {omittedBoreLoops.map(loop => <WarnSign key={loop.id} testId="operation-card-bore-omission" text={loop.message} />)}
        </span>
      )}
      {opType === 'bore' && creating && <BoreRow geometryId={geometryId} bores={bores} picked={[...on]} onLoops={onLoops} />}
      {opType === 'chamfer' && source && on.size > 0 && (
        <ChamferSideRows params={params} loops={(edgeChain ?? sourceGeo)?.loops ?? []} holeIds={holeFeatureLoopIds(sourceGeo)} picked={on} onChange={onChange} />
      )}
      {source && !floor && !edgeChain && holes.length === 0 && bores.length === 0 && source.loops.length > 1 && (
        <Section caption={word('card.loopsPicked', { picked: on.size, total: all.length })} defaultOpen={false} testId="operation-card-loops">
          {source.loops.map((loop, i) => (
            // hovering or focusing a loop's row shows only that loop in the view, so "Loop 4" can be told
            // from "Loop 5"; leaving it shows the picked loops again
            <span key={loop.id} className="opcard-loop-row" onMouseEnter={() => showLoopsInView([loop.id])} onMouseLeave={() => showLoopsInView([...on])}
              onFocus={() => showLoopsInView([loop.id])} onBlur={() => showLoopsInView([...on])}>
              <Toggle ariaLabel={loop.name?.trim() || word('card.loop', { index: i + 1 })} label={loop.name?.trim() || word('card.loop', { index: i + 1 })}
                testId={`operation-card-loop-${loop.id}`} on={on.has(loop.id)} onChange={next => toggle(loop.id, next)} />
            </span>
          ))}
          <span className="opcard-loops">
            <Button kind="momentary" form="text" label={word('card.allLoops')} onPress={() => onLoops(all)} />
          </span>
        </Section>
      )}
    </span>
  )
}

/** The owner 11-27: the Chamfer's side. Auto is what the geometry says (a hole inside, an outline
 *  outside, a modelled chamfer's own side; for an open path, the side the drawing puts the part
 *  on), and the operator can always flip it. Closed loops and open paths each get a row when the
 *  pick holds one. */
function ChamferSideRows({ params, loops, holeIds, picked, onChange }: {
  readonly params: Record<string, unknown>
  readonly loops: readonly Loop2D[]
  readonly holeIds: ReadonlySet<string>
  readonly picked: ReadonlySet<string>
  onChange(key: string, value: ParamValue): void
}) {
  const chosen = loops.filter(l => picked.has(l.id))
  const closed = chosen.filter(l => l.closed)
  const open = chosen.filter(l => !l.closed)
  const loopSides = (params.loopSides ?? {}) as Record<string, 'outer' | 'inner'>
  const autoClosed = new Set(closed.map(l => chamferAutoClosedSide({ loopSides }, { id: l.id, type: chamferLoopType(l, holeIds) })))
  const autoOpen = new Set(open.map(l => chamferAutoOpenSide(l, loops)))
  const auto = (sides: Set<string>, words: Record<string, string>) =>
    sides.size === 1 ? word('card.sideAuto', { side: words[[...sides][0]] }) : word('card.sideAutoBare')
  const closedWords = { outer: word('card.sideOutside'), inner: word('card.sideInside') }
  const openWords = { left: word('card.sideLeft'), right: word('card.sideRight') }
  const side = params.side === 'outer' || params.side === 'inner' ? params.side : 'auto'
  const openSide = params.openSide === 'left' || params.openSide === 'right' ? params.openSide : 'auto'
  return (
    <>
      {closed.length > 0 && (
        <span className="opcard-datum" data-testid="operation-card-chamfer-side-row">
          <span className="opcard-inline-label">{word('card.chamferSide')}</span>
          <Select
            ariaLabel={word('card.chamferSide')} testId="operation-card-chamfer-side" value={side}
            options={[{ value: 'auto', label: auto(autoClosed, closedWords) }, { value: 'outer', label: closedWords.outer }, { value: 'inner', label: closedWords.inner }]}
            onChange={v => onChange('params.side', v === 'auto' ? null : v)}
          />
        </span>
      )}
      {open.length > 0 && (
        <span className="opcard-datum" data-testid="operation-card-chamfer-open-side-row">
          <span className="opcard-inline-label">{word('card.chamferOpenSide')}</span>
          <Select
            ariaLabel={word('card.chamferOpenSide')} testId="operation-card-chamfer-open-side" value={openSide}
            options={[{ value: 'auto', label: auto(autoOpen, openWords) }, { value: 'left', label: openWords.left }, { value: 'right', label: openWords.right }]}
            onChange={v => onChange('params.openSide', v === 'auto' ? null : v)}
          />
        </span>
      )}
    </>
  )
}

/** Shows these loops as the picked ones in the viewport (the view only; the operation keeps its own picks). */
function showLoopsInView(ids: readonly string[]): void {
  const vp = (window as unknown as { __cncViewport?: { setPickedLoops?(loopIds: string[]): void } }).__cncViewport
  vp?.setPickedLoops?.([...ids])
}

/** M3 B11: the picked face by what it is and how deep it cuts ("Top face · Z 0", "Pocket floor ·
 *  Z -13"), so two picks never read the same; the depth is the bottom the pick set. */
function pickedFaceName(floorWord: string, op: StoredOperation, solid: Parameters<typeof floorFace>[0], picked: readonly string[], plan: ResolvedHeightPlanV2 | undefined): string {
  const face = floorFace(solid, picked)
  const name = word(face?.top ? 'card.topFace' : floorWord)
  // the depth Heights shows, worked out the same way (audit 12): the plan's bottom, else the bottom
  // the last generation used, else the stored bottom
  const bottom = shownHeights(op as { heights?: unknown; resolvedHeights?: Operation['resolvedHeights'] }, plan)?.bottomHeight
  return typeof bottom === 'number' && Number.isFinite(bottom)
    ? word('card.faceAt', { face: name, z: units.formatLength(bottom, { trim: true, withUnit: false }) })
    : name
}

/** WO-3388 slice 4: Section at Z on a STEP solid or a modelled part, as the window's "From 3D
 *  model" block takes it: the section's closed loops become the source's picked loops. */
function SectionRow({ geometryId, clears, onChange, onLoops }: {
  readonly geometryId: string
  /** Shop QA 11-27: a Pocket or Adaptive inside picked geometry clears the section's openings */
  readonly clears: boolean
  onChange(key: string, value: ParamValue): void; onLoops(loopIds: readonly string[]): void
}) {
  const geometry = useCamStore(s => s.project.geometry)
  const [z, setZ] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const solids = sectionSolids(geometry)
  const solid = solids.find(g => g.id === geometryId) ?? solids[0]
  if (!solid) return null
  const range = sectionZRange(solid)
  const at = z ?? (range.min + range.max) / 2
  const take = () => {
    setBusy(true)
    setNote(null)
    void takeSection(solid.id, at).then(
      ids => {
        setBusy(false)
        if (ids.length === 0) { setNote(word('card.noSection')); return }
        if (geometryId !== solid.id) onChange('params.geometryId', solid.id)
        onLoops(ids)
        // the section is the part's solid outline: with no opening in it there is nothing to clear
        if (clears && !sectionHasOpening(solid.id, ids)) setNote(word('card.sectionNoPocket'))
      },
      (err: unknown) => { setBusy(false); setNote(err instanceof Error ? err.message : String(err)) },
    )
  }
  return (
    <span className="opcard-facepick" data-testid="operation-card-section">
      <Button kind="momentary" form="text" icon="scan-plane" label={word(busy ? 'card.takingSection' : 'card.sectionAtZ')} testId="operation-card-section-take"
        onPress={busy ? () => undefined : take} />
      <span className="opcard-facepick">
        <span className="opcard-inline-label">{word('card.sectionZ')}</span>
        <NumberField ariaLabel={word('card.sectionZ')} testId="operation-card-section-z" value={at} quantity="length" step={0.5}
          min={range.min} max={range.max} onChange={v => setZ(v)} />
      </span>
      {note && <WarnSign tone="error" testId="operation-card-section-note" text={note} />}
    </span>
  )
}

/** WO-3388 slice 4: the Bore card finds the bores on the part (a modelled part or a STEP solid), as
 *  the window's Detect holes on a Bore does, and shows them by size to keep or drop. */
function BoreRow({ geometryId, bores, picked, onLoops }: {
  readonly geometryId: string; readonly bores: readonly { loopId: string; diameter: number }[]; readonly picked: readonly string[]
  onLoops(loopIds: readonly string[]): void
}) {
  const geometry = useCamStore(s => s.project.geometry)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const solids = geometry.filter(g => g.type === 'brep' || (g.type === 'model' && g.modelBody !== undefined))
  const solidId = solids.some(g => g.id === geometryId) ? geometryId : solids[0]?.id
  if (!solidId) return null
  const find = () => {
    setBusy(true)
    setNote(null)
    void findBores(solidId).then(found => {
      setBusy(false)
      if ('error' in found) { setNote(found.error); return }
      if (found.loopIds.length === 0) { setNote(word('card.noBores')); return }
      pickLiveBores(solidId, found.loopIds, found.binding)
      if (found.note) setNote(found.note)
    }, (err: unknown) => { setBusy(false); setNote(err instanceof Error ? err.message : String(err)) })
  }
  const on = new Set(picked)
  const toggle = (ids: readonly string[], next: boolean) => {
    const group = new Set(ids)
    onLoops(bores.map(b => b.loopId).filter(id => (group.has(id) ? next : on.has(id))))
  }
  return (
    <span className="opcard-holes" data-testid="operation-card-bores">
      <span className="opcard-facepick">
        <Button kind="momentary" form="text" icon="locate" label={word(busy ? 'card.findingBores' : 'card.findBores')} testId="operation-card-find-bores"
          onPress={busy ? () => undefined : find} />
      </span>
      {note && <WarnSign tone="error" testId="operation-card-bores-note" text={note} />}
      {holeGroups(bores).map(g => {
        const label = word('card.holeGroup', { size: units.formatLength(g.diameter, { trim: true }), count: g.loopIds.length })
        return (
          <Toggle key={g.diameter} ariaLabel={label} label={label} testId={`operation-card-bore-group-${g.diameter}`}
            on={g.loopIds.every(id => on.has(id))} onChange={next => toggle(g.loopIds, next)} />
        )
      })}
    </span>
  )
}

/** M3 B11 (audit round 3, P2/P3): the Drill card finds the holes on the part, ticks the ones the
 *  drill fits, shows them by size and picks single holes in the view. */
function HoleRow({ op, geometryId, holes, flat, picked, onChange, onLoops, onReferences }: {
  readonly op: StoredOperation; readonly geometryId: string; readonly holes: ReturnType<typeof detectedHoles>
  /** C-03: the holes are a flat drawing's round loops: nothing to find or pick on a solid */
  readonly flat: boolean; readonly picked: readonly string[]
  onChange(key: string, value: ParamValue): void; onLoops(loopIds: readonly string[]): void
  readonly onReferences?: (geometryId: string, role: ModelReference['role'], refs: readonly ModelReference[]) => void
}) {
  const language = useUiPrefs(s => s.language)
  const geometry = useCamStore(s => s.project.geometry)
  const tools = useCamStore(s => s.toolLibrary)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [armed, setArmed] = useState<(() => void) | null>(null)
  useEffect(() => () => armed?.(), [armed])
  const pickedKey = holes.length > 0 ? picked.join(',') : ''
  // the picked holes stay lit in the view while the card is open
  useEffect(() => { if (pickedKey) showPickedHoles(pickedKey.split(',')) }, [pickedKey])
  // WO-3388 slice 2: a modelled part's holes are found the same way as a STEP solid's (the
  // window's Detect holes on a model part, deriveBrepLayer 'holes'), and picked in the view the same
  // way: the view picks the found holes' outlines on the part, whichever kind of solid holds them
  // Keep the part order: grouping STEP first silently scans a later import instead of the
  // Design body that started the project. An explicitly selected source still wins below.
  const solids = geometry.filter(g => g.type === 'brep' || (g.type === 'model' && g.modelBody !== undefined))
  const solidId = flat ? undefined : solids.some(g => g.id === geometryId) ? geometryId : solids[0]?.id
  const viewPick = solidId !== undefined
  if (!solidId && !flat) return null
  const drill = tools.find(t => t.id === op.toolId)?.diameter
  // C-03: say when the drill is larger than a picked hole (it still drills; rule 11)
  const tooBig = holesSmallerThanDrill(holes, picked, drill)
  const tooBigIds = new Set(tooBig.map(h => h.loopId))
  const find = () => {
    if (!solidId) return
    setBusy(true)
    setNote(null)
    const model = geometry.find(g => g.id === solidId)?.type === 'model'
    void findHoles(solidId).then(
      async found => {
        // WO-3388 slice 3: on a modelled part the found holes' faces are bound too, as the window's
        // Detect holes binds them, so a part edit re-derives the holes
        const reference = model && onReferences ? await modelDrillTargetsReference(solidId) : undefined
        setBusy(false)
        if (found.length === 0) { setNote(word('card.noHoles')); return }
        if (geometryId !== solidId) onChange('params.geometryId', solidId)
        if (model && onReferences) onReferences(solidId, 'drill-targets', reference ? [reference] : [])
        const fits = holesForDrill(found, drill)
        // rule 11: holes were found but none is taken for this drill; say so, never a silent nothing
        if (fits.length === 0 && drill !== undefined) setNote(word('card.noHoleFits', {
          holes: [...new Set(found.map(h => `Ø${units.formatLength(Math.round(h.diameter * 100) / 100, { trim: true })}`))].join(', '),
          drill: units.formatLength(drill, { trim: true }),
        }))
        onLoops(fits)
      },
      (err: unknown) => { setBusy(false); setNote(err instanceof Error ? err.message : String(err)) },
    )
  }
  const on = new Set(picked)
  const tapped = drillTappedThreads(op, geometry.find(g => g.id === geometryId))
  const groups = holeGroups(holes)
  const toggle = (ids: readonly string[], next: boolean) => {
    const group = new Set(ids)
    onLoops(holes.map(h => h.loopId).filter(id => (group.has(id) ? next : on.has(id))))
  }
  const arm = () => {
    if (!solidId || !viewPick) return
    const stop = startHolePick(solidId, holes.map(h => h.loopId), picked, ids => onLoops(ids))
    if (stop) setArmed(() => stop)
    else setNote(dialogText('NewOperationModalBody.The_viewport_face_picker_is_unavailable'))
  }
  return (
    <span className="opcard-holes" data-testid="operation-card-holes">
      {solidId && <span className="opcard-facepick">
        <Button kind="momentary" form="text" icon="locate" label={word(busy ? 'card.findingHoles' : 'card.findHoles')} testId="operation-card-find-holes"
          onPress={busy ? () => undefined : find} />
        {holes.length > 0 && viewPick && (armed
          ? <>
              <span className="opcard-note" role="status" data-tooltip={word('card.clickHoles')}>{word('card.pickingHoles')}</span>
              <Button kind="momentary" form="text" label={word('card.done')} testId="operation-card-hole-pick-done" onPress={() => setArmed(null)} />
            </>
          : <Button kind="momentary" form="text" icon="pointer" label={word('card.pickInView')} testId="operation-card-hole-pick-start" onPress={arm} />)}
      </span>}
      {note && <WarnSign tone="error" testId="operation-card-holes-note" text={note} />}
      {groups.map(g => {
        const size = units.formatLength(g.diameter, { trim: true })
        const label = word('card.holeGroup', { size, count: g.loopIds.length })
        const toggleRow = (
          <Toggle key={g.diameter} ariaLabel={label} label={label} testId={`operation-card-hole-group-${g.diameter}`}
            on={g.loopIds.every(id => on.has(id))} onChange={next => toggle(g.loopIds, next)} />
        )
        // Owner 11-25: a drill too big for these holes is a sign on their row, its words on hover
        if (drill === undefined || !g.loopIds.some(id => tooBigIds.has(id))) return toggleRow
        return (
          <span key={g.diameter} className="opcard-signed">
            {toggleRow}
            <WarnSign testId={`operation-card-drill-too-big-${g.diameter}`}
              text={word('card.drillTooBig', { drill: units.formatLength(drill, { trim: true }), holes: size })} />
          </span>
        )
      })}
      {tapped.map(thread => (
        <span className="opcard-note" key={thread.holeFeatureId} data-testid="operation-card-tap-drill">
          {thread.label} - {textFor('sketch-and-model-workbench')('HoleDialog.pilotDiameter')}: {units.formatLength(thread.pilotDiameter, {
            prefs: thread.series === 'UNC' || thread.series === 'UNF' ? unitPrefsFrom('inch', language) : undefined, trim: true,
          })}
        </span>
      ))}
    </span>
  )
}

/** WO-3388 slice 7: the types whose Reference plane row offers the window's Picked surface. */
const DATUM_TYPES: ReadonlySet<string> = new Set(['chamfer', 'engrave', 'vcarve'])

/** The types that pick a face on the part, and the chip's name for the face they picked. */
const FACE_PICK_TYPES: Readonly<Record<string, string>> = {
  pocket_2d: 'card.pocketFloor',
  adaptive_clearing_2d: 'card.pocketFloor',
  contour_2d: 'card.pickedFace',
  // beta QA: a Chamfer on an imported solid had nothing to pick (no edges, no sketch) until another
  // operation had found its loops; the picked face's edges (outline and holes) are what it chamfers
  chamfer: 'card.pickedFace',
}

/** "Pick on part": arms a one-face pick in the viewport (on the chosen solid, else any imported
 *  solid) and says what to click while it is armed. Shown only when an imported solid is loaded. */
function FacePickRow({ opType, solidId, onPicked, onModelFace }: {
  readonly opType: string; readonly solidId: string | null; onPicked(found: FloorPicked): void
  readonly onModelFace?: (face: ModelFacePicked) => void
}) {
  const solids = useCamStore(s => faceSolids(s.project.geometry, onModelFace ? opType : '').length)
  const [armed, setArmed] = useState<(() => void) | null>(null)
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => () => armed?.(), [armed])
  if (solids === 0) return null
  const arm = () => {
    setNote(null)
    const stop = startFloorPick(solidId, event => {
      if (event.kind === 'curved') setNote(dialogText('PropertiesPanel.That_surface_is_curved_Pick_a_flat_planar_face'))
      else if (event.kind === 'failed') setNote(plainFaceError(event.message))
      else if (event.kind === 'model') { setArmed(null); setNote(null); onModelFace?.(event.face) }
      else { setArmed(null); setNote(null); onPicked(event.floor) }
    }, onModelFace ? opType : undefined, opType)
    if (stop) setArmed(() => stop)
    else setNote(dialogText('NewOperationModalBody.The_viewport_face_picker_is_unavailable'))
  }
  return (
    <span className="opcard-facepick" data-testid="operation-card-face-pick" data-armed={armed ? 'yes' : 'no'}>
      {armed
        ? <>
            <span className="opcard-note" role="status" data-tooltip={dialogText('NewOperationModalBody.Click_a_flat_face_on_the_model_to_use')}>{word('card.pickingFace')}</span>
            <Button kind="momentary" form="text" label={word('card.cancel')} testId="operation-card-face-pick-cancel" onPress={() => setArmed(null)} />
          </>
        : <Button kind="momentary" form="text" icon="pointer" label={word('card.pickOnPart')} testId="operation-card-face-pick-start" onPress={arm} />}
      {note && <WarnSign tone="error" testId="operation-card-face-pick-note" text={note} />}
    </span>
  )
}

/** P2-41: "Pick on part" for a Chamfer, Engrave or V-carve: arms the window's edge pick on a
 *  modelled part; each click adds an edge (again takes it off), Done binds them as the chain. */
function EdgePickRow({ opType, onBound }: {
  readonly opType: string
  onBound(bound: { readonly geoId: string; readonly reference: ModelReference }): void
}) {
  const [session, setSession] = useState<EdgeChainPickSession | null>(null)
  const [pick, setPick] = useState<EdgeChainPickState | null>(null)
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => () => session?.stop(), [session])
  const arm = () => {
    setNote(null)
    const started = startEdgeChainPick(opType, null, setPick)
    if (!started) { setNote(dialogText('NewOperationModalBody.The_viewport_edge_picker_is_unavailable')); return }
    setPick({ geoId: null, edgeIds: [], error: null })
    setSession(started)
  }
  const end = () => { setSession(null); setPick(null) }
  const done = () => {
    const bound = session?.finish()
    if (!bound || 'error' in bound) return
    end()
    onBound(bound)
  }
  const error = pick?.error ?? note
  return (
    <span className="opcard-facepick" data-testid="operation-card-edge-pick" data-armed={session ? 'yes' : 'no'}>
      {session
        ? <>
            <span className="opcard-note" role="status" data-testid="operation-card-edge-pick-count" data-tooltip={word('card.clickEdges')}>
              {word('card.pickingEdges', { count: pick?.edgeIds.length ?? 0 })}
            </span>
            <Button kind="momentary" form="text" label={word('card.done')} testId="operation-card-edge-pick-done" onPress={done} />
            <Button kind="momentary" form="text" label={word('card.cancel')} testId="operation-card-edge-pick-cancel" onPress={end} />
          </>
        : <Button kind="momentary" form="text" icon="pointer" label={word('card.pickOnPart')} testId="operation-card-edge-pick-start" onPress={arm} />}
      {error && <WarnSign tone="error" testId="operation-card-edge-pick-note" text={readableInternalIds(error)} />}
    </span>
  )
}

/** A 3D type's part pick (geometrySelections): one solid. */
function PartSlot({ op, onChange }: SlotProps) {
  // Owner 2026-10-28 F6 / WO-3463: retain the shared editor's qualified body labels.
  // A model-only rename must update the choices even when geometry is unchanged.
  const project = useCamStore(s => s.project)
  const solids = solidChoices().map(choice => {
    const body = project.geometry.find(g => g.id === choice.id)
    return body ? { ...choice, name: geometryDisplayName(body, project.modelItems) } : choice
  })
  const current = Array.isArray(op.geometrySelections) ? String(op.geometrySelections[0] ?? '') : ''
  return (
    <Select
      ariaLabel={word('field.part')} testId="operation-card-part-select" value={current}
      options={[{ value: '', label: word('card.chooseSource') }, ...solids.map(g => ({ value: g.id, label: g.name }))]}
      onChange={v => onChange('geometrySelections', v)}
    />
  )
}

function ThreadPresetSlot({ onChange }: SlotProps) {
  const options = [{ value: '', label: word('card.customThread') }, ...THREAD_PRESET_CHOICES.map(p => ({ value: p.id, label: p.label }))]
  return (
    <Select
      ariaLabel={word('field.threadPreset')} testId="operation-card-thread-preset" value="" options={options}
      onChange={v => { if (v) onChange(THREAD_PRESET_KEY, v) }}
    />
  )
}

function MacroSlot({ op, onChange }: SlotProps) {
  const machine = useCamStore(s => s.project.machine)
  const macros = callableMachineMacros(machine)
  const current = String(op.macroId ?? '')
  const options = [
    { value: '', label: word('card.chooseMacro') },
    ...(current && !macros.some(m => m.id === current) ? [{ value: current, label: word('card.macroUnavailable') }] : []),
    ...macros.map(m => ({ value: m.id, label: `${m.name} (M${m.mCode})` })),
  ]
  return <Select ariaLabel={word('field.macro')} testId="operation-card-macro-select" value={current} options={options} onChange={v => onChange(RUN_MACRO_KEY, v)} />
}

// ─────────────────────────────────────────────────────────────── the height plan preview

type Candidate = { readonly op: Operation } | { readonly error: string }
type PlanPreview =
  | { readonly state: 'idle' | 'loading' }
  | { readonly state: 'resolved'; readonly plan: ResolvedHeightPlanV2 }
  | { readonly state: 'error'; readonly message: string }

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** The operation the card would store, or why it cannot be built yet. */
function candidateOf(setupId: string, op: StoredOperation): Candidate {
  if (op.id) return { op: op as unknown as Operation }
  try { return { op: previewOperation(setupId, op) } } catch (error) { return { error: messageOf(error) } }
}

/** Resolves the candidate's height plan, as the dialog's preview does. State is set only when the
 *  answer arrives; until then the preview reads as loading. */
function usePlanPreview(setupId: string, candidate: Candidate | null): PlanPreview {
  // A plan also reads the setup, stock, geometry and earlier operation results.
  // Keep the answer tied to the project revision, even when this operation is unchanged.
  const project = useCamStore(s => s.project)
  const tools = useCamStore(s => s.toolLibrary)
  const [answer, setAnswer] = useState<{ readonly for: Operation; readonly project: typeof project; readonly tools: typeof tools; readonly preview: PlanPreview } | null>(null)
  const op = candidate && 'op' in candidate && candidate.op.toolId ? candidate.op : null
  useEffect(() => {
    if (!op) return
    let current = true
    void useCamStore.getState().previewOperationSmartHeightPlan(setupId, op).then(
      plan => { if (current) setAnswer({ for: op, project, tools, preview: { state: 'resolved', plan } }) },
      (error: unknown) => { if (current) setAnswer({ for: op, project, tools, preview: { state: 'error', message: messageOf(error) } }) },
    )
    return () => { current = false }
  }, [setupId, op, project, tools])
  if (candidate && 'error' in candidate) return { state: 'error', message: candidate.error }
  if (!op) return { state: 'idle' }
  return answer?.for === op && answer.project === project && answer.tools === tools ? answer.preview : { state: 'loading' }
}

// ─────────────────────────────────────────────────────────────── sections

const PLANES = ['clearanceHeight', 'retractHeight', 'feedHeight', 'topHeight', 'bottomHeight'] as const

/** The height planes as M1 draws them, in the theme's tokens: one line per plane, its name at the
 *  left and its value at the right, with the stock and the tool beside them (not to scale). */
function HeightPlanes({ heights }: { heights: Operation['heights'] }) {
  // W2d (WO-3386, recon 18): the figure is drawn about as wide as its 260 units, so its words are
  // set at 11 units (10 px or more on screen, spec 3's smallest size) with rows to fit them
  const W = 260
  const rowH = 16
  const top = 9
  const y = (i: number) => top + i * rowH
  const stockTop = y(3)
  const stockBottom = y(4) + 4
  return (
    <svg className="opcard-planes" viewBox={`0 0 ${W} ${y(4) + 10}`} role="img" aria-label={word('card.heightPlanes')}>
      <path d={`M70 ${stockTop} H112 V${stockBottom - 4} H160 V${stockTop} H200 V${stockBottom + 2} H70 Z`} fill="var(--ctl)" stroke="var(--b1)" />
      <rect x="132" y={y(0) - 2} width="6" height={stockBottom - 4 - y(0) + 2} rx="1" fill="var(--tx2)" />
      {PLANES.map((key, i) => (
        <g key={key}>
          <text x="2" y={y(i) + 4} className="opcard-planes-label">{word(`plane.${key}`)}</text>
          <line x1="58" x2="214" y1={y(i)} y2={y(i)} stroke={i >= 3 ? 'var(--acc)' : 'var(--tx3)'} strokeDasharray={i >= 3 ? undefined : '3 3'} />
          <text x={W - 2} y={y(i) + 4} textAnchor="end" className="opcard-planes-value">
            {units.formatLength(heights[key], { withUnit: false })}
          </text>
        </g>
      ))}
    </svg>
  )
}

const PLANE_NAMES: Readonly<Record<(typeof PLANES)[number], HeightPlaneName>> = {
  clearanceHeight: 'clearance', retractHeight: 'retract', feedHeight: 'feed', topHeight: 'top', bottomHeight: 'bottom',
}

/** M3 B11: the figure and "How was this calculated" read the plan the card resolved for the current
 *  inputs (else the one the last generation used): each plane's value and, in plain words, whether
 *  the person set it or it was worked out; the full working stays folded under it. */
function HeightsExtra({ op, plan, preview, flat }: { op: StoredOperation; plan: ResolvedHeightPlanV2 | undefined; preview: PlanPreview; flat?: FlatPicks }) {
  const [shown, setShown] = useState(false)
  const heights = shownHeights(op as { heights?: unknown; resolvedHeights?: Operation['resolvedHeights'] }, plan)
  return (
    <div className="opcard-heights">
      {flat && <FlatHeightRows flat={flat} heights={heights} />}
      {heights && (
        <div className="opcard-figure" data-testid="operation-card-height-figure">
          <HeightPlanes heights={heights} />
        </div>
      )}
      <Button kind="latched" form="text" on={shown} label={word('card.howCalculated')} onToggle={setShown} testId="operation-card-how" />
      {shown && (plan && heights
        ? (
          <div className="opcard-how" data-testid="operation-card-how-rows">
            {PLANES.map(key => (
              <PropRow key={key} label={word(`plane.${key}`)} testId={`operation-card-how-${PLANE_NAMES[key]}`}>
                <span className="opcard-how-row">
                  <span>{units.formatLength(heights[key])}</span>
                  <span className="opcard-note" data-testid={`operation-card-how-note-${PLANE_NAMES[key]}`}>{planeNote(plan, PLANE_NAMES[key])}</span>
                </span>
              </PropRow>
            ))}
            <Section caption={word('card.fullWorking')} defaultOpen={false} testId="operation-card-how-details">
              <ResolvedHeightPlanInspector plan={plan} defaultOpen />
            </Section>
          </div>
        )
        : <p className="opcard-note" role="status">{preview.state === 'error' ? plainReason(preview.message) : word('card.calculating')}</p>)}
    </div>
  )
}

// Design parts D4: a 2D part has no height of its own, so the card asks where the cut starts and
// ends: each edge at the stock top, at a height, or at the stock bottom. A stock face takes an
// offset from it (up is +); a height is a Z. New ones start at the stock top and go through the
// stock bottom.
const FLAT_AT: readonly FlatHeightAt[] = ['stock_top', 'height', 'stock_bottom']

interface FlatPicks {
  readonly heights: FlatPartHeights
  onPick(next: Omit<FlatPartHeights, 'byUser'>, edge: 'top' | 'bottom'): void
}

function FlatHeightRows({ flat, heights }: { flat: FlatPicks; heights: Operation['heights'] | undefined }) {
  const edges = [
    { edge: 'top', label: word('flat.top'), wcs: heights?.topHeight },
    { edge: 'bottom', label: word('flat.bottom'), wcs: heights?.bottomHeight },
  ] as const
  const options = FLAT_AT.map(at => ({ value: at, label: word(`flat.at.${at}`) }))
  const pick = (edge: 'top' | 'bottom', next: { at: FlatHeightAt; valueMm: number }) =>
    flat.onPick({ top: flat.heights.top, bottom: flat.heights.bottom, [edge]: next }, edge)
  return (
    <div className="opcard-flat" data-testid="operation-card-flat-heights">
      {edges.map(({ edge, label, wcs }) => {
        const current = flat.heights[edge]
        const valueLabel = word(current.at === 'height' ? 'flat.z' : 'flat.offset')
        return (
          <PropRow key={edge} label={label} testId={`operation-card-flat-${edge}`}>
            <span className="opcard-flat-row">
              <Select
                ariaLabel={label} testId={`operation-card-flat-${edge}-at`} value={current.at} options={options}
                onChange={at => pick(edge, { at, valueMm: flatPickValue(edge, at, wcs) })}
              />
              <span className="opcard-flat-value">
                <Tooltip text={valueLabel}>
                  <span>
                    <NumberField
                      ariaLabel={`${label} ${valueLabel}`} testId={`operation-card-flat-${edge}-value`} quantity="length" value={current.valueMm}
                      onChange={v => { if (typeof v === 'number') pick(edge, { at: current.at, valueMm: v }) }}
                    />
                  </span>
                </Tooltip>
              </span>
            </span>
          </PropRow>
        )
      })}
    </div>
  )
}

function FeedsExtra({ op, tool, onFeed }: { op: StoredOperation; tool: Tool | undefined; onFeed(field: 'feedRate' | 'plungeRate', value: number): void }) {
  const feeds = feedsOf(op as unknown as Operation, tool)
  return (
    <div className="opcard-feeds" data-testid="operation-card-feeds">
      {(['feedRate', 'plungeRate'] as const).map(field => (
        <PropRow key={field} label={word(`field.${field}`)} testId={`operation-card-feed-${field}-row`}>
          <NumberField
            ariaLabel={word(`field.${field}`)} testId={`operation-card-feed-${field}`} quantity="feed" value={feeds[field]} min={0}
            onChange={v => { if (typeof v === 'number') onFeed(field, v) }}
          />
        </PropRow>
      ))}
      <p className="opcard-note">{feeds.fromTool ? word('card.feedsFromTool') : word('card.feedsOverridden')}</p>
    </div>
  )
}

function DiagnosticsSection({ op }: { op: StoredOperation }) {
  const diagnostics = (op as { diagnostics?: unknown }).diagnostics
  const rows = Array.isArray(diagnostics) ? diagnostics as readonly { message?: string; code?: string }[] : []
  return (
    <Section caption={word('card.diagnostics')} defaultOpen={false} testId="operation-card-diagnostics">
      {rows.length === 0
        ? <p className="opcard-note">{word('card.noDiagnostics')}</p>
        : rows.map((row, i) => <p key={i} className="opcard-note">{row.message ?? row.code ?? ''}</p>)}
    </Section>
  )
}

// ─────────────────────────────────────────────────────────────── the card

interface CardBodyProps {
  readonly mode: 'create' | 'edit'
  /** A 2D part's Top/Bottom picks: the edit (the draft's or the stored operation's). */
  readonly onFlatPicks?: (next: Omit<FlatPartHeights, 'byUser'>, edge: 'top' | 'bottom') => void
  readonly setupId: string
  readonly opType: string
  readonly op: StoredOperation
  onChange(key: string, value: ParamValue): void
  onLoops(loopIds: readonly string[]): void
  onFeed(field: 'feedRate' | 'plungeRate', value: number): void
  /** A stored operation: opens it in the full editor. */
  readonly onEdit?: () => void
  readonly onNewTools?: (specs: readonly NewToolSpec[]) => void
  readonly onFloor?: (floor: FloorPicked) => void
  readonly onReferences?: (geometryId: string, role: ModelReference['role'], refs: readonly ModelReference[]) => void
  /** The height plan the caller already resolves for this operation (the create card's readiness
   *  does); without one the body resolves it. */
  readonly preview?: PlanPreview
}

function CardBody({ mode, setupId, opType, op, onChange, onLoops, onFeed, onEdit, onNewTools, onFloor, onReferences, onFlatPicks, preview: given }: CardBodyProps) {
  const schema = schemaFor(opType)
  const tools = useCamStore(s => s.toolLibrary)
  const tool = tools.find(t => t.id === op.toolId)
  const action = isMachineActionKind(opType)
  const candidate = useMemo(() => (given || action ? null : candidateOf(setupId, op)), [given, action, setupId, op])
  const own = usePlanPreview(setupId, candidate)
  const preview = given ?? own
  const stored = (op as { resolvedHeightPlan?: ResolvedHeightPlanV2 }).resolvedHeightPlan
  const plan = preview.state === 'resolved' ? preview.plan : stored
  if (!schema) return null
  const values = readValues(schema, op)
  const bottomWcsMm = shownHeights(op, plan)?.bottomHeight
  const flatHeights = mode === 'create' ? draftFlatHeights(op, bottomWcsMm) : storedFlatHeights(op, bottomWcsMm)
  const flat = flatHeights && onFlatPicks ? { heights: flatHeights, onPick: onFlatPicks } : undefined
  // a stored operation's fields that author its height plan show their value and Edit, as the
  // Properties panel does: changing one re-authors the plan in the full editor
  // WO-3388: on the types whose height plan the card authors, those fields edit the stored operation
  // here (the store re-authors its plan), so none opens the full editor
  // Target end: switching Automatic to WCS Z starts at the depth the plan resolved (what the card showed), not
  // the stored seed (-5 / 0), so the person edits the number they were looking at
  const onChangeKeepingDepth = (key: string, value: ParamValue) => {
    const switching = key === 'heightPlan.mode' && value === 'explicit_depth' && values[key] !== 'explicit_depth'
    onChange(key, value)
    const shown = switching && plan ? shownHeights(op, plan) : undefined
    if (!shown || !Number.isFinite(shown.bottomHeight)) return
    if ('heightPlan.explicitEndWcsMm' in values) {
      if (Number.isFinite(shown.topHeight)) onChange('heightPlan.explicitStartWcsMm', shown.topHeight)
      onChange('heightPlan.explicitEndWcsMm', shown.bottomHeight)
    } else if ('heightPlan.explicitTargetWcsMm' in values) onChange('heightPlan.explicitTargetWcsMm', shown.bottomHeight)
  }
  const authoring = new Set(mode === 'edit' && !reauthorsOnCard(opType) ? heightAuthoringKeys(schema) : [])
  const slotProps: SlotProps = { op, opType, onChange, onLoops, onEdit, onNewTools, onFloor, onReferences, plan }
  const renderSlot = (decl: ParamDecl): ReactNode => {
    if (authoring.has(decl.key)) return <AuthoringValue {...slotProps} decl={decl} values={values} />
    if (decl.key === 'toolId') return <ToolSlot {...slotProps} />
    if (decl.key === 'params.geometryId') return <GeometrySlot {...slotProps} />
    if (decl.key === 'geometrySelections') return <PartSlot {...slotProps} />
    if (decl.key === 'params.faceScope') return <FacesSlot {...slotProps} />
    if (decl.key === ROUGH_SCOPE_KEY && SCOPE_TYPES.has(opType)) return <ScopeSlot {...slotProps} />
    if (decl.key === THREAD_PRESET_KEY) return <ThreadPresetSlot {...slotProps} />
    if (decl.key === 'params.heightReference' && DATUM_TYPES.has(opType)) return <ReferencePlaneSlot op={op} decl={decl} setupId={setupId} onChange={onChange} />
    if (decl.key === RUN_MACRO_KEY && opType === 'run_macro') return <MacroSlot {...slotProps} />
    return undefined
  }
  const summaries = action ? {} : summariesOf(schema, values, op, opType, tool, plan)
  // P7: the tip offset field's warning sign, from the Chamfer's last generate
  const tipWarning = mode === 'edit' ? chamferTipWarning(op as unknown as Operation) : null
  const extras: Partial<Record<ParamGroup, ReactNode>> = action ? {} : {
    heights: <HeightsExtra op={op} plan={plan} preview={preview} flat={flat} />,
    feeds: <FeedsExtra op={op} tool={tool} onFeed={onFeed} />,
    linking: linkingNotesOf(op.linkingNotes).map((note, index) => <p key={index} className="opcard-note" data-testid="operation-linking-note">{note}</p>),
  }
  return (
    <>
      <OpSchemaForm
        schema={schema} values={values} onChange={onChangeKeepingDepth} context={{ toolDiameter: tool?.diameter }}
        renderSlot={renderSlot} slotKeys={new Set([THREAD_PRESET_KEY, RUN_MACRO_KEY, ...(DATUM_TYPES.has(opType) ? ['params.heightReference'] : []), ...(SCOPE_TYPES.has(opType) ? [ROUGH_SCOPE_KEY] : []), ...authoring])} extras={extras}
        summaries={summaries} wideKeys={WIDE} folded={FOLDED} oneOpen="operation-card"
        {...(tipWarning ? { warnings: new Map([['params.tipOffset', tipWarning]]) } : {})}
      />
      {opType === 'adaptive_clearing_2d' && <DiagnosticsSection op={op} />}
    </>
  )
}

function NameRow({ value, onCommit, live, onDone }: { value: string; onCommit(name: string): void; live: boolean; onDone(): void }) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <PropRow label={word('card.name')} testId="operation-card-name-row">
      <span
        className="opcard-slot"
        onBlur={e => {
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
          if (draft !== null) { onCommit(draft); setDraft(null) }
          onDone()
        }}
        onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLElement).blur() }}
      >
        <TextField ariaLabel={word('card.name')} testId="operation-card-name" value={draft ?? value}
          onChange={v => (live ? onCommit(v) : setDraft(v))} />
      </span>
    </PropRow>
  )
}

/** Renaming, as M1 does it: from the header's More menu. The name field shows only while renaming,
 *  so the card opens on its sections. */
function useRename(value: string, live: boolean, onCommit: (name: string) => void, withTools = true) {
  const [renaming, setRenaming] = useState(false)
  return {
    menu: (
      <>
        <Button kind="momentary" form="text" label={word('card.rename')} testId="operation-card-rename" onPress={() => setRenaming(true)} />
        {withTools && (
          <Button kind="momentary" form="text" label={word('card.toolLibrary')} testId="operation-card-tool-library"
            onPress={() => useCamStore.getState().openModal('tool-library')} />
        )}
      </>
    ),
    menuLabel: word('card.more'),
    row: renaming ? <NameRow value={value} live={live} onCommit={onCommit} onDone={() => setRenaming(false)} /> : null,
  }
}

const WIDE: ReadonlySet<string> = new Set(['toolId'])
/** Sections M1 shows folded: their summary says what is in them. */
const FOLDED: ReadonlySet<ParamGroup> = new Set<ParamGroup>(['linking', 'feeds'])

const length = (mm: unknown) => (typeof mm === 'number' ? units.formatLength(mm, { trim: true, withUnit: false }) : NO_VALUE)

/** P4-143: the pocket floors Side Auto stops these loops at, in the active setup's WCS. */
function autoFloorsWcs(part: ImportedGeometry, loopIds: readonly string[], bottomWcs: number) {
  const state = useCamStore.getState()
  const setup = state.project.setups.find(s => s.id === state.project.activeSetupId)
  return setup ? contourAutoFloors(part, loopIds, setup.wcs.origin.z, bottomWcs) : undefined
}

/** The one-line summary at the right of each section caption, as M1 shows them ("T3 · 6 mm flat",
 *  "top 0 · bottom -8"): the tool, the geometry, the top and bottom, the stepover and stepdown, the
 *  entry, the feeds. A section with nothing to sum up has none. */
function summariesOf(schema: OpSchema, values: ParamValues, op: StoredOperation, opType: string, tool: Tool | undefined, plan: ResolvedHeightPlanV2 | undefined): Partial<Record<ParamGroup, string>> {
  const shown = new Map(opSchema.visibleParams(schema, values).map(p => [p.key, p]))
  const choiceLabel = (key: string) => {
    const choice = (shown.get(key)?.choices ?? []).find(c => c.value === values[key])
    return choice ? resolveMessage(choice.labelKey) : undefined
  }
  const out: Partial<Record<ParamGroup, string>> = {}
  if (tool) out.tool = tool.toolNumber ? `T${tool.toolNumber} · ${tool.name}` : tool.name
  const params = (op.params ?? {}) as Record<string, unknown>
  const source = shown.has('params.geometryId') ? geometryChoices(opType, values).find(c => c.id === params.geometryId) : undefined
  const pickedIds = Array.isArray(params.loopIds) ? (params.loopIds as string[]) : []
  const floorWord = FACE_PICK_TYPES[opType]
  const solid = source ? useCamStore.getState().project.geometry.find(g => g.id === source.id) : undefined
  // WO-3388 slice 3: a face picked on a modelled part is one region too
  const modelFace = source !== undefined && floorWord !== undefined && solid?.type === 'model' &&
    (draftModelReferences(opType, op, solid) ?? []).some(r => r.role === 'machining-boundary')
  if (modelFace) {
    out.geometry = word(floorWord === 'card.pocketFloor' ? 'card.onePocketRegion' : 'card.onePickedFace')
  } else if (source && floorWord !== undefined && isFloorPick(solid, pickedIds)) {
    // a face picked on the part is one region, as M1 sums it up ("1 pocket region"); the part's
    // top face is named as itself (M3 B11), not as a pocket
    out.geometry = floorFace(solid, pickedIds)?.top
      ? pickedFaceName(floorWord, op, solid, pickedIds, plan)
      : word(floorWord === 'card.pocketFloor' ? 'card.onePocketRegion' : 'card.onePickedFace')
  } else if (source) {
    const picked = pickedIds.length
    out.geometry = `${source.name} · ${word('card.loopsPicked', { picked: picked || source.loops.length, total: source.loops.length })}`
  } else if (shown.has('geometrySelections')) {
    const id = Array.isArray(op.geometrySelections) ? op.geometrySelections[0] : undefined
    const solid = solidChoices().find(g => g.id === id)
    if (solid) out.geometry = solid.name
    // M3 B11: an Adaptive rough sums up its roughing scope beside its solid
    if (SCOPE_TYPES.has(opType)) {
      const scope = scopeLabel(values[ROUGH_SCOPE_KEY] === true)
      out.geometry = out.geometry ? `${out.geometry} · ${scope}` : scope
    }
  } else if (shown.has('params.boundarySource')) {
    out.geometry = choiceLabel('params.boundarySource')
  }
  // M3 B11: the planes the operation cuts at (its plan), not its authoring seed
  const heights = shownHeights(op as { heights?: unknown; resolvedHeights?: Operation['resolvedHeights'] }, plan) as Partial<Operation['heights']> | undefined
  if (heights && typeof heights.topHeight === 'number' && typeof heights.bottomHeight === 'number') {
    out.heights = word('summary.heights', { top: length(heights.topHeight), bottom: length(heights.bottomHeight) })
    // P4-143: Side Auto stops a pocket's wall and islands at its floor, above the end of cut; say where
    const auto = opType === 'contour_2d' && params.side === 'auto' && solid
      ? autoFloorsWcs(solid, pickedIds, heights.bottomHeight) : undefined
    if (auto?.every) {
      // every loop stops at a floor: that is the bottom the cut reaches
      out.heights = word('summary.heights', { top: length(heights.topHeight), bottom: length(Math.min(...auto.floors)) })
    } else if (auto && auto.floors.length > 0) {
      out.heights += ` · ${word('summary.floors', { floors: auto.floors.map(length).join(', ') })}`
    }
  }
  const passes = (op.passes ?? {}) as Record<string, unknown>
  if (shown.has('passes.stepdown')) {
    out.passes = shown.has('passes.stepover')
      ? word('summary.passes', { over: length(passes.stepover), down: length(passes.stepdown) })
      : word('summary.down', { down: length(passes.stepdown) })
  }
  const entry = choiceLabel('linking.entryType')
  if (entry) {
    const angle = shown.has('linking.rampAngle') ? (op.linking as Record<string, unknown> | undefined)?.rampAngle : undefined
    out.linking = typeof angle === 'number' ? `${entry} ${units.formatAngle(angle, { trim: true })}` : entry
  }
  if (!isMachineActionKind(opType)) {
    const feeds = feedsOf(op as unknown as Operation, tool)
    out.feeds = word('summary.feeds', { feed: units.formatFeed(feeds.feedRate, { trim: true }), plunge: units.formatFeed(feeds.plungeRate, { trim: true, withUnit: false }) })
  }
  return out
}


// ─────────────────────────────────────────────────────────────── what it cuts (M3 B11)

/** The parts and stock this operation cuts, kept current with the project. */
function useOperationTarget(setupId: string, op: { params?: unknown; geometrySelections?: unknown }): OperationTarget | undefined {
  const setups = useCamStore(s => s.project.setups)
  const geometry = useCamStore(s => s.project.geometry)
  const stocks = useCamStore(s => s.project.stocks)
  const nests = useCamStore(s => s.project.nests)
  return useMemo(() => operationTarget({ setups, geometry, stocks, nests }, setupId, op), [setups, geometry, stocks, nests, setupId, op])
}

interface FocusViewport { setOperationFocus?(focus: { partIds: readonly string[]; stockIds: readonly string[] } | null): void }
const focusViewport = (): FocusViewport | null => ((window as unknown as Record<string, unknown>).__cncViewport as FocusViewport | undefined) ?? null

/** While the card is open the view shows what it cuts: its parts selected, every other part and
 *  stock dimmed. Its toolpath stays as it is. Closing the card gives the view back. */
function useOperationFocus(target: OperationTarget | undefined, geometryCount: number): void {
  const partIds = target?.parts.map(p => p.id) ?? []
  const stockIds = target?.stock ? [target.stock.id] : []
  const key = `${partIds.join(',')}|${stockIds.join(',')}|${geometryCount}`
  useEffect(() => {
    focusViewport()?.setOperationFocus?.(target ? { partIds, stockIds } : null)
    return () => focusViewport()?.setOperationFocus?.(null)
    // the key carries the ids (a fresh array each render would re-run it)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, target === undefined])
}

/** The card's line under its header: what it cuts, in which stock and setup, or that a part it
 *  cuts is not in the setup's stock. */
function TargetLine({ target }: { target: OperationTarget | undefined }) {
  if (!target) return null
  if (target.stock && target.outside.length > 0) {
    const text = target.outside.length === 1
      ? word('target.notIn', { part: target.outside[0], stock: target.stock.name })
      : word('target.notInMany', { parts: target.outside.join(', '), stock: target.stock.name })
    return <p className="opcard-target" data-tone="warn" role="status" data-testid="operation-card-target">{text}</p>
  }
  const names = target.parts.map(p => p.name)
  const parts = names.length === 0 ? undefined : names.length <= 2 ? names.join(', ') : word('target.parts', { count: names.length })
  const pieces = [
    parts !== undefined ? word('target.cuts', { parts }) : undefined,
    target.stock ? word(parts !== undefined ? 'target.inStock' : 'target.inStockFirst', { stock: target.stock.name }) : undefined,
    target.setupName,
  ].filter((piece): piece is string => piece !== undefined)
  return <p className="opcard-target" data-testid="operation-card-target">{pieces.join(' · ')}</p>
}

/** The card for the operation being created. */
export function OperationCreateCard() {
  const target = useOperationCreateTarget()
  const candidate = useMemo(
    () => (target && !isMachineActionKind(target.opType) ? candidateOf(target.setupId, target.draft) : null), [target])
  const preview = usePlanPreview(target?.setupId ?? '', candidate)
  const readiness = useMemo(() => (target ? draftReadiness(target.setupId, target.draft, preview) : { canCreate: false }), [target, preview])
  if (!target) return null
  const { opType } = target
  const action = isMachineActionKind(opType)
  const title = action ? machineActionLabel(opType as MachineAction['kind']) : String(target.draft.name || word('card.newOperation'))
  // M3 B11: the reason in the card's words (it has sections, not the dialog's tabs)
  // rule 11: a Create that is off always says why on the card, even while the plan is still being
  // worked out (no refusal yet), not only in its tooltip
  const message = readiness.canCreate ? undefined : plainReason(readiness.message) ?? word('card.calculating')
  const reason: Availability | undefined = message === undefined ? undefined
    : { ready: false, reason: `${AREA}:card.createReason`, params: { reason: message } }
  const create = (t: CreateTarget) => { createFromDraft(t) }
  // M3 B11: the refusal names what works, and the card opens it in one click
  const wholeRough = !readiness.canCreate && isNoDeckRefusal(readiness.message)
  return <CreateCardView target={target} title={title} reason={reason} message={message} wholeRough={wholeRough} preview={preview} onCreate={() => create(target)} />
}

function CreateCardView({ target, title, reason, message, wholeRough, preview, onCreate }: {
  target: CreateTarget; title: string; reason: Availability | undefined; message: string | undefined; wholeRough: boolean; preview: PlanPreview; onCreate(): void
}) {
  const { opType } = target
  const rename = useRename(String(target.draft.name ?? ''), true, v => editLiveDraft('name', v), !isMachineActionKind(opType))
  const cuts = useOperationTarget(target.setupId, target.draft)
  useOperationFocus(isMachineActionKind(opType) ? undefined : cuts, useCamStore(s => s.project.geometry.length))
  return (
    <div className="opcard" data-testid="operation-card" data-mode="create">
      <Card
        title={title} icon={iconOf(opType)} status={{ tone: 'accent', label: word('state.new'), testId: 'operation-card-state' }}
        footer={{
          cancel: { label: word('card.cancel'), onPress: cancelOperationCreate },
          primary: { label: word('card.create'), availability: reason, onPress: onCreate },
        }}
        onClose={cancelOperationCreate} closeLabel={word('card.close')} menu={rename.menu} menuLabel={rename.menuLabel}
      >
        {!isMachineActionKind(opType) && <TargetLine target={cuts} />}
        {rename.row}
        <CardBody
          mode="create" setupId={target.setupId} opType={opType} op={target.draft}
          onChange={editLiveDraft} onLoops={selectLiveDraftLoops} onNewTools={addToolsForLiveDraft} onFloor={pickLiveFloor} onReferences={pickLiveModelReferences} preview={preview}
          onFlatPicks={editLiveFlatPicks}
          onFeed={(field, value) => {
            const fo = (target.draft.feedrateOverride ?? {}) as Record<string, unknown>
            useOperationCreateTarget.setState({ ...target, draft: { ...target.draft, feedrateOverride: { ...fo, enabled: true, [field]: value } } }, true)
          }}
        />
        {/* rule 11: why Create is off sits next to Create, pinned to the foot of the card while the
            fields scroll, never only at the top where a scrolled card hides it */}
        {(message || wholeRough) && (
          <div className="opcard-create-why" data-testid="operation-card-create-why">
            {message && <p className="opcard-reason" role="status" data-testid="operation-card-create-reason">{message}</p>}
            {wholeRough && (
              <span className="opcard-next">
                <Button kind="momentary" form="small" icon="route" label={word('card.wholeRough')} testId="operation-card-whole-rough" onPress={openWholePartRough} />
              </span>
            )}
          </div>
        )}
      </Card>
    </div>
  )
}

/** The card for the selected operation or machine action (the Properties card of the Toolpath
 *  workspace). */
export function OperationPropertiesCard() {
  // select the stored pieces, then read the item from them (a fresh object per render would loop)
  const activeId = useCamStore(s => s.project.activeOperationId)
  const setups = useCamStore(s => s.project.setups)
  const item = useMemo(() => selectedItem({ project: { activeOperationId: activeId, setups } }), [activeId, setups])
  if (!item) return null
  return item.action
    ? <ActionPropertiesCard setupId={item.setupId} action={item.action} />
    : <StoredOperationCard setupId={item.setupId} op={item.op!} />
}

function ActionPropertiesCard({ setupId, action }: { setupId: string; action: MachineAction }) {
  const commit = (key: string, value: ParamValue) => editMachineAction(setupId, action.id, key, value)
  const rename = useRename(action.name, false, v => commit('name', v), false)
  return (
    <div className="opcard" data-testid="operation-card" data-mode="edit">
      <Card title={action.name || machineActionLabel(action.kind)} icon={iconOf(action.kind)} menu={rename.menu} menuLabel={rename.menuLabel}>
        {rename.row}
        {action.kind === 'operator_stop'
          ? <ActionTextRow value={action.message} onCommit={v => commit('message', v)} />
          : <CardBody mode="edit" setupId={setupId} opType="run_macro" op={action as unknown as StoredOperation}
              onChange={commit} onLoops={() => undefined} onFeed={() => undefined} />}
      </Card>
    </div>
  )
}

function StoredOperationCard({ setupId, op }: { setupId: string; op: Operation }) {
  const schema = schemaFor(op.type)
  const openFull = () => openFullEditor(() => useCamStore.getState().openEditOperation(setupId, op.id))
  const rename = useRename(op.name, false, v => editStoredOperation(setupId, op.id, 'name', v))
  const close = () => useCamStore.getState().setActiveOperation(null)
  const cuts = useOperationTarget(setupId, op)
  useOperationFocus(cuts, useCamStore(s => s.project.geometry.length))
  // WO-3372: an operation whose cuts never touch the stock says so, under the card's header
  const stockMiss = useStockMissNote(setupId, op)
  // Architect 11-18: the pill reads the same state as that line (never a green Ready above "Cuts nothing")
  const { pill, reason } = operationState(op, stockMiss !== null)
  const cornerLoad = cornerLoadText(op)
  // P1-129 (owner 11-25): a Chamfer tip pushed into uncut stock is a sign, its words on hover
  const tipUncut = tipIntoStockText(op, useCamStore(s => s.project.geometry))
  // The owner 11-14: what posting says about this operation's toolpath is said here, not in Post
  const postNotes = useOperationPostNotes(op)
  // WO-3388: an edit the operation cannot be built with is not made, and says why here
  const [refused, setRefused] = useState<string | undefined>(undefined)
  return (
    <div className="opcard" data-testid="operation-card" data-mode="edit">
      <Card
        title={op.name} icon={iconOf(op.type)} status={pill} menu={rename.menu} menuLabel={rename.menuLabel}
        headerTools={(
          <>
            {tipUncut !== null && <WarnSign testId="operation-card-tip-uncut" text={tipUncut} />}
            {/* M3 B7: the one click that plays this operation in place (Play mode, its card stays) */}
            <Button kind="momentary" form="icon" icon="circle-play" label={word('card.play')} testId="operation-card-play"
              onPress={() => playOperation(setupId, op.id)} />
          </>
        )}
        onClose={close} closeLabel={word('card.close')}
        footer={{
          cancel: { label: word('card.close'), onPress: close },
          primary: { label: word('card.generate'), onPress: () => { void useCamStore.getState().computeOperationToolpath(setupId, op.id) } },
        }}
      >
        <TargetLine target={cuts} />
        {reason && <p className="opcard-reason" data-testid="operation-card-reason">{reason}</p>}
        {stockMiss !== null && <p className="opcard-target" data-tone="warn" role="status" data-testid="operation-card-stock-miss">{stockMiss}</p>}
        {postNotes.map((note, index) => <p key={index} className="opcard-target" data-tone="warn" role="status" data-testid="operation-card-post-note">{note}</p>)}
        {cornerLoad !== null && (
          // Owner 11-13 (c): a hint with an optional switch; nothing changes until it is pressed
          <div className="opcard-target opcard-hint" data-tone="warn" role="status" data-testid="operation-card-corner-load">
            <span>{cornerLoad}</span>
            <Button kind="momentary" form="text" label={textFor('pocket-corner-load')('switch')} testId="operation-card-corner-load-switch"
              onPress={() => switchPocketToAdaptive(setupId, op)} />
          </div>
        )}
        {refused !== undefined && <p className="opcard-reason" role="status" data-testid="operation-card-edit-refused">{refused}</p>}
        {rename.row}
        {schema
          ? (
            <CardBody
              mode="edit" setupId={setupId} opType={op.type} op={op as unknown as StoredOperation}
              onChange={(key, value) => setRefused(editStoredOperation(setupId, op.id, key, value))}
              onLoops={ids => setRefused(editStoredLoops(setupId, op.id, ids))}
              onFeed={(field, value) => editStoredFeed(setupId, op.id, field, value)}
              onFlatPicks={(next, edge) => editStoredFlatHeights(setupId, op.id, next, edge)}
              onEdit={openFull}
            />
          )
          : null}
      </Card>
    </div>
  )
}

function ActionTextRow({ value, onCommit }: { value: string; onCommit(v: string): void }) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <PropRow label={word('field.stopMessage')} testId="operation-card-message-row">
      <span className="opcard-slot" onBlur={() => { if (draft !== null) { onCommit(draft); setDraft(null) } }}>
        <TextField ariaLabel={word('field.stopMessage')} testId="opschema-message" value={draft ?? value} onChange={setDraft} />
      </span>
    </PropRow>
  )
}
