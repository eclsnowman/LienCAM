import { rotationMatrixXYZ } from '../../lib/geometry/rotationMatrixXYZ'
import { mat4ToPose } from '../../lib/workholding/pose'
import { setupAuthoringDecision, type SetupAuthoringFacts } from '../../kernel/authoring'
import { textFor, useText } from '../../i18n'
import { useState, useEffect, useCallback, useMemo, useLayoutEffect, useRef } from 'react'
import { useCamStore, resolveSetupBoreOriginPick, resolveSetupCircleOriginPick, smartHeightStockBounds } from '../../store'
import { withPartLinked } from '../../lib/project/partLinks'
import type { PartLink } from '../../types/beds'
import type { FeatureRef, HeightIntentV1, HeightPlaneName, WCS, Setup, Vec3, Stock, OriginBinding, Project, ImportedGeometry } from '../../types'
import { DERIVED_STOCK_ID } from '../../store/migrateHierarchy'
import { resolveOwningModelItemId } from '../../lib/cam/modelOrigin'
import { readModelBodyFaceFacts } from '../../lib/cam/modelBodyHoleRecognition'
import { ensureDocumentArchiveHydrated, DocumentHydrationFailedError } from '../../doc/documentHolder'
import { useDialogFocus } from '../../hooks/useDialogFocus'
import { deriveModelBodyCircularOrigin } from '../../lib/cam/modelBodyDerive'
import { effectiveStockIdForCompute, pickDefaultSetupStock, stockWorldBounds } from '../../store/stockAssignment'
import { conflictingWorkOffsetClaim, FIXTURE_OFFSETS, isFixtureOffset, setupOwnsFixtureOffset, usedFixtureOffsetsForStock, wcsBoundStockId, wcsStockCornerBinding } from '../../lib/post/workOffsets'
import { planSecondSideSetup, type FlipAxis, type SecondSidePlan, type SecondSideRefusal } from '../../lib/cam/flipSetup'
import { cloneHeightIntent, defaultHeightIntent, heightParamsFromSetupIntent, refreshSetupOwnedSmartHeightSafety, sameHeightIntent, setupDefaultHeightIntent } from '../../lib/cam/heightIntent'
import { resolveSetupSupportPlane, setupFixtureStack, setupSupportPlane, type FixtureStackItem, type FixtureStackItemType, type SetupSupportPlaneMode } from '../../lib/cam/types'
export const words = textFor('setup-stock-tools-machine-post')

function machiningRotationOf(wcs: WCS): Vec3 {
  const { xAxis: x, yAxis: y, zAxis: z } = wcs
  return mat4ToPose([x.x, x.y, x.z, 0, y.x, y.y, y.z, 0, z.x, z.y, z.z, 0, 0, 0, 0, 1]).rotation
}

function serializableAxis(v: Vec3): Vec3 {
  return { x: v.x === 0 ? 0 : v.x, y: v.y === 0 ? 0 : v.y, z: v.z === 0 ? 0 : v.z }
}


// WO-362 audit fix: the "genuinely cannot recover" branch's stated way
// forward. `DocumentHydrationFailedError` carries this module's internal
// vocabulary in its own `.message` ("durable checkpoint", a raw Model Item
// id) - useful in a console.error, useless (worse: confusing) shown raw to
// Operator, whose whole complaint was "if I am doing something wrong it is not
// intuitive what is wrong." Re-opening the project file is the one action
// that is actually true here: `loadProjectFromFile` decodes the file's own
// inline `document` blob directly (proven by this WO's first test describe
// block), bypassing the durable checkpoint this failure means could not be
// read - so it recovers even when the checkpoint genuinely cannot.
export const DOCUMENT_HYDRATION_FAILED_MESSAGE = 'SetupModal.documentHydrationFailed' as const

/** Resolve the stock already assigned to the model geometry used by a
 * circular-feature origin. This uses the same ownership resolver as CAM
 * compute, including nest seeds and the derived-stock model-body rule. */
export function resolveSetupFeatureStockId(project: Project, geoId: string): string | null {
  const geometry = project.geometry.find((candidate) => candidate.id === geoId)
  if (!geometry) return null
  const stockId = effectiveStockIdForCompute(
    geometry,
    project.nests ?? [],
    project.stocks ?? [],
  )
  return stockId && (project.stocks ?? []).some((stock) => stock.id === stockId)
    ? stockId
    : null
}

// WO-337: both ends of a picked bore/boss, so the Top/Bottom toggle is instant
// (no second kernel round trip) - populated only by a LIVE pick this session;
// a restored (edit-mode) binding has no snapshot to derive the other end from,
// so these stay undefined until the user re-picks, and the toggle hides.
export type BoreBinding = {
  targetKind: 'cylinder' | 'circle'
  geoId: string
  bodyId: string
  modelItemId: string
  faceStableId?: string
  edgeStableId?: string
  localCenter: Vec3
  diameter: number
  topOrigin?: Vec3
  bottomOrigin?: Vec3
  topLocalCenter?: Vec3
  bottomLocalCenter?: Vec3
}

export type VertexPickResult = { pos: Vec3; geoId?: string; localPt?: Vec3 }
export type StockCornerPickResult = {
  stockId: string
  row: 0 | 1 | 2
  col: 0 | 1 | 2
  face: 'top' | 'bottom'
  pos: Vec3
}

export type VpHandle = {
  getStockBounds?: (stockId?: string) => { min: Vec3; max: Vec3 } | null
  setWCSOrigin?: (origin: Vec3, label: string) => void
  enterWCSGizmoMode?: (origin: Vec3, onChange: (p: Vec3) => void) => void
  exitWCSGizmoMode?: () => void
  enterVertexPickMode?: (cb: (result: VertexPickResult) => void) => void
  exitVertexPickMode?: () => void
  enterStockCornerPickMode?: (
    cb: (result: StockCornerPickResult) => void,
    allowedStockIds?: readonly string[],
  ) => void
  exitStockCornerPickMode?: () => void
  setBrepPickMode?: (
    kind: 'face' | 'edge' | 'face-or-edge' | null,
    callback?:
      | ((
          sel: { geoId: string; kind: 'face' | 'edge'; index: number; surfaceType?: number; isModelFace?: boolean; isModelEdge?: boolean },
          nowSelected: boolean
        ) => void)
      | null,
    allowedGeoId?: string | null,
  ) => void
  // WO-337: attached SEPARATELY from setBrepPickMode (not a positional arg on
  // it) - the app's real CNCViewport subclass overrides setBrepPickMode and
  // would silently drop an extra argument there. A distinct method has no
  // override to fall through.
  setBrepPickHoverCallback?: (
    onHover:
      | ((
          sel: { geoId: string; kind: 'face' | 'edge'; index: number; surfaceType?: number; isModelFace?: boolean; isModelEdge?: boolean } | null,
        ) => void)
      | null,
  ) => void
  /** WO-337: viewport marker for "where the WCS zero will land" - null clears it. */
  setZeroPointPreview?: (origin: Vec3 | null) => void
  /** WO-366: labeled workspace targets; a second click confirms one. */
  setZeroPointChoices?: (
    choices: readonly { id: string; label: string; position: Vec3 }[] | null,
    onSelect?: ((id: string) => void) | null,
  ) => void
}
export const getVp = (): VpHandle | null =>
  ((window as unknown as Record<string, unknown>).__cncViewport as VpHandle) ?? null

// 9 positions on each face (3×3 grid): [row, col, xFrac, yFrac]
// row 0 = back (Y max), row 2 = front (Y min)
// col 0 = left (X min), col 2 = right (X max)
export const CORNER_DEFS = [
  { row: 0, col: 0, xF: 0,   yF: 1,   get label() { return words("SetupModal.back_left") }    },
  { row: 0, col: 1, xF: 0.5, yF: 1,   get label() { return words("SetupModal.back_center") }  },
  { row: 0, col: 2, xF: 1,   yF: 1,   get label() { return words("SetupModal.back_right") }   },
  { row: 1, col: 0, xF: 0,   yF: 0.5, get label() { return words("SetupModal.mid_left") }     },
  { row: 1, col: 1, xF: 0.5, yF: 0.5, get label() { return words("SetupModal.center") }       },
  { row: 1, col: 2, xF: 1,   yF: 0.5, get label() { return words("SetupModal.mid_right") }    },
  { row: 2, col: 0, xF: 0,   yF: 0,   get label() { return words("SetupModal.front_left") }   },
  { row: 2, col: 1, xF: 0.5, yF: 0,   get label() { return words("SetupModal.front_center") } },
  { row: 2, col: 2, xF: 1,   yF: 0,   get label() { return words("SetupModal.front_right") }  },
]

export function cornerToWorld(
  c: (typeof CORNER_DEFS)[0],
  bounds: { min: Vec3; max: Vec3 },
  face: 'top' | 'bottom'
): Vec3 {
  return {
    x: bounds.min.x + c.xF * (bounds.max.x - bounds.min.x),
    y: bounds.min.y + c.yF * (bounds.max.y - bounds.min.y),
    z: face === 'top' ? bounds.max.z : bounds.min.z,
  }
}

export const G_OFFSETS = FIXTURE_OFFSETS

export const FLIP_AXES: ReadonlyArray<{ value: FlipAxis; label: string }> = [
  // Short enough to read whole inside the select (the long form truncated).
  { value: 'x', get label() { return words("SetupModal.x_front_and_back_swap") } },
  { value: 'y', get label() { return words("SetupModal.y_left_and_right_swap") } },
]

export const FIXTURE_STACK_TYPES: ReadonlyArray<{ value: FixtureStackItemType; label: string }> = [
  { value: 'spoilboard', get label() { return words("SetupModal.spoilboard") } },
  { value: 'vise', get label() { return words("SetupModal.vise") } },
  { value: 'fixed_jaw', get label() { return words("SetupModal.fixed_jaw") } },
  { value: 'soft_jaw', get label() { return words("SetupModal.soft_jaw") } },
  { value: 'custom', get label() { return words("SetupModal.custom_riser") } },
]

export const SUPPORT_PLANE_MODES: ReadonlyArray<{ value: SetupSupportPlaneMode; label: string }> = [
  { value: 'machine_table', get label() { return words("SetupModal.machine_table") } },
  { value: 'spoilboard', get label() { return words("SetupModal.spoilboard_top") } },
  { value: 'vise_bed', get label() { return words("SetupModal.vise_bed") } },
  { value: 'fixed_jaw_shelf', get label() { return words("SetupModal.fixed_jaw_shelf") } },
  { value: 'soft_jaw_step', get label() { return words("SetupModal.soft_jaw_step") } },
  { value: 'stock_bottom', get label() { return words("SetupModal.stock_bottom") } },
  { value: 'custom', get label() { return words("SetupModal.custom_plane") } },
]

export function fixtureStackItem(type: FixtureStackItemType = 'spoilboard'): FixtureStackItem {
  const label = FIXTURE_STACK_TYPES.find((option) => option.value === type)?.label ?? words("SetupModal.fixture_layer")
  return {
    id: crypto.randomUUID(),
    name: label,
    type,
    height: 0,
    visible: true,
  }
}

export const defaultStock = (): Stock => ({
  type: 'rectangular',
  offsetX: 0, offsetY: 0, offsetZTop: 5, offsetZBottom: 0,
  // No material field exists yet; a stock has no material until the user can
  // set one (Operator ruling 2026-08-21: "where are you getting ... wood? I never
  // specified that"). The old 'wood' default leaked into the program card.
  material: '',
})

export const MODAL_KEYBOARD_EXCLUSION_SELECTOR = [
  'button',
  'select',
  'option',
  'textarea',
  'a[href]',
  'summary',
  '[contenteditable]:not([contenteditable="false"])',
  '[aria-multiline="true"]',
  '[role="button"]',
  '[role="link"]',
  '[role="combobox"]',
  '[role="listbox"]',
  '[role="option"]',
  '[role="menu"]',
  '[role="menuitem"]',
].join(',')

export function isSafeModalEnterTarget(target: EventTarget | null, panel: HTMLElement | null): boolean {
  if (!(target instanceof Element) || panel === null || !panel.contains(target)) return false
  if (target.closest(MODAL_KEYBOARD_EXCLUSION_SELECTOR) !== null) return false

  const input = target.closest('input')
  if (!(input instanceof HTMLInputElement)) return true
  return !input.disabled && [
    'text', 'number', 'search', 'email', 'password', 'tel', 'url',
  ].includes(input.type)
}

/** The Setup form: everything the Setup window and the Setup card share. */
/** The option types the Setup views cast their select values to (the engine types, named here so a view imports none). */
export type SetupFlipAxis = FlipAxis
export type SetupFixtureStackType = FixtureStackItemType
export type SetupPlaneMode = SetupSupportPlaneMode

export function useSetupForm(panelTestId = 'setup-modal-panel') {
  const setupText = useText('machine-definition.wo3207')
  const words = useText('setup-stock-tools-machine-post')
  const activeModal    = useCamStore((s) => s.activeModal)
  const closeModal     = useCamStore((s) => s.closeModal)
  const addConsoleEvent = useCamStore((s) => s.addConsoleEvent)
  const editingSetupId = useCamStore((s) => s.editingSetupId)
  const project        = useCamStore((s) => s.project)
  const displayUnits   = useCamStore((s) => s.appSettings.displayUnits)

  const isOpen     = activeModal === 'new-setup' || activeModal === 'edit-setup'
  const isEditMode = activeModal === 'edit-setup'
  const dialogFocusRef = useDialogFocus<HTMLDivElement>()

  // ── Local form state ──────────────────────────────────────────────────────
  const [name,            setName]            = useState<string>(words("SetupModal.setup_1"))
  const [fixture,         setFixture]         = useState<54|55|56|57|58|59>(54)
  const [originMode,      setOriginMode]      = useState<'corner' | 'manual' | 'gizmo' | 'snap' | 'bore'>('corner')
  const [cornerFace,      setCornerFace]      = useState<'top' | 'bottom'>('top')
  const [selCorner,       setSelCorner]       = useState<{ row: number; col: number }>({ row: 2, col: 0 })
  const [machiningRotation, setMachiningRotation] = useState<Vec3>({ x: 0, y: 0, z: 0 })
  const [origin,          setOrigin]          = useState<Vec3>({ x: 0, y: 0, z: 0 })
  const [stockBounds,     setStockBounds]     = useState<{ min: Vec3; max: Vec3 } | null>(null)
  const [selectedStockId, setSelectedStockId] = useState<string | null>(null)
  const [isPickingStockCorner, setIsPickingStockCorner] = useState(false)
  const [stockPickError, setStockPickError] = useState<string | null>(null)
  const [isPickingVertex, setIsPickingVertex] = useState(false)
  const [snapGeoId,       setSnapGeoId]       = useState<string | undefined>(undefined)
  const [snapLocalPt,     setSnapLocalPt]     = useState<Vec3 | undefined>(undefined)
  // WO-1425: whether a REAL vertex pick has resolved in Snap mode this editing
  // session, tracked independently of `origin` - `origin` is shared, mutable
  // draft state that carries over from whichever mode was active before Snap,
  // so its coordinate values alone are not evidence a Snap pick ever happened.
  const [snapVertexPicked, setSnapVertexPicked] = useState(false)
  // WO-294: a setup origin bound to a picked internal bore wall on a modeled
  // body - X0/Y0 at the bore's axis centre, Z0 at its top rim. Durable
  // identity only; the derived world origin lives in `origin`/snapGeoId/
  // snapLocalPt exactly like the vertex-snap mode, so re-derivation rides
  // the same store mechanism (see store/index.ts applyGeoSnapToSetups).
  const [isPickingBoreFace, setIsPickingBoreFace] = useState(false)
  // True only while a picked face's kernel-mount/face-facts round trip is in
  // flight, so the banner can tell the operator the click registered instead
  // of appearing to do nothing (WO-335 audit).
  const [isBorePickResolving, setIsBorePickResolving] = useState(false)
  const [isChoosingBoreEnd, setIsChoosingBoreEnd] = useState(false)
  const [borePickError,   setBorePickError]   = useState<string | null>(null)
  const [boreBinding,     setBoreBinding]     = useState<BoreBinding | undefined>(undefined)
  // WO-337: which end of the picked bore/boss the origin sits on. Defaults to
  // today's behaviour (top) on every fresh pick - "Do not change the computed
  // origin for the default case" (WO-337).
  const [boreEnd,         setBoreEnd]         = useState<'top' | 'bottom'>('top')
  // WO-1427: the stored binding's "source could not be confirmed" reason,
  // restored on edit and carried through Save until a fresh pick replaces it.
  const [originSourceUnresolved, setOriginSourceUnresolved] = useState<string | undefined>(undefined)
  // True when a NEW setup has >1 geometry-bearing stock and the user has not yet
  // picked one: the picker comes up unselected and Create is blocked until a
  // choice is made (no silent default to the wrong cut stock). Cleared on any
  // stock pick and when editing an existing setup.
  const [mustPickStock,   setMustPickStock]   = useState(false)
  // WO-288: this NEW setup is the second side of an existing one - the same
  // block of material, turned over. Creation only; an existing setup is never
  // edited into a flip, so both live outside the edit-mode restore below.
  const [flipOfSetupId,   setFlipOfSetupId]   = useState<string | null>(null)
  const [flipAxis,        setFlipAxis]        = useState<FlipAxis>('x')
  const [setupHeightIntent, setSetupHeightIntent] = useState<HeightIntentV1>(defaultHeightIntent())
  const [fixtureStack, setFixtureStack] = useState<FixtureStackItem[]>([])
  const [supportPlaneMode, setSupportPlaneMode] = useState<SetupSupportPlaneMode>('machine_table')
  const [supportPlaneOffset, setSupportPlaneOffset] = useState(0)
  const [customPlaneZ, setCustomPlaneZ] = useState(0)


  const boundStockBottomZ = useMemo(() => {
    if (!selectedStockId) return undefined
    const stock = (project.stocks ?? []).find((candidate) => candidate.id === selectedStockId)
    return stock ? stockWorldBounds(stock).min.z : undefined
  }, [project.stocks, selectedStockId])

  const resolvedSupportPlane = useMemo(() => resolveSetupSupportPlane({
    wcs: { label: `G${fixture}`, origin },
    fixtureStack,
    supportPlane: {
      mode: supportPlaneMode,
      offset: supportPlaneOffset,
      ...(supportPlaneMode === 'custom' ? { customZ: customPlaneZ } : {}),
    },
  }, boundStockBottomZ), [
    boundStockBottomZ,
    customPlaneZ,
    fixture,
    fixtureStack,
    origin,
    supportPlaneMode,
    supportPlaneOffset,
  ])

  const fixtureStackError = useMemo(() => {
    if (fixtureStack.some((item) => item.name.trim() === '')) return words("SetupModal.every_fixture_layer_needs_a_name")
    if (fixtureStack.some((item) => !Number.isFinite(item.height) || item.height < 0)) {
      return words("SetupModal.fixture_heights_must_be_finite_and_at")
    }
    // WO-2635: an unresolved planning grid cannot invalidate a setup. The
    // viewport keeps its machine-table grid; origin and cutting heights have
    // their own save gates and do not depend on this display-only reference.
    return null
  }, [fixtureStack])

  const projectedSetupHeights = useMemo(() => {
    try {
      return { heights: heightParamsFromSetupIntent(setupHeightIntent), error: null as string | null }
    } catch (error) {
      return {
        heights: null,
        error: error instanceof Error ? error.message : words("SetupModal.setup_height_defaults_are_invalid"),
      }
    }
  }, [setupHeightIntent])

  const setSetupHeightOffset = (plane: HeightPlaneName, offset: number) => {
    setSetupHeightIntent((current) => ({
      ...current,
      [plane]: { ...current[plane], offset, provenance: 'user' as const },
    }))
  }

  // Unified, MODE-AGNOSTIC stock list: every named stock the project carries,
  // auto twins (mode:'derived') and fixed twins (mode:'explicit') alike — each
  // has id + name. The picker is sourced from this (not the fixed-only list), so
  // a setup can bind to ANY named stock regardless of sceneStock.mode (which is
  // stuck 'auto' after the stock-model refactor). Show the picker whenever there
  // is >=1 selectable stock.
  const selectableStocks = project.stocks ?? []
  const hasStockPicker = selectableStocks.length >= 1

  // WO-288: the live second-side plan (or the refusal explaining why these two
  // setups cannot be two sides of one part). Recomputed against the CURRENT
  // stock selection, so re-pointing the stock picker away from the first side's
  // stock refuses instead of silently creating a flip across two blocks.
  const secondSide: SecondSidePlan | SecondSideRefusal | null = useMemo(() => {
    if (isEditMode || !flipOfSetupId) return null
    return planSecondSideSetup(project, {
      parentSetupId: flipOfSetupId,
      axis: flipAxis,
      ...(selectedStockId ? { stockId: selectedStockId } : {}),
    })
  }, [isEditMode, flipOfSetupId, flipAxis, project, selectedStockId])
  // A committed second side owns the stock, corner, offset and origin mode:
  // they follow from the first side rather than being typed in again.
  const secondSideLocked = secondSide?.ok === true
  useEffect(() => {
    if (secondSide?.ok) setFixture(secondSide.fixtureOffset)
  }, [secondSide])

  // Same-stock setups may intentionally share an offset. A slot held by a
  // different physical owner or a legacy unbound setup stays selectable
  // (WO-2983, operator ruling 10-20: "share G54, separate files only"): successive loads
  // on one machine each post their own file, and only a combined program
  // refuses the shared slot. A circular feature origin is model-driven but
  // still belongs to a physical stock, so it participates in the same rule.
  const editingSetupId_ = isEditMode ? editingSetupId : undefined
  const offsetStockId = originMode === 'corner' || originMode === 'bore'
    ? selectedStockId ?? undefined
    : undefined
  const usedOffsets = usedFixtureOffsetsForStock(project, offsetStockId, editingSetupId_ ?? undefined)
  const sharedOffsetOwner = usedOffsets.has(fixture)
    ? conflictingWorkOffsetClaim(project, fixture, offsetStockId, editingSetupId_ ?? undefined)
    : undefined

  // Stock bounds for the corner pick = the RENDERED stock box, always (both auto
  // and fixed). The rendered stock is the source of truth the user sees: for auto
  // it already encompasses every part (incl. STL thickness) plus the XY/Z offsets,
  // so a Top pick lands on the visible top corner. The store-side re-derivation
  // (deriveAutoStockBounds) is a viewport-independent reconstruction that silently
  // DROPS any mesh whose stored boundingBox is still degenerate (un-healed legacy
  // STL / cache-miss), collapsing the box to just the 2D footprint + default Z
  // offset - that drift (Operator ruling 2026-06-13: corner floats off, Z 5.3 not 6.35) is
  // why the corner stopped snapping. Read what is drawn.
  const getBounds = useCallback((stockId?: string): { min: Vec3; max: Vec3 } | null => {
    return getVp()?.getStockBounds?.(stockId) ?? null
  }, [])

  // ── Reset & init when modal opens ─────────────────────────────────────────
  useEffect(() => {
    if (!isOpen) return

    setIsPickingVertex(false)
    setIsPickingStockCorner(false)
    setStockPickError(null)
    setSnapVertexPicked(false)
    setIsPickingBoreFace(false)
    setIsChoosingBoreEnd(false)
    setBorePickError(null)
    setBoreEnd('top')
    setOriginSourceUnresolved(undefined)
    // Never carry a second-side choice across an open (edit mode has none).
    setFlipOfSetupId(null)
    setFlipAxis('x')
    getVp()?.exitStockCornerPickMode?.()
    getVp()?.exitVertexPickMode?.()
    getVp()?.setBrepPickMode?.(null)
    getVp()?.setZeroPointChoices?.(null)

    if (isEditMode && editingSetupId) {
      // Editing restores the setup's stored stock. The corner-mode branch below
      // sets the force-choice gate when the restored stock is empty/unbound or
      // dangling (a legacy "All stocks" setup) so saving must bind a specific
      // stock under the new always-bind-a-stock rule. Non-corner modes never
      // gate, so clear it here as the default.
      setMustPickStock(false)
      const existing = project.setups.find(s => s.id === editingSetupId)
      if (existing) {
        setName(existing.name)
        setSetupHeightIntent(setupDefaultHeightIntent(existing))
        setFixtureStack(setupFixtureStack(existing))
        const storedSupportPlane = setupSupportPlane(existing)
        setSupportPlaneMode(storedSupportPlane.mode)
        setSupportPlaneOffset(storedSupportPlane.offset)
        setCustomPlaneZ(storedSupportPlane.customZ ?? 0)
        setFixture(fixtureForSetup(project, existing))
        setOrigin(existing.wcs.origin)
        setMachiningRotation(machiningRotationOf(existing.wcs))
        getVp()?.setWCSOrigin?.(existing.wcs.origin, existing.wcs.label)

        const { wcs } = existing
        const stockBinding = wcsStockCornerBinding(wcs)
        if (stockBinding != null) {
          // Restore stock-corner binding. A corner origin must bind a SPECIFIC
          // stock; only restore wcs.stockId when it still resolves to an
          // existing stock. A legacy "All stocks" / unbound setup (no stockId)
          // or a dangling id (stock deleted) restores as UNSELECTED: the
          // "-- Select a stock --" placeholder shows and mustPickStock blocks
          // Save until a real stock is chosen (no crash on the missing id).
          setOriginMode('corner')
          setCornerFace(stockBinding.cornerFace)
          setSelCorner({ row: stockBinding.cornerRow, col: stockBinding.cornerCol })
          const stockId =
            stockBinding.stockId != null && (project.stocks ?? []).some(s => s.id === stockBinding.stockId)
              ? stockBinding.stockId
              : null
          setSelectedStockId(stockId)
          setMustPickStock(stockId == null)
          setSnapGeoId(undefined); setSnapLocalPt(undefined)
          setBoreBinding(undefined)
          setStockBounds(getBounds(stockId ?? undefined))
        } else if (wcs.originBinding?.kind === 'part_feature' &&
          (wcs.originBinding.featureRef.kind === 'bore_center' ||
            wcs.originBinding.featureRef.kind === 'circle_center')) {
          // Restore circular-feature binding - checked ahead of the plain
          // snapGeoId branch below since a bore-bound WCS also mirrors those
          // legacy fields (so the vertex-snap re-derivation rides unchanged).
          const featureBinding = wcs.originBinding as Extract<OriginBinding, { kind: 'part_feature' }>
          const fr = featureBinding.featureRef as Extract<FeatureRef, { kind: 'bore_center' | 'circle_center' }>
          if (fr.kind === 'bore_center') setBoreEnd(fr.end ?? 'top')
          const featureStockId = (
            featureBinding.stockId != null &&
            (project.stocks ?? []).some((stock) => stock.id === featureBinding.stockId)
          )
            ? featureBinding.stockId
            : resolveSetupFeatureStockId(project, fr.geoId)
          setOriginMode('bore'); setSelectedStockId(featureStockId)
          setMustPickStock(featureStockId == null)
          setSnapGeoId(fr.geoId)
          setSnapLocalPt(fr.localCenter)
          setOriginSourceUnresolved(featureBinding.sourceUnresolved)
          setBoreBinding(fr.kind === 'bore_center'
            ? {
                targetKind: 'cylinder',
                geoId: fr.geoId, bodyId: fr.bodyId, modelItemId: fr.modelItemId,
                faceStableId: fr.faceStableId, localCenter: fr.localCenter, diameter: fr.diameter,
                topOrigin: existing.wcs.origin,
              }
            : {
                targetKind: 'circle',
                geoId: fr.geoId, bodyId: fr.bodyId, modelItemId: fr.modelItemId,
                edgeStableId: fr.edgeStableId, localCenter: fr.localCenter, diameter: fr.diameter,
                topOrigin: existing.wcs.origin,
              })
          setStockBounds(getBounds(featureStockId ?? undefined))
        } else if (wcs.snapGeoId) {
          // Restore vertex-snap binding
          setOriginMode('snap'); setSelectedStockId(wcsBoundStockId(wcs) ?? null)
          setSnapGeoId(wcs.snapGeoId)
          setSnapLocalPt(wcs.snapLocalPt)
          setSnapVertexPicked(true)
          setOriginSourceUnresolved(
            wcs.originBinding?.kind === 'part_feature' ? wcs.originBinding.sourceUnresolved : undefined,
          )
          setBoreBinding(undefined)
          setStockBounds(getBounds(wcsBoundStockId(wcs)))
        } else {
          setOriginMode('manual'); setSelectedStockId(wcsBoundStockId(wcs) ?? null)
          setSnapGeoId(undefined); setSnapLocalPt(undefined)
          setBoreBinding(undefined)
          setStockBounds(getBounds(wcsBoundStockId(wcs)))
        }
      }
    } else {
      const n = project.setups.length + 1
      setName(words("SetupModal.setup", { value1: n }))
      setMachiningRotation({ x: 0, y: 0, z: 0 })
      setSetupHeightIntent(defaultHeightIntent())
      setFixtureStack([])
      setSupportPlaneMode('machine_table')
      setSupportPlaneOffset(0)
      setCustomPlaneZ(0)
      setOriginMode('corner')
      setCornerFace('top')
      setSelCorner({ row: 2, col: 0 })
      // SMART-PICK a NEW setup's stock (replaces the old hard DERIVED_STOCK_ID
      // default). pickDefaultSetupStock binds to the lone geometry-bearing stock
      // when there is exactly one (a nest's bound sheet counts — see
      // geometryBearingStockIds), forces an explicit choice when several exist
      // (mustPickStock -> picker unselected + Create blocked), and falls back to
      // DERIVED_STOCK_ID when none. This stops a nest setup from silently landing
      // on the thin auto stock while the seed ops resolve Z0 from the thick bound
      // sheet (the "Feed height below top height" fail-loud). The lone-stock and
      // no-nest flows are unchanged: when the single candidate IS the derived
      // stock, this picks DERIVED_STOCK_ID exactly as before.
      const pick = pickDefaultSetupStock(project)
      const forceChoice = 'forceChoice' in pick
      const defaultStockId: string | null = forceChoice ? null : pick.stockId
      setFixture(defaultFixtureForStock(project, defaultStockId))
      setMustPickStock(forceChoice)
      setSelectedStockId(defaultStockId)
      setSnapGeoId(undefined); setSnapLocalPt(undefined)
      setBoreBinding(undefined)

      const bounds = getBounds(defaultStockId ?? undefined)
      setStockBounds(bounds)

      if (bounds) {
        const def = CORNER_DEFS.find(c => c.row === 2 && c.col === 0)!
        const pos = cornerToWorld(def, bounds, 'top')
        setOrigin(pos)
        getVp()?.setWCSOrigin?.(pos, 'G54')
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, isEditMode, editingSetupId])

  // ── WCS gizmo lifecycle ────────────────────────────────────────────────────
  useEffect(() => {
    if (!isOpen) return
    if (originMode === 'gizmo') {
      getVp()?.enterWCSGizmoMode?.(origin, (p) => {
        setOrigin(p)
        getVp()?.setWCSOrigin?.(p, `G${fixture}`)
      })
    } else {
      getVp()?.exitWCSGizmoMode?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [originMode, isOpen])

  // The black-ring preview is temporary pick guidance only. Once an origin is
  // confirmed, applyOrigin moves the standard WCS indicator to that point; a
  // second preview sphere there would make bore/boss origins look different
  // from stock-corner origins. State changes therefore clear the preview while
  // in-flight circular-edge hover may still show it imperatively below.
  useEffect(() => {
    if (!isOpen) return
    getVp()?.setZeroPointPreview?.(null)
  }, [originMode, isOpen, boreBinding, boreEnd])

  // Cleanup gizmo / pick mode on unmount / close
  useEffect(() => () => {
    getVp()?.exitWCSGizmoMode?.()
    getVp()?.exitStockCornerPickMode?.()
    getVp()?.exitVertexPickMode?.()
    getVp()?.setBrepPickMode?.(null)
    getVp()?.setZeroPointChoices?.(null)
    getVp()?.setZeroPointPreview?.(null)
  }, [])

  // ── Handlers ──────────────────────────────────────────────────────────────
  const applyOrigin = useCallback((pos: Vec3) => {
    setOrigin(pos)
    getVp()?.setWCSOrigin?.(pos, `G${fixture}`)
  }, [fixture])

  // Get bounds for the currently selected stock (respects multi-stock selector)
  const getActiveBounds = useCallback((): { min: Vec3; max: Vec3 } | null => {
    return getBounds(selectedStockId ?? undefined)
  }, [selectedStockId, getBounds])

  const handleStockSelect = (id: string | null) => {
    setSelectedStockId(id)
    setFixture(defaultFixtureForStock(project, id, editingSetupId_ ?? undefined))
    // Only a REAL stock id satisfies the force-choice gate. The empty value is
    // the "-- Select a stock --" placeholder (nothing picked), which must keep
    // Create blocked — a corner origin has to bind a specific stock. (Reached
    // only via programmatic clears; the placeholder option is disabled+hidden.)
    setMustPickStock(id == null)
    const bounds = getBounds(id ?? undefined)
    setStockBounds(bounds)
    setStockPickError(bounds || id == null
      ? null
      : words("SetupModal.that_stock_is_not_rendered_right_now"))
    if (bounds) {
      const def = CORNER_DEFS.find(c => c.row === selCorner.row && c.col === selCorner.col) ?? CORNER_DEFS[6]
      applyOrigin(cornerToWorld(def, bounds, cornerFace))
    }
  }

  // Circular feature origins follow model geometry, but the setup still needs
  // an explicit physical-stock association for height and crash-clearance
  // proof. Changing this confirmation must not move the already-picked origin.
  const handleCircularStockSelect = (id: string | null) => {
    setSelectedStockId(id)
    setFixture(defaultFixtureForStock(project, id, editingSetupId_ ?? undefined))
    setMustPickStock(id == null)
    setStockBounds(getBounds(id ?? undefined))
  }

  const bindCircularFeatureStock = (geoId: string) => {
    const stockId = resolveSetupFeatureStockId(project, geoId)
    handleCircularStockSelect(stockId)
  }

  // WO-3108: adopt the same stock, reflected corner/origin and next offset.
  // Existing setups remain editable with their saved explicit choices.
  const applySecondSide = (parentSetupId: string | null, axis: FlipAxis) => {
    setFlipOfSetupId(parentSetupId)
    setFlipAxis(axis)
    if (!parentSetupId) return
    const plan = planSecondSideSetup(project, { parentSetupId, axis })
    if (!plan.ok) return
    setOriginMode('corner')
    setSelectedStockId(plan.stockId)
    setMustPickStock(false)
    setCornerFace(plan.cornerFace)
    setSelCorner({ row: plan.cornerRow, col: plan.cornerCol })
    setFixture(plan.fixtureOffset)
    setStockPickError(null)
    setStockBounds(getBounds(plan.stockId))
    applyOrigin(plan.origin)
  }

  const handleCornerClick = (def: typeof CORNER_DEFS[0]) => {
    setSelCorner({ row: def.row, col: def.col })
    const bounds = getActiveBounds()
    if (!bounds) return
    applyOrigin(cornerToWorld(def, bounds, cornerFace))
  }

  const handleFaceToggle = (face: 'top' | 'bottom') => {
    setCornerFace(face)
    const bounds = getActiveBounds()
    if (!bounds) return
    const def = CORNER_DEFS.find(c => c.row === selCorner.row && c.col === selCorner.col)
    if (def) applyOrigin(cornerToWorld(def, bounds, face))
  }

  const handleStartStockCornerPick = () => {
    const vp = getVp()
    if (selectableStocks.length === 0) {
      setStockPickError(words("SetupModal.no_stock_is_available_to_pick_add"))
      return
    }
    if (!vp?.enterStockCornerPickMode) {
      setStockPickError(words("SetupModal.the_viewport_is_not_ready_for_stock"))
      return
    }
    const renderedStockIds = selectableStocks
      .filter((stock) => getBounds(stock.id) != null)
      .map((stock) => stock.id)
    if (renderedStockIds.length === 0) {
      setStockPickError(words("SetupModal.no_selected_stock_is_rendered_make_stock"))
      return
    }
    setStockPickError(null)
    setIsPickingStockCorner(true)
    vp.enterStockCornerPickMode((pick) => {
      vp.exitStockCornerPickMode?.()
      setIsPickingStockCorner(false)
      const bounds = getBounds(pick.stockId)
      if (!bounds) {
        setStockPickError(words("SetupModal.the_selected_stock_is_no_longer_rendered"))
        return
      }
      setSelectedStockId(pick.stockId)
      setMustPickStock(false)
      setStockBounds(bounds)
      setCornerFace(pick.face)
      setSelCorner({ row: pick.row, col: pick.col })
      applyOrigin(pick.pos)
    }, renderedStockIds)
  }

  const handleCancelStockCornerPick = () => {
    getVp()?.exitStockCornerPickMode?.()
    setIsPickingStockCorner(false)
  }

  const handleStartVertexPick = () => {
    setIsPickingVertex(true)
    getVp()?.enterVertexPickMode?.((result) => {
      setIsPickingVertex(false)
      getVp()?.exitVertexPickMode?.()
      applyOrigin(result.pos)
      setOriginMode('snap')
      setSnapGeoId(result.geoId)
      setSnapLocalPt(result.localPt)
      setSnapVertexPicked(true)
      setOriginSourceUnresolved(undefined)
    })
  }

  const handleCancelVertexPick = () => {
    setIsPickingVertex(false)
    getVp()?.exitVertexPickMode?.()
  }

  // WO-294: the bore pick is the SAME interaction the vertex pick is (armed by
  // the origin-mode tabs, cancelled by the same Escape/Cancel path, replaces
  // the modal with the same floating banner) - only the viewport picking API
  // and what a resolved hit means differ. Mirrors NewOperationModalBody's own
  // bore-wall pick (resolveModelFaceOwner -> readModelBodyFaceFacts ->
  // deriveModelBodyBoreTarget), simplified: a setup origin has no operation
  // type to gate a binding "mode" against, just "is this a modeled-body face".
  // WO-336: unlike NewOperationModalBody's Bore-cutting pick, a SETUP zero
  // point also accepts an external boss (resolveSetupBoreOriginPick ->
  // deriveModelBodyCircularOrigin) - this owner check stays face-kind-
  // agnostic; the actual bore-vs-boss-vs-refuse decision happens once the
  // face facts resolve, below.
  function resolveBoreFaceOwner(
    sel: { geoId: string; index: number; isModelFace?: boolean },
  ): { geo: ImportedGeometry; bodyId: string; faceStableId: string; modelItemId: string } | { error: string } {
    if (!sel.isModelFace) return { error: words("SetupModal.that_was_not_a_modeled_body_face") }
    if (!sel.geoId) return { error: words("SetupModal.the_picked_face_reported_no_owning_body") }
    const owner = project.geometry.find(g => g.id === sel.geoId)
    if (!owner) return { error: words("SetupModal.the_picked_face_belongs_to_a_body") }
    // WO-355: resolve the OWNING Model Item HERE, at the one boundary that can
    // fail, instead of letting an unresolved id ride into the headless-replay
    // layer where a silent LEGACY_MODEL_ITEM_ID default would read the wrong
    // (or no) document and misreport it as "this project has no 3D model to
    // read" - false and unactionable on a project whose model is plainly on
    // screen. resolveOwningModelItemId returns undefined for exactly the same
    // condition isModelOriginGeometry used to gate on, so this replaces that
    // check rather than adding a second one - one predicate, one accurate
    // refusal, the modelItemId threaded onward instead of re-derived.
    const modelItemId = resolveOwningModelItemId(owner)
    if (modelItemId === undefined) {
      return { error: words("SetupModal.is_not_a_modeled_body_pick_a", { value1: owner.name }) }
    }
    const faceStableId = owner.modelBody?.display?.faceIds?.[sel.index]
    const bodyId = owner.modelBody?.ref.bodyId
    if (!faceStableId || !bodyId) {
      return { error: words("SetupModal.could_not_resolve_the_picked_face_identity") }
    }
    return { geo: owner, bodyId, faceStableId, modelItemId }
  }

  function resolveCircularEdgeOwner(
    sel: { geoId: string; index: number; isModelEdge?: boolean },
  ): {
    geo: ImportedGeometry
    bodyId: string
    edgeStableId: string
    localPoints: Array<[number, number, number]>
  } | { error: string } {
    const owner = project.geometry.find((geometry) => geometry.id === sel.geoId)
    if (!owner) return { error: words("SetupModal.the_picked_edge_belongs_to_a_body") }
    if (resolveOwningModelItemId(owner) === undefined) {
      return { error: words("SetupModal.is_not_a_modeled_body_pick_a_2", { value1: owner.name }) }
    }
    const display = owner.modelBody?.display
    const bodyId = owner.modelBody?.ref.bodyId
    const edgeStableId = display?.edgeIds?.[sel.index]
    const start = display?.edgeOffsets?.[sel.index]
    const end = display?.edgeOffsets?.[sel.index + 1]
    if (!display || !bodyId || !edgeStableId || start === undefined || end === undefined || end <= start) {
      return { error: words("SetupModal.could_not_resolve_the_picked_edge_identity") }
    }
    const localPoints: Array<[number, number, number]> = []
    for (let index = start; index < end; index++) {
      localPoints.push([
        display.edgePositions[index * 3],
        display.edgePositions[index * 3 + 1],
        display.edgePositions[index * 3 + 2],
      ])
    }
    return { geo: owner, bodyId, edgeStableId, localPoints }
  }

  // Bumped on every start/cancel so a pick's async continuation (the
  // readModelBodyFaceFacts round trip) can tell it is stale and skip applying
  // a result after the user cancelled or re-armed the pick.
  const borePickTokenRef = useRef(0)

  const handleStartBorePick = () => {
    const vp = getVp()
    if (!vp?.setBrepPickMode || !vp.setZeroPointChoices) {
      setBorePickError(words("SetupModal.the_viewport_circular_feature_picker_is_unavailable"))
      return
    }
    setBorePickError(null)
    setIsPickingBoreFace(true)
    setIsBorePickResolving(false)
    setIsChoosingBoreEnd(false)
    vp.setZeroPointChoices(null)
    const token = ++borePickTokenRef.current
    const finish = (error: string | null) => {
      if (borePickTokenRef.current !== token) return
      vp.setBrepPickMode?.(null)
      vp.setZeroPointChoices?.(null)
      setIsPickingBoreFace(false)
      setIsBorePickResolving(false)
      setIsChoosingBoreEnd(false)
      setBorePickError(error)
    }
    // Scoped to this one arm session (a fresh binding every call, captured by
    // the picker callback below) rather than a ref, so it never needs
    // resetting across sessions: once this session ends, `finish` disarms
    // vp.setBrepPickMode entirely and no further clicks can reach the
    // callback that reads it.
    let resolving = false
    const hoverFallback = () => { getVp()?.setZeroPointPreview?.(null) }
    const handleHover = (
      sel: { geoId: string; kind: 'face' | 'edge'; index: number; isModelFace?: boolean; isModelEdge?: boolean } | null,
    ) => {
      if (borePickTokenRef.current !== token || resolving) return
      if (!sel) { hoverFallback(); return }
      // A circular edge is already unambiguous, so hover can preview its one
      // center point. A cylindrical face deliberately previews no end: Top and
      // Bottom are presented only after the face click, and the operator then
      // chooses one explicitly in the workspace.
      if (sel.kind !== 'edge') { hoverFallback(); return }
      const owner = resolveCircularEdgeOwner(sel)
      if ('error' in owner) { hoverFallback(); return }
      try {
        const picked = resolveSetupCircleOriginPick(
          owner.geo, owner.bodyId, owner.edgeStableId, owner.localPoints,
          project.modelItemPlacements ?? [],
        )
        getVp()?.setZeroPointPreview?.(picked.origin)
      } catch {
        hoverFallback()
      }
    }
    try {
      vp.setBrepPickMode('face-or-edge', (sel) => {
        if (borePickTokenRef.current !== token) return
        if (resolving) return

        if (sel.kind === 'edge') {
          const owner = resolveCircularEdgeOwner(sel)
          if ('error' in owner) { finish(owner.error); return }
          try {
            const picked = resolveSetupCircleOriginPick(
              owner.geo, owner.bodyId, owner.edgeStableId, owner.localPoints,
              project.modelItemPlacements ?? [],
            )
            const featureRef = picked.originBinding.kind === 'part_feature' &&
              picked.originBinding.featureRef.kind === 'circle_center'
              ? picked.originBinding.featureRef
              : null
            if (!featureRef) { finish(words("SetupModal.circular_edge_did_not_resolve_to_a")); return }
            setBoreBinding({
              targetKind: 'circle',
              geoId: featureRef.geoId,
              bodyId: featureRef.bodyId,
              modelItemId: featureRef.modelItemId,
              edgeStableId: featureRef.edgeStableId,
              localCenter: featureRef.localCenter,
              diameter: featureRef.diameter,
              topOrigin: picked.origin,
              topLocalCenter: featureRef.localCenter,
            })
            setBoreEnd('top')
            setOriginSourceUnresolved(undefined)
            setOriginMode('bore')
            setSnapGeoId(picked.snapGeoId)
            setSnapLocalPt(picked.snapLocalPt)
            bindCircularFeatureStock(owner.geo.id)
            applyOrigin(picked.origin)
            getVp()?.setZeroPointPreview?.(null)
            finish(null)
          } catch (err) {
            finish(err instanceof Error ? err.message : String(err))
          }
          return
        }

        const owner = resolveBoreFaceOwner(sel)
        if ('error' in owner) {
          finish(owner.error)
          return
        }
        const { geo, bodyId, faceStableId, modelItemId } = owner
        resolving = true
        setIsBorePickResolving(true)
        // WO-362: an ordinary browser refresh (or a session that never
        // visited the Model tab this load) leaves this item's document
        // un-hydrated in memory even though a durable checkpoint for it is
        // sitting right there - self-heal it here, the same recovery
        // `openModelItem` already does on Model-tab navigation, before
        // asking the headless replay for a document it would otherwise
        // wrongly report as never having existed.
        void ensureDocumentArchiveHydrated(
          project.id, modelItemId, project.modelItems?.find((m) => m.id === modelItemId),
        ).then(() => readModelBodyFaceFacts(bodyId, faceStableId, modelItemId)).then(({ snapshot, verdicts }) => {
          if (borePickTokenRef.current !== token) return
          const picked = resolveSetupBoreOriginPick(
            geo, bodyId, faceStableId, snapshot, verdicts, project.modelItemPlacements ?? [],
          )
          const featureRef = picked.originBinding.kind === 'part_feature' && picked.originBinding.featureRef.kind === 'bore_center'
            ? picked.originBinding.featureRef
            : null
          if (!featureRef) { finish(words("SetupModal.bore_pick_did_not_resolve_to_a")); return }
          // WO-337: the SAME picked.origin/featureRef.localCenter as before
          // (top rim, unchanged) plus the feature's bottom, from a second pure
          // read of the SAME already-fetched snapshot/verdicts - no extra
          // kernel round trip. Only the Z axis differs between a bore/boss's
          // two ends: deriveModelBodyBoreTarget/deriveModelBodyCircularOrigin
          // already refuse a non-Z-parallel axis, so X/Y is identical at both.
          const ends = deriveModelBodyCircularOrigin(
            geo, project.modelItemPlacements ?? [], faceStableId, snapshot, verdicts,
          )
          const depth = ends.topZ - ends.bottomZ
          const bottomOrigin: Vec3 = { ...picked.origin, z: picked.origin.z - depth }
          const bottomLocalCenter: Vec3 = { ...featureRef.localCenter, z: featureRef.localCenter.z - depth }
          const candidate: BoreBinding = {
            targetKind: 'cylinder',
            geoId: featureRef.geoId, bodyId: featureRef.bodyId, modelItemId: featureRef.modelItemId,
            faceStableId: featureRef.faceStableId, localCenter: featureRef.localCenter, diameter: featureRef.diameter,
            topOrigin: picked.origin, bottomOrigin,
            topLocalCenter: featureRef.localCenter, bottomLocalCenter,
          }

          // Stage two: the face click has resolved both honest centers. Remove
          // the face picker and let these two labeled points own the next click.
          vp.setBrepPickMode?.(null)
          setIsBorePickResolving(false)
          setIsChoosingBoreEnd(true)
          vp.setZeroPointChoices?.([
            { id: 'top', label: words("SetupModal.top"), position: picked.origin },
            { id: 'bottom', label: words("SetupModal.bottom"), position: bottomOrigin },
          ], (choiceId) => {
            if (borePickTokenRef.current !== token) return
            const end = choiceId === 'bottom' ? 'bottom' : choiceId === 'top' ? 'top' : null
            if (!end) return
            const nextOrigin = end === 'bottom' ? bottomOrigin : picked.origin
            const nextLocalCenter = end === 'bottom' ? bottomLocalCenter : featureRef.localCenter
            setBoreBinding({ ...candidate, localCenter: nextLocalCenter })
            setBoreEnd(end)
            setOriginSourceUnresolved(undefined)
            setOriginMode('bore')
            setSnapGeoId(picked.snapGeoId)
            setSnapLocalPt(nextLocalCenter)
            bindCircularFeatureStock(geo.id)
            applyOrigin(nextOrigin)
            getVp()?.setZeroPointPreview?.(null)
            finish(null)
          })
        }).catch((err: unknown) => {
          // Refuse rather than guess: leave the previous origin/binding
          // untouched - nothing above this line mutated any state.
          // WO-362 audit fix: a hydration failure is the "genuinely cannot
          // recover" case the dead-end rule covers - name a stated, actionable
          // way forward instead of this module's internal vocabulary.
          finish(
            err instanceof DocumentHydrationFailedError
              ? words(DOCUMENT_HYDRATION_FAILED_MESSAGE)
              : err instanceof Error ? err.message : String(err),
          )
        })
      }, null)
      vp.setBrepPickHoverCallback?.(handleHover)
    } catch (err) {
      finish(err instanceof Error ? err.message : String(err))
    }
  }

  const handleCancelBorePick = () => {
    borePickTokenRef.current++
    getVp()?.setBrepPickMode?.(null)
    getVp()?.setZeroPointChoices?.(null)
    setIsPickingBoreFace(false)
    setIsBorePickResolving(false)
    setIsChoosingBoreEnd(false)
    // A hover preview from the cancelled attempt may still be showing. The
    // standard WCS indicator already remains at the last confirmed origin.
    getVp()?.setZeroPointPreview?.(null)
  }

  // WO-337: toggling moves the marker AND the value Save will persist -
  // instant, no re-pick, since both ends were already computed at pick time.
  const handleBoreEndChange = (end: 'top' | 'bottom') => {
    if (!boreBinding?.topOrigin || !boreBinding.bottomOrigin || !boreBinding.topLocalCenter || !boreBinding.bottomLocalCenter) return
    const nextOrigin = end === 'bottom' ? boreBinding.bottomOrigin : boreBinding.topOrigin
    const nextLocalCenter = end === 'bottom' ? boreBinding.bottomLocalCenter : boreBinding.topLocalCenter
    setBoreEnd(end)
    setBoreBinding({ ...boreBinding, localCenter: nextLocalCenter })
    setSnapLocalPt(nextLocalCenter)
    applyOrigin(nextOrigin)
  }

  const updateFixtureStackItem = (id: string, updates: Partial<FixtureStackItem>) => {
    setFixtureStack((current) => current.map((item) => item.id === id ? { ...item, ...updates } : item))
  }

  const moveFixtureStackItem = (index: number, direction: -1 | 1) => {
    setFixtureStack((current) => {
      const target = index + direction
      if (target < 0 || target >= current.length) return current
      const next = [...current]
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }

  const setupAuthoringFacts: SetupAuthoringFacts = {
    heightsResolved: projectedSetupHeights.heights != null,
    fixtureStackError,
    mustPickStock,
    originMode,
    boreBound: !!boreBinding,
    secondSide: secondSide?.ok === false ? 'refused' : secondSide?.ok === true ? 'resolved' : 'none',
  }
  const canSave = setupAuthoringDecision(setupAuthoringFacts)

  const confirmingOffsetReuse = useRef(false)
  const handleSave = async () => {
    if (!projectedSetupHeights.heights || confirmingOffsetReuse.current) return
    // Re-plan at the write boundary: other setups may have claimed a slot
    // since the operator selected the first side. Edit keeps its saved choice.
    const currentProject = useCamStore.getState().project
    const creationPlan = !isEditMode && flipOfSetupId
      ? planSecondSideSetup(currentProject, { parentSetupId: flipOfSetupId, axis: flipAxis,
          ...(selectedStockId ? { stockId: selectedStockId } : {}) })
      : null
    if (creationPlan?.ok === false) return
    if (creationPlan?.requiresOffsetReuseConfirmation) {
      confirmingOffsetReuse.current = true
      let accepted: boolean
      try {
        accepted = await useCamStore.getState().requestConfirm({
          title: setupText('reuseTitle', { fixtureOffset: creationPlan.fixtureOffset }),
          body: setupText('reuseBody', { fixtureOffset: creationPlan.fixtureOffset, parentSetupName: creationPlan.parentSetupName }),
          confirmLabel: setupText('reuseConfirm', { fixtureOffset: creationPlan.fixtureOffset }),
          cancelLabel: setupText('cancel'),
        })
      } finally {
        confirmingOffsetReuse.current = false
      }
      if (!accepted || !isOpenRef.current) return
      // A changed project needs a fresh plan and, if still full, fresh consent.
      if (useCamStore.getState().project !== currentProject) {
        void saveRef.current()
        return
      }
    }
    // Auto-bind to the lone named stock when nothing is explicitly selected
    // (MODE-AGNOSTIC: any single stock, auto or fixed). Without this a setup
    // created against a one-stock project would leave the WCS unbound and the
    // re-derive would fall back to the whole-scene union.
    const autoStockId = (
      originMode === 'corner' &&
      !selectedStockId &&
      selectableStocks.length === 1
    ) ? selectableStocks[0].id : null

    const effectiveStockId = selectedStockId ?? autoStockId

    // Coordinate hierarchy: keep wcs.originBinding FRESH at the write site so it
    // never goes stale relative to the legacy fields it mirrors. originBinding
    // is authoritative when present; the legacy fields remain populated so old
    // load paths stay readable. The mapping mirrors
    // migrateHierarchy.deriveOriginBinding so a migrated load and a fresh pick
    // agree: corner (explicit stock) -> stock_corner(stockId); corner with NO
    // explicit stock (AUTO mode) -> stock_corner(DERIVED_STOCK_ID) because such a
    // WCS IS corner-bound to the derived stock and re-derives when it changes —
    // labeling it 'manual' would be a Phase-5 landmine (B10 drift returns); snap
    // -> part_feature/vertex; bore -> part_feature/bore_center (WO-294); else
    // manual/gizmo (no binding).
    const originBinding: OriginBinding =
      originMode === 'corner'
        ? {
            kind: 'stock_corner',
            stockId: effectiveStockId ?? DERIVED_STOCK_ID,
            cornerRow: selCorner.row,
            cornerCol: selCorner.col,
            cornerFace,
          }
        : originMode === 'bore' && boreBinding
          ? {
              kind: 'part_feature',
              geoId: boreBinding.geoId,
              ...(effectiveStockId ? { stockId: effectiveStockId } : {}),
              ...(originSourceUnresolved !== undefined ? { sourceUnresolved: originSourceUnresolved } : {}),
              featureRef: boreBinding.targetKind === 'circle'
                ? {
                    kind: 'circle_center',
                    geoId: boreBinding.geoId,
                    bodyId: boreBinding.bodyId,
                    modelItemId: boreBinding.modelItemId,
                    edgeStableId: boreBinding.edgeStableId!,
                    localCenter: boreBinding.localCenter,
                    diameter: boreBinding.diameter,
                  }
                : {
                    kind: 'bore_center',
                    geoId: boreBinding.geoId,
                    bodyId: boreBinding.bodyId,
                    modelItemId: boreBinding.modelItemId,
                    faceStableId: boreBinding.faceStableId!,
                    localCenter: boreBinding.localCenter,
                    diameter: boreBinding.diameter,
                    end: boreEnd,
                  },
            }
          : originMode === 'snap' && snapGeoId
            ? {
                kind: 'part_feature',
                geoId: snapGeoId,
                ...(effectiveStockId ? { stockId: effectiveStockId } : {}),
                featureRef: { kind: 'vertex', localPt: snapLocalPt ?? { x: 0, y: 0, z: 0 } },
                ...(originSourceUnresolved !== undefined ? { sourceUnresolved: originSourceUnresolved } : {}),
              }
            : { kind: 'manual' }

    const existing = isEditMode && editingSetupId
      ? project.setups.find((candidate) => candidate.id === editingSetupId)
      : undefined
    const fixtureWasEdited = existing
      ? fixture !== fixtureForSetup(project, existing)
      : true
    // An untouched legacy setup keeps its raw WCS and old stock-first offset
    // resolution byte-for-byte. New setups and explicit offset edits state the
    // new authority in the saved record instead of relying on file-version
    // migration (ADR-0040).
    const savedFixture = existing && !fixtureWasEdited
      ? existing.wcs.fixtureOffset
      : creationPlan?.fixtureOffset ?? fixture
    const savedLabel = existing && !fixtureWasEdited
      ? existing.wcs.label
      : `G${savedFixture}`
    const fixtureOffsetOwner = !existing || fixtureWasEdited || setupOwnsFixtureOffset(existing.wcs)
      ? { fixtureOffsetOwner: 'setup' as const }
      : {}

    const basis = rotationMatrixXYZ(machiningRotation)
    const storedRotation = existing ? machiningRotationOf(existing.wcs) : undefined
    // A name/origin edit keeps the authored axes byte-for-byte. New axes must
    // survive JSON's normalization of negative zero on save/reload.
    const keepAxes = storedRotation && (['x', 'y', 'z'] as const).every(axis => storedRotation[axis] === machiningRotation[axis])
    const axes = keepAxes ? existing!.wcs : {
      xAxis: serializableAxis(basis.col1), yAxis: serializableAxis(basis.col2), zAxis: serializableAxis(basis.col3),
    }
    const wcs: WCS & { fixtureOffsetOwner?: 'setup' } = {
      id: crypto.randomUUID(),
      label: savedLabel,
      fixtureOffset: savedFixture,
      ...fixtureOffsetOwner,
      origin,
      xAxis: axes.xAxis,
      yAxis: axes.yAxis,
      zAxis: axes.zAxis,
      // Stock choice is independent of how the origin is located or tracked.
      stockId:    effectiveStockId ?? undefined,
      // Corner binding — origin auto-tracks stock movement
      cornerRow:  originMode === 'corner' ? selCorner.row : undefined,
      cornerCol:  originMode === 'corner' ? selCorner.col : undefined,
      cornerFace: originMode === 'corner' ? cornerFace    : undefined,
      // Snap / bore-centre binding — origin auto-tracks geometry movement
      // (WO-294: a bore-bound origin rides the SAME legacy mirror fields a
      // vertex-snapped one does, so it re-derives through the one proven path).
      snapGeoId:  (originMode === 'snap' || originMode === 'bore')   ? snapGeoId   : undefined,
      snapLocalPt: (originMode === 'snap' || originMode === 'bore')  ? snapLocalPt : undefined,
      // Unified binding (kept in sync with the legacy fields above).
      originBinding,
      ...(creationPlan ? {
        origin: creationPlan.origin,
        stockId: creationPlan.stockId,
        cornerRow: creationPlan.cornerRow,
        cornerCol: creationPlan.cornerCol,
        cornerFace: creationPlan.cornerFace,
        originBinding: { kind: 'stock_corner' as const, stockId: creationPlan.stockId,
          cornerRow: creationPlan.cornerRow, cornerCol: creationPlan.cornerCol, cornerFace: creationPlan.cornerFace },
      } : {}),
    }

    if (isEditMode && editingSetupId) {
      const setupDefaultsChanged = existing
        ? !sameHeightIntent(setupDefaultHeightIntent(existing), setupHeightIntent)
        : false
      const savedWcs = { ...wcs, id: existing?.wcs.id ?? wcs.id }
      const wcsChanged = existing ? generationWcsChanged(existing.wcs, savedWcs) : false
      const invalidatedOperationCount = existing?.operations.filter((op) =>
        op.status === 'ready' || (op.toolpathMoves?.length ?? 0) > 0,
      ).length ?? 0
      const result = useCamStore.getState().executeCamCommands([{ kind: 'setup.update', setupId: editingSetupId, patch: {
        name: name.trim() || existing?.name || words("SetupModal.setup_2"),
        wcs: savedWcs,
        fixtureStack: fixtureStack.map((item) => ({ ...item })),
        supportPlane: {
          mode: supportPlaneMode,
          offset: supportPlaneOffset,
          ...(supportPlaneMode === 'custom' ? { customZ: customPlaneZ } : {}),
        },
        defaultHeightIntent: cloneHeightIntent(setupHeightIntent),
        operations: existing?.operations.map((op) => {
          if (setupDefaultsChanged) {
            const refreshed = refreshSetupOwnedSmartHeightSafety(
              op,
              editingSetupId,
              setupHeightIntent,
            )
            if (refreshed) return {
                ...op,
                ...refreshed,
                status: 'pending' as const,
                toolpathMoves: undefined,
                computeTimeMs: undefined,
                estimatedCutTimeMs: undefined,
                estimatedCutTimeMsError: undefined,
                resolvedHeightPlan: undefined,
                resolvedHeights: undefined,
                generationFingerprint: undefined,
                errorMessage: undefined,
                diagnostics: undefined,
            }
          }
          return wcsChanged
            ? {
                ...op,
                status: 'outdated' as const,
                toolpathMoves: undefined,
                computeTimeMs: undefined,
                estimatedCutTimeMs: undefined,
                estimatedCutTimeMsError: undefined,
                resolvedHeightPlan: undefined,
                resolvedHeights: undefined,
                generationFingerprint: undefined,
                errorMessage: words("SetupModal.setup_work_coordinate_system_changed_regenerate_this"),
                diagnostics: undefined,
              }
            : op
        }),
      } }], { kind: 'setup', facts: setupAuthoringFacts })
      if (!result.ok) return
      if (existing && (wcsChanged || setupDefaultsChanged) && invalidatedOperationCount > 0) {
        const reason = fixtureWasEdited
          ? words("SetupModal.work_offset_changed_from_g_to_g", { value1: fixtureForSetup(project, existing), value2: fixture })
          : wcsChanged
            ? words("SetupModal.work_coordinate_system_changed")
            : words("SetupModal.default_operation_heights_changed")
        addConsoleEvent({
          severity: 'warning',
          source: 'setup',
          message:
            words("SetupModal.setup_computed", { value1: existing.name, value2: reason, value3: invalidatedOperationCount }) +
            words("SetupModal.operation_must_be_regenerated", { value1: invalidatedOperationCount === 1 ? '' : 's' }),
        })
      }
    } else {
      const setup: Setup = {
        id: crypto.randomUUID(),
        name: name.trim() || words("SetupModal.setup", { value1: project.setups.length + 1 }),
        wcs,
        stock: defaultStock(),
        // WO-288: the relationship itself. Written only when the flip resolved;
        // canSave has already blocked the refusal case.
        ...(secondSide?.ok
          ? { flipOf: { setupId: secondSide.parentSetupId, axis: secondSide.axis } }
          : {}),
        fixtureStack: fixtureStack.map((item) => ({ ...item })),
        supportPlane: {
          mode: supportPlaneMode,
          offset: supportPlaneOffset,
          ...(supportPlaneMode === 'custom' ? { customZ: customPlaneZ } : {}),
        },
        defaultHeightIntent: cloneHeightIntent(setupHeightIntent),
        operations: [],
        notes: '',
      }
      const result = useCamStore.getState().executeCamCommands([{ kind: 'setup.add', setup }], { kind: 'setup', facts: setupAuthoringFacts })
      if (!result.ok) return
    }
    getVp()?.exitWCSGizmoMode?.()
    getVp()?.exitStockCornerPickMode?.()
    getVp()?.setZeroPointChoices?.(null)
    closeModal()
  }

  const handleClose = () => {
    getVp()?.exitWCSGizmoMode?.()
    getVp()?.exitStockCornerPickMode?.()
    getVp()?.exitVertexPickMode?.()
    getVp()?.setBrepPickMode?.(null)
    getVp()?.setZeroPointChoices?.(null)
    getVp()?.setZeroPointPreview?.(null)
    closeModal()
  }

  const isOpenRef = useRef(isOpen)
  const isPickingStockCornerRef = useRef(isPickingStockCorner)
  const isPickingVertexRef = useRef(isPickingVertex)
  const isPickingBoreFaceRef = useRef(isPickingBoreFace)
  const canSaveRef = useRef(canSave)
  const cancelStockCornerPickRef = useRef(handleCancelStockCornerPick)
  const cancelVertexPickRef = useRef(handleCancelVertexPick)
  const cancelBorePickRef = useRef(handleCancelBorePick)
  const saveRef = useRef(handleSave)
  const closeRef = useRef(handleClose)
  const pendingSaveRef = useRef<number | null>(null)

  useLayoutEffect(() => {
    // Publish only committed render state. NumericInput commits during its own
    // keydown handler, so the deferred save must not retain the old payload.
    isOpenRef.current = isOpen
    isPickingStockCornerRef.current = isPickingStockCorner
    isPickingVertexRef.current = isPickingVertex
    isPickingBoreFaceRef.current = isPickingBoreFace
    canSaveRef.current = canSave
    cancelStockCornerPickRef.current = handleCancelStockCornerPick
    cancelVertexPickRef.current = handleCancelVertexPick
    cancelBorePickRef.current = handleCancelBorePick
    saveRef.current = handleSave
    closeRef.current = handleClose
  }, [
    canSave,
    isOpen,
    isPickingStockCorner,
    isPickingVertex,
    isPickingBoreFace,
    handleCancelStockCornerPick,
    handleCancelVertexPick,
    handleCancelBorePick,
    handleSave,
    handleClose,
  ])

  useEffect(() => {
    if (!isOpen) return

    const cancelPendingSave = (): void => {
      if (pendingSaveRef.current === null) return
      window.clearTimeout(pendingSaveRef.current)
      pendingSaveRef.current = null
    }
    const onKey = (event: KeyboardEvent): void => {
      // Bubble phase is deliberate: child controls can prevent or consume the
      // event before it becomes a modal command, and IME confirmation is inert.
      if (
        event.defaultPrevented
        || event.isComposing
        || event.keyCode === 229
        || event.key === 'Process'
      ) return

      // The application confirmation owns Enter/Escape while it is open.
      if (useCamStore.getState().confirmDialog) return
      const panel = document.querySelector<HTMLElement>(`[data-testid="${panelTestId}"]`)
      if (event.key === 'Escape') {
        cancelPendingSave()
        event.preventDefault()
        event.stopImmediatePropagation()
        if (isPickingStockCornerRef.current) cancelStockCornerPickRef.current()
        else if (isPickingVertexRef.current) cancelVertexPickRef.current()
        else if (isPickingBoreFaceRef.current) cancelBorePickRef.current()
        else closeRef.current()
        return
      }

      if (
        event.key !== 'Enter'
        || isPickingStockCornerRef.current
        || isPickingVertexRef.current
        || isPickingBoreFaceRef.current
        || !canSaveRef.current
        || !isSafeModalEnterTarget(event.target, panel)
      ) return

      event.preventDefault()
      event.stopImmediatePropagation()
      if (pendingSaveRef.current !== null) return
      pendingSaveRef.current = window.setTimeout(() => {
        pendingSaveRef.current = null
        // React has committed any child numeric draft. Re-check every live gate
        // before invoking the latest save closure exactly once.
        if (
          !isOpenRef.current
          || isPickingStockCornerRef.current
          || isPickingVertexRef.current
          || isPickingBoreFaceRef.current
          || !canSaveRef.current
        ) return
        saveRef.current()
      }, 0)
    }

    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      cancelPendingSave()
    }
  }, [isOpen, panelTestId])

  return {
    name,
    setName,
    machiningRotation,
    setMachiningRotation,
    fixture,
    setFixture,
    originMode,
    setOriginMode,
    cornerFace,
    setCornerFace,
    selCorner,
    setSelCorner,
    origin,
    setOrigin,
    stockBounds,
    setStockBounds,
    selectedStockId,
    setSelectedStockId,
    isPickingStockCorner,
    setIsPickingStockCorner,
    stockPickError,
    setStockPickError,
    isPickingVertex,
    setIsPickingVertex,
    snapGeoId,
    setSnapGeoId,
    snapLocalPt,
    setSnapLocalPt,
    snapVertexPicked,
    setSnapVertexPicked,
    isPickingBoreFace,
    setIsPickingBoreFace,
    isBorePickResolving,
    setIsBorePickResolving,
    isChoosingBoreEnd,
    setIsChoosingBoreEnd,
    borePickError,
    setBorePickError,
    boreBinding,
    setBoreBinding,
    boreEnd,
    setBoreEnd,
    originSourceUnresolved,
    setOriginSourceUnresolved,
    mustPickStock,
    setMustPickStock,
    flipOfSetupId,
    setFlipOfSetupId,
    flipAxis,
    setFlipAxis,
    setupHeightIntent,
    setSetupHeightIntent,
    fixtureStack,
    setFixtureStack,
    supportPlaneMode,
    setSupportPlaneMode,
    supportPlaneOffset,
    setSupportPlaneOffset,
    customPlaneZ,
    setCustomPlaneZ,
    setupText,
    words,
    activeModal,
    closeModal,
    addConsoleEvent,
    editingSetupId,
    project,
    displayUnits,
    isOpen,
    isEditMode,
    dialogFocusRef,
    boundStockBottomZ,
    resolvedSupportPlane,
    fixtureStackError,
    projectedSetupHeights,
    setSetupHeightOffset,
    selectableStocks,
    hasStockPicker,
    secondSide,
    secondSideLocked,
    editingSetupId_,
    offsetStockId,
    usedOffsets,
    sharedOffsetOwner,
    getBounds,
    applyOrigin,
    getActiveBounds,
    handleStockSelect,
    handleCircularStockSelect,
    bindCircularFeatureStock,
    applySecondSide,
    handleCornerClick,
    handleFaceToggle,
    handleStartStockCornerPick,
    handleCancelStockCornerPick,
    handleStartVertexPick,
    handleCancelVertexPick,
    resolveBoreFaceOwner,
    resolveCircularEdgeOwner,
    borePickTokenRef,
    handleStartBorePick,
    handleCancelBorePick,
    handleBoreEndChange,
    updateFixtureStackItem,
    moveFixtureStackItem,
    setupAuthoringFacts,
    canSave,
    confirmingOffsetReuse,
    handleSave,
    handleClose,
    isOpenRef,
    isPickingStockCornerRef,
    isPickingVertexRef,
    isPickingBoreFaceRef,
    canSaveRef,
    cancelStockCornerPickRef,
    cancelVertexPickRef,
    cancelBorePickRef,
    saveRef,
    closeRef,
    pendingSaveRef,
  }
}

export function fixtureForSetup(
  project: Project,
  setup: Setup,
): (typeof FIXTURE_OFFSETS)[number] {
  if (setupOwnsFixtureOffset(setup.wcs)) {
    return setup.wcs.fixtureOffset as (typeof FIXTURE_OFFSETS)[number]
  }
  const stockId = wcsBoundStockId(setup.wcs)
  const stockOffset = (project.stocks ?? [])
    .find((stock) => stock.id === stockId)?.fixtureOffset
  return isFixtureOffset(stockOffset)
    ? stockOffset
    : setup.wcs.fixtureOffset as (typeof FIXTURE_OFFSETS)[number]
}

export function generationWcsChanged(a: WCS, b: WCS): boolean {
  const fingerprintFields = (wcs: WCS) => ({
    id: wcs.id,
    label: wcs.label,
    fixtureOffset: wcs.fixtureOffset,
    fixtureOffsetOwner: setupOwnsFixtureOffset(wcs) ? 'setup' : undefined,
    origin: wcs.origin,
    xAxis: wcs.xAxis,
    yAxis: wcs.yAxis,
    zAxis: wcs.zAxis,
    stockId: wcs.stockId,
    cornerRow: wcs.cornerRow,
    cornerCol: wcs.cornerCol,
    cornerFace: wcs.cornerFace,
    snapGeoId: wcs.snapGeoId,
    snapLocalPt: wcs.snapLocalPt,
    originBinding: wcs.originBinding,
  })
  return JSON.stringify(fingerprintFields(a)) !== JSON.stringify(fingerprintFields(b))
}

export function defaultFixtureForStock(
  project: Project,
  stockId: string | null,
  exceptSetupId?: string,
): (typeof FIXTURE_OFFSETS)[number] {
  const stockOffset = (project.stocks ?? [])
    .find((stock) => stock.id === stockId)?.fixtureOffset
  if (isFixtureOffset(stockOffset)) return stockOffset
  const used = usedFixtureOffsetsForStock(
    project,
    stockId ?? undefined,
    exceptSetupId,
  )
  return FIXTURE_OFFSETS.find((offset) => !used.has(offset)) ?? 54
}

// ── W4: New setup with no card ─────────────────────────────────────────────
// (src/ui2/workflow/targets.ts) The setup this card's Create makes when it opens for a new setup
// and the person changes nothing (the new-setup defaults above): the work origin on the
// front-left top corner of the stock the card picks, the next free work offset for that stock,
// the default heights, the machine table as the support plane. `name` and `stockId` are the
// card's Name and Stock fields; `partIds` are the parts it lists.

export interface NewSetupInput {
  readonly name?: string
  readonly stockId?: string
  readonly partIds?: readonly string[]
}

const FRONT_LEFT = { row: 2, col: 0 } as const

/** The stock box the card reads (the view's), or the project's own box for it with no view. */
function stockBox(project: Project, stockId: string): { min: Vec3; max: Vec3 } | null {
  return getVp()?.getStockBounds?.(stockId) ?? smartHeightStockBounds(project, stockId)
}

/** The setup the card's Create stores for these inputs. Throws when the card could not create it
 *  either: several stocks and none named (the card makes the person pick one), or a named stock
 *  the project does not hold. */
export function buildNewSetup(project: Project, input: NewSetupInput = {}): Setup {
  const stocks = project.stocks ?? []
  let stockId: string
  if (input.stockId !== undefined) {
    if (!stocks.some(s => s.id === input.stockId)) throw new Error(`no stock with id ${input.stockId}`)
    stockId = input.stockId
  } else {
    const pick = pickDefaultSetupStock(project)
    if ('forceChoice' in pick) throw new Error('the project has several stocks: name the setup\'s stockId')
    stockId = pick.stockId
  }
  const fixture = defaultFixtureForStock(project, stockId)
  const def = CORNER_DEFS.find(c => c.row === FRONT_LEFT.row && c.col === FRONT_LEFT.col)!
  const box = stockBox(project, stockId)
  const origin = box ? cornerToWorld(def, box, 'top') : { x: 0, y: 0, z: 0 }
  const originBinding: OriginBinding = {
    kind: 'stock_corner', stockId,
    cornerRow: FRONT_LEFT.row, cornerCol: FRONT_LEFT.col, cornerFace: 'top',
  }
  const wcs: WCS & { fixtureOffsetOwner: 'setup' } = {
    id: crypto.randomUUID(),
    label: `G${fixture}`,
    fixtureOffset: fixture,
    fixtureOffsetOwner: 'setup',
    origin,
    xAxis: { x: 1, y: 0, z: 0 },
    yAxis: { x: 0, y: 1, z: 0 },
    zAxis: { x: 0, y: 0, z: 1 },
    stockId,
    cornerRow: FRONT_LEFT.row,
    cornerCol: FRONT_LEFT.col,
    cornerFace: 'top',
    snapGeoId: undefined,
    snapLocalPt: undefined,
    originBinding,
  }
  const intent = defaultHeightIntent()
  const setup: Setup = {
    id: crypto.randomUUID(),
    name: input.name?.trim() || words('SetupModal.setup', { value1: project.setups.length + 1 }),
    wcs,
    stock: defaultStock(),
    fixtureStack: [],
    supportPlane: { mode: 'machine_table', offset: 0 },
    defaultHeightIntent: cloneHeightIntent(intent),
    operations: [],
    notes: '',
  }
  if (input.partIds === undefined) return setup
  // a setup made from named parts lists exactly those (Link part's own link, pose and turn)
  // (Link part's rule: a Design part links as its model item, an imported file as its row)
  let links: PartLink[] = []
  for (const id of input.partIds) {
    const geo = project.geometry.find(g => g.id === id)
    const part = geo?.modelItemId !== undefined
      ? { partId: geo.modelItemId, partKind: 'model-item' as const }
      : { partId: id, partKind: 'geometry' as const }
    if (links.some(l => l.partId === part.partId)) continue
    links = withPartLinked(project, { ...setup, partLinks: links }, part)
  }
  return { ...setup, partLinks: links }
}

/** Stores a new setup, with the named parts linked, through the card's own command (one undo
 *  step). Returns its id. */
export function createSetup(input: NewSetupInput = {}): string {
  for (const id of input.partIds ?? []) {
    if (!useCamStore.getState().project.geometry.some(g => g.id === id)) throw new Error(`no part with id ${id}`)
  }
  const store = useCamStore.getState()
  const setup = buildNewSetup(store.project, input)
  const facts: SetupAuthoringFacts = {
    heightsResolved: heightParamsFromSetupIntent(setup.defaultHeightIntent!) != null,
    fixtureStackError: null, mustPickStock: false, originMode: 'corner', boreBound: false, secondSide: 'none',
  }
  if (!setupAuthoringDecision(facts)) throw new Error('the new setup could not be created')
  const result = store.executeCamCommands([{ kind: 'setup.add', setup }], { kind: 'setup', facts })
  if (!result.ok) throw new Error('the new setup could not be created')
  // setup.add makes the new setup the active one, as the card's Create does
  return setup.id
}
