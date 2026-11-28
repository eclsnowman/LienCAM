// M3 B8: the Setup Properties cards for the plan page's tree objects (plan-bed.png, plan-clamps.png):
// a piece of table gear (Mounted to, Jaws in each setup, Used by, Source; Save to kit), a hold-down
// (Placed on, Follows, Keep-out, Source; Place another), a bed and a part link. Each card draws its
// own frame like the M1 Work origin card: the object's name, a tag for where it lives, the ⋯ menu
// and close, and Cancel / OK. Every field writes through the store action the right-click menu and
// the view run (lanes A1, A2, C1), as one undo step; Cancel puts back what the card changed.
import { NestContextSection } from './NestContextSection'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Button, Card, NumberField, PropRow, Section, Segmented, Select, TextField, Toggle, WarnSign, useOneOpenSection } from '../../components/kit'
import { Icon } from '../../components/kit/actions/icon'
import { useText } from '../../i18n'
import { openHelpTopic } from '../../help/helpOpen'
import { units } from '../../lib/units'
import { useCamStore } from '../../store'
import type { Project } from '../../types'
import type { PartTurn, PartZAnchor } from '../../types/beds'
import {
  bedById, bedOfSetup, bedsOf, holdDownsOf, machineOfBed, partLinksOf, setupsOfBed, tableItemsOf,
} from '../../lib/project/beds'
import { holdDownFacts, tableGearFacts } from '../../lib/workholding/gearFacts'
import { closeOnPartCandidates } from '../../lib/workholding/closeOnPart'
import { fractionAlongEdge, resolveClampBoundary } from '../../lib/workholding/clamps'
import { linkQuantity } from '../../lib/project/partLinks'
import { isFlatLink, zAnchorOf } from '../../lib/project/flatParts'
import {
  closeSetupJawsOnPart, closeSetupJawsOnStock, mateGearToTable, setClampFollow, setGearKeepOut, setGearMateLocked, setGearOffInSetup,
  setSetupJawOpening, turnGear,
} from '../../store/slices/workholding'
import { linkPartToSetup, renameBed, resolveOwningModelItemId, setBedHidden, setBedMachine, unlinkPart, updatePartLink } from '../../store/slices/setup'
import { selectClamp, useClampUi } from '../../components/workholding/ClampEditor'
import { kitItemFor, placeMachineKit, saveInstanceToShopLibrary } from '../shop-library'
import { moveTableItemToBed } from '../../store/slices/setup'
import { openMachineWindow } from '../machine/windowState'
import { canFocusBed, focusBed } from '../beds/bedMachineSync'
import { setupIntent } from './intent'
import { buildBedTree } from './bedTree'
import { SetupStockSection } from './SetupStockSection'
import { originWordKey } from './originWords'
import { HOLDING_METHODS, isHoldingMethodId, type HoldingMethodId } from '../../lib/workholding/holdingMethods'
import { setupStockConsistency } from '../../store/stockAssignment'
import { resolveSetupWorkOffset } from '../../lib/post/workOffsets'
import { objectPick, pickedGear, usePickedBed } from './objectPick'
import { LinkConfigurationSection, useConfigurationKept } from '../model/configurations/LinkConfiguration'
import { openPartVisit, subscribeOpenPart } from '../model/openPart'
import './setup.css'
import { UnreachableFacesSection } from './UnreachableFaces'
import { placeLinkedPart, shownLinkPose } from './partDrop'
import { setSetupStockKind, setupStockFacts } from './setupStock'
import { importStockChoices, NEW_STOCK } from './importWhere'
import { asOneUndoStep, movePartToStock } from './setupWorkflow'
import './b8cards.css'
import { cardCheckpoint, cardCreationFor, forgetCardCreation } from '../../store/cardCreation'

type Words = ReturnType<typeof useText<'ui2-setup.m3b8'>>
const TURNS = ['0', '90', '180', '270'] as const

const mm = (v: number): string => units.formatLength(v, { trim: true })

// ---------------------------------------------------------------- shared parts
/** What the card may change, kept when it opens so Cancel can put it back. */
type Kept = Partial<Pick<Project, 'workholding' | 'setups' | 'beds' | 'machine' | 'sceneStock' | 'stocks' | 'geometry'>>
const keep = (p: Project, stock: boolean): Kept => ({
  workholding: p.workholding, setups: p.setups, beds: p.beds, machine: p.machine,
  ...(stock ? { sceneStock: p.sceneStock, stocks: p.stocks, geometry: p.geometry } : {}),
})

/** Review A-26: Cancel and OK show only once the card has changed something. A card you only look at
 *  has nothing to confirm, and its edits already apply as you type.
 *  Until the operator presses or types anything while the card is open, the project may still be
 *  settling from elsewhere (a part just back from Design re-bakes, and its stock follows). Those
 *  changes are not the card's: the baseline follows them until the first press, key or entry. */
function useKept(key: string, stock = false) {
  const project = useCamStore(s => s.project)
  // what the project held when the card opened on this object (the key), or since, until touched
  const creation = useRef(cardCreationFor(key))
  const baseline = () => ({ key, at: keep(project, stock), history: cardCheckpoint() })
  const base = useRef(baseline())
  if (base.current.key !== key) { creation.current = cardCreationFor(key); base.current = baseline() }
  useEffect(() => { forgetCardCreation(key); return () => { forgetCardCreation(key) } }, [key])
  const [touched, setTouched] = useState<string | null>(null)
  // a part opened or closed in Design (Done, Discard) changes the project from outside: what the
  // card was touched for before the trip is not a change of the card's after it
  const trip = useSyncExternalStore(subscribeOpenPart, openPartVisit, openPartVisit)
  const [tripSeen, setTripSeen] = useState(trip)
  if (tripSeen !== trip) { setTripSeen(trip); if (touched !== null) setTouched(null) }
  useEffect(() => {
    if (touched === key) return
    const touch = () => setTouched(key)
    const events = ['pointerdown', 'click', 'keydown', 'input', 'change'] as const
    for (const e of events) document.addEventListener(e, touch, true)
    return () => { for (const e of events) document.removeEventListener(e, touch, true) }
  }, [key, touched])
  const isTouched = touched === key
  if (!isTouched && !creation.current) base.current = baseline()
  const at = base.current.at
  const same = (now: Kept) => (Object.keys(at) as (keyof Kept)[]).every(k => now[k] === at[k])
  const changed = creation.current !== undefined || (isTouched && !same(keep(project, stock)))
  const revert = () => {
    const s = useCamStore.getState()
    if (creation.current) {
      useCamStore.setState(creation.current)
      creation.current = undefined
      forgetCardCreation(key)
      return
    }
    if (same(keep(s.project, stock))) return
    useCamStore.setState({ ...base.current.history, project: { ...s.project, ...at } })
  }
  const accept = () => {
    creation.current = undefined
    forgetCardCreation(key)
    base.current = baseline()
    setTouched(null)
  }
  return { revert, changed, accept }
}

function deselect(): void {
  objectPick.pickBed(null)
  useClampUi.getState().selectClamp(null)
  const s = useCamStore.getState()
  if (s.viewer.selectedGeometryId !== null) s.setSelectedGeometry(null)
}

/** A picked reference (M1 spec 6.4 pick field): the object's glyph, its name, the count of picks and
 *  a clear button. */
function PickChip({ label, testId, clearLabel, onClear }: { label: string; testId: string; clearLabel: string; onClear?(): void }) {
  return (
    <span className="ui2-pickchip" data-testid={testId}>
      <Icon id="stock-fixed" />
      <span className="ui2-pickchip-label">{label}</span>
      <span className="ui2-pickchip-count">1</span>
      {onClear && <button type="button" className="ui2-pickchip-clear" aria-label={clearLabel} data-testid={`${testId}-clear`} onClick={onClear} />}
    </span>
  )
}

function Frame(p: {
  title: string; icon: string; tag: string; testId: string; w: Words; onCancel(): void; onDone(): void; ghost?: { label: string; onPress(): void }
  /** Whether the card has changed anything since it opened (Cancel and OK show only then). */
  changed: boolean
  menu?: ReactNode; children: ReactNode
}) {
  return (
    <div className="ui2-setup-card ui2-objcard" data-testid={p.testId}>
      <Card
        title={p.title} icon={p.icon} tag={{ label: p.tag, tone: 'accent', testId: `${p.testId}-tag` }}
        // a long name (an imported file's) ends in an ellipsis; its tooltip holds the whole name
        headerContent={<span className="kit-card-title" data-fit="" data-tooltip={p.title}>{p.title}</span>}
        menuLabel={p.w('more')} menu={p.menu}
        onClose={() => { p.onDone(); deselect() }} closeLabel={p.w('close')}
        footer={{
          ...(p.ghost ? { ghost: { label: p.ghost.label, onPress: p.ghost.onPress } } : {}),
          ...(p.changed ? {
            cancel: { label: p.w('cancel'), onPress: () => { p.onCancel(); deselect() } },
            primary: { label: p.w('ok'), onPress: () => { p.onDone(); deselect() } },
          } : {}),
        }}
      >
        <div className="ui2-card-body ui2-objcard-body">{p.children}</div>
      </Card>
    </div>
  )
}

const menuItem = (label: string, testId: string, run: () => void, danger = false) => (
  <button type="button" role="menuitem" className="ui2-rowmenu-item kit-menuitem" data-danger={danger ? 'true' : undefined} data-testid={testId} onClick={run}>{label}</button>
)

// ---------------------------------------------------------------- table gear
/** plan-bed.png: Vise 1 · On the table. Mounted to (mate, turn, lock), Jaws in each setup, Used by,
 *  Source; Save to kit. */

/** Review A-16: a Z turn plus `by` degrees, kept in (-180, 180]. */
function quarterTurn(z: number, by: number): number {
  const a = ((((z + by) % 360) + 540) % 360) - 180
  return a === -180 ? 180 : a
}

export function TableGearCard() {
  const w = useText('ui2-setup.m3b8')
  const project = useCamStore(s => s.project)
  const selectedGeometryId = useCamStore(s => s.viewer.selectedGeometryId)
  useClampUi(s => s.selectedClampId)
  const instance = pickedGear(project, selectedGeometryId, 'table')
  const { revert, changed, accept } = useKept(instance?.id ?? '')
  const [partId, setPartId] = useState('')
  const [clearanceMm, setClearanceMm] = useState(0)
  const facts = instance ? tableGearFacts(project, instance.id) : null
  if (!instance || !facts) return null
  const definition = project.workholding?.definitions.find(d => d.id === instance.definitionId)
  const moving = definition?.components.find(c => c.joint)
  const setupId = project.activeSetupId
  const parts = closeOnPartCandidates(project.geometry)
  const chosenPart = parts.find(g => g.id === partId) ?? parts[0]
  // Close on part writes the opening in the active setup when the gear is there, else its first setup
  const jawSetup = facts.setups.find(s => s.setupId === setupId) ?? facts.setups[0]
  const bed = bedsOf(project).find(b => b.tableItemIds.includes(instance.id)) ?? (setupId ? bedOfSetup(project, setupId) : null)
  const machine = bed ? machineOfBed(project, bed) : project.machine
  const fromKit = (machine.kit ?? []).some(k => k.name === facts.name)
  const used = facts.setups.filter(s => s.used)
  const letters = used.map(s => s.setupName.split(/[\s·]+/).pop() ?? s.setupName)
  const turn = String(Math.round(facts.turnDeg) % 360)
  const mate = instance.tableMate?.target
  const saveToKit = async () => {
    const saved = await saveInstanceToShopLibrary(instance.id)
    if (!saved) return
    const item = {
      ...kitItemFor(saved.item),
      name: facts.name,
      pose: { position: { ...instance.worldPose.position }, rotation: { ...instance.worldPose.rotation } },
      mate: instance.tableMate ?? { target: { kind: 'typed' as const }, locked: true },
      jointValuesMm: { ...instance.jointValuesMm },
    }
    const s = useCamStore.getState()
    const m = s.project.machine
    const kit = [...(m.kit ?? []).filter(k => k.name !== item.name), item]
    s.updateMachine({ ...m, kit })
    if (s.machineLibrary.some(x => x.id === m.id)) s.updateMachineInLibrary(m.id, { kit })
    s.addConsoleEvent({ severity: 'info', source: 'workholding', message: w('savedToKit', { name: facts.name, machine: m.name }) })
  }
  return (
    <Frame
      title={facts.name} icon={definition?.kind === 'fixture' ? 'fixture' : 'vise'} tag={w('tagOnTable')} testId="gear-card" w={w}
      changed={changed} onDone={accept} onCancel={revert} ghost={{ label: w('saveToKit'), onPress: () => { void saveToKit() } }}
      menu={<>
        {menuItem(w('placeAnother'), 'gear-card-place-another', () => { const id = asOneUndoStep(() => useCamStore.getState().placeAnotherWorkholding(instance.id, setupId)); if (id) selectClamp(id) })}
        {menuItem(w('saveToShop'), 'gear-card-save-shop', () => { void saveInstanceToShopLibrary(instance.id) })}
        {menuItem(w('remove'), 'gear-card-remove', () => { deselect(); useCamStore.getState().removeWorkholding(instance.id) }, true)}
      </>}
    >
      <Section caption={w('secMountedTo')} summary={facts.locked ? w('summaryLocked', { mate: facts.mountedTo }) : facts.mountedTo} defaultOpen testId="gear-card-mounted">
        <PropRow label={w('fieldMateTo')}>
          {mate && mate.kind !== 'typed'
            ? <PickChip label={facts.mountedTo} testId="gear-card-mate" clearLabel={w('clearPick', { name: facts.mountedTo })} onClear={() => { mateGearToTable(instance.id, { kind: 'typed' }, setupId) }} />
            : <span className="ui2-readout" data-testid="gear-card-mate">{w('matePlacedByNumbers')}</span>}
        </PropRow>
        <PropRow label={w('fieldTurn')}>
          <Segmented
            testId="gear-card-turn" ariaLabel={w('fieldTurn')} value={(TURNS as readonly string[]).includes(turn) ? turn : '0'}
            options={TURNS.map(v => ({ value: v, label: `${v}°` }))} onChange={v => turnGear(instance.id, Number(v), setupId)}
          />
        </PropRow>
        <PropRow label={w('fieldLock')}>
          <Segmented
            testId="gear-card-lock" ariaLabel={w('fieldLock')} value={facts.locked ? 'locked' : 'free'}
            options={[{ value: 'locked', label: w('lockLocked') }, { value: 'free', label: w('lockFree') }]}
            onChange={v => setGearMateLocked(instance.id, v === 'locked')}
          />
        </PropRow>
      </Section>
      {moving && (
        <Section caption={w('secJaws')} summary={facts.setups.length === 1 ? w('summarySetupsOne') : w('summarySetups', { n: facts.setups.length })} defaultOpen testId="gear-card-jaws">
          {facts.setups.map(s => (
            <PropRow key={s.setupId} label={s.setupName}>
              <NumberField
                testId={`gear-card-jaw-${s.setupId}`} ariaLabel={`${w('secJaws')} ${s.setupName}`} quantity="length" min={0} precision={2}
                value={s.openingMm} onChange={v => { if (v !== null) setSetupJawOpening(s.setupId, instance.id, moving.id, v) }}
              />
            </PropRow>
          ))}
          <PropRow label={w('fieldCloseOn')}>
            <Select
              testId="gear-card-close-on" ariaLabel={w('fieldCloseOn')} value=""
              options={[{ value: '', label: w('closeOnPick') }, ...facts.setups.map(s => ({ value: s.setupId, label: w('closeOnStock', { setup: s.setupName }) }))]}
              onChange={v => { if (v !== '') closeSetupJawsOnStock(v, instance.id) }}
            />
          </PropRow>
          {/* WO-2190 Close on part (the classic vise editor's, restored): pick a part and a
              clearance; the button sets this setup's opening to the part's width across the jaw
              plus the clearance, one undo step, once. */}
          {parts.length > 0 && jawSetup && (
            <>
              <PropRow label={w('fieldClosePart')}>
                <Select
                  testId="gear-card-close-part" ariaLabel={w('fieldClosePart')} value={chosenPart!.id}
                  options={parts.map(g => ({ value: g.id, label: g.name }))}
                  onChange={v => setPartId(v)}
                />
              </PropRow>
              <PropRow label={w('fieldClearance')}>
                <NumberField
                  testId="gear-card-close-clearance" ariaLabel={w('fieldClearance')} quantity="length" min={0} precision={2}
                  value={clearanceMm} onChange={v => setClearanceMm(v ?? 0)}
                />
              </PropRow>
              <div className="ui2-card-actions">
                <Button
                  kind="momentary" form="small" label={w('closeOnPart')} hint={w('hintCloseOnPart', { setup: jawSetup.setupName })}
                  testId="gear-card-close-on-part"
                  onPress={() => { void closeSetupJawsOnPart(jawSetup.setupId, instance.id, chosenPart!.id, clearanceMm) }}
                />
              </div>
            </>
          )}
        </Section>
      )}
      <Section caption={w('secUsedBy')} summary={letters.join(' · ')} defaultOpen testId="gear-card-used-by">
        <div className="ui2-objcard-checks">
          {facts.setups.map(s => (
            <Toggle key={s.setupId} testId={`gear-card-used-${s.setupId}`} ariaLabel={s.setupName} label={s.setupName} on={s.used} onChange={on => setGearOffInSetup(s.setupId, instance.id, !on)} />
          ))}
        </div>
      </Section>
      <Section caption={w('secSource')} summary={fromKit ? w('sourceKit', { machine: machine.name }) : w('sourceProject')} defaultOpen testId="gear-card-source">
        <PropRow label={w('fieldTemplate')}><span className="ui2-readout ui2-objcard-mono" data-testid="gear-card-template">{definition?.name ?? facts.name}</span></PropRow>
        <p className="ui2-hint ui2-objcard-hint">{fromKit ? w('tableHint') : w('tableHintOwn')}</p>
      </Section>
    </Frame>
  )
}

// ---------------------------------------------------------------- hold-down
/** plan-clamps.png: Toe clamp 1 · Setup C. Placed on (edge, along, reach over, turn), Follows,
 *  Keep-out, Source; Place another. */
export function HoldDownCard() {
  const w = useText('ui2-setup.m3b8')
  const project = useCamStore(s => s.project)
  const selectedGeometryId = useCamStore(s => s.viewer.selectedGeometryId)
  useClampUi(s => s.selectedClampId)
  const instance = pickedGear(project, selectedGeometryId, 'hold-down')
  const { revert, changed, accept } = useKept(instance?.id ?? '')
  const facts = instance ? holdDownFacts(project, instance.id) : null
  if (!instance || !facts) return null
  const definition = project.workholding?.definitions.find(d => d.id === instance.definitionId)
  const setupId = project.activeSetupId
  const scoped = instance.setupScope.kind === 'all' ? project.setups : project.setups.filter(s => instance.setupScope.kind === 'setups' && instance.setupScope.setupIds.includes(s.id))
  const where = scoped.find(s => s.id === setupId) ?? scoped[0]
  const siblings = where ? holdDownsOf(project, where.id).filter(i => i.definitionId === instance.definitionId) : []
  const n = siblings.findIndex(i => i.id === instance.id)
  const name = `${definition?.name ?? ''}${siblings.length > 1 && n >= 0 ? ` ${n + 1}` : ''}`
  const tag = where?.name.split(/\s*·\s*/)[0] ?? ''
  const store = useCamStore.getState()
  const onEdge = facts.alongPercent !== null
  // the percent is along the clamp's own edge: keep it on that edge
  const moveAlong = (percent: number) => {
    const p = instance.placement
    if (p?.kind !== 'boundary') return
    const edge = resolveClampBoundary(project, p.target)
    store.moveClampOnEdge(instance.id, { fraction: edge ? fractionAlongEdge(edge, p.fraction, percent / 100) : percent / 100 })
  }
  const keepOut = mm(facts.keepOutMm)
  return (
    <Frame
      title={name} icon="clamps" tag={tag} testId="holddown-card" w={w} changed={changed} onDone={accept} onCancel={revert}
      ghost={{ label: w('placeAnother'), onPress: () => { const [id] = asOneUndoStep(() => store.duplicateClamps([instance.id])); if (id) selectClamp(id) } }}
      menu={<>
        {menuItem(w('saveToShop'), 'holddown-card-save-shop', () => { void saveInstanceToShopLibrary(instance.id) })}
        {menuItem(w('remove'), 'holddown-card-remove', () => { deselect(); store.removeWorkholding(instance.id) }, true)}
      </>}
    >
      <Section
        caption={w('secPlacedOn')} defaultOpen testId="holddown-card-placed"
        summary={onEdge ? w('summaryEdge', { edge: facts.edgeOf ?? '', percent: units.format('none', facts.alongPercent ?? 0, { precision: 1, withUnit: false, trim: true }) }) : w('edgeFree')}
      >
        <PropRow label={w('fieldEdgeOf')}>
          {facts.edgeOf !== null
            ? <PickChip label={facts.edgeOf} testId="holddown-card-edge" clearLabel={w('clearPick', { name: facts.edgeOf })} />
            : facts.edgeLost
              ? <span className="ui2-readout" data-testid="holddown-card-edge" data-tooltip={w('edgeLost')}>{w('edgeGone')}</span>
              : <span className="ui2-readout" data-testid="holddown-card-edge">{w('edgeFree')}</span>}
        </PropRow>
        {onEdge && (
          <>
            <PropRow label={w('fieldAlongEdge')}>
              <NumberField
                testId="holddown-card-along" ariaLabel={w('fieldAlongEdge')} quantity="percent" min={0} max={100} precision={1}
                value={facts.alongPercent} onChange={v => { if (v !== null) moveAlong(v) }}
              />
            </PropRow>
            <PropRow label={w('fieldReachOver')}>
              <NumberField
                testId="holddown-card-reach" ariaLabel={w('fieldReachOver')} quantity="length" precision={2}
                value={facts.reachOverMm} onChange={v => { if (v !== null) store.moveClampOnEdge(instance.id, { normalOffsetMm: v }) }}
              />
            </PropRow>
          </>
        )}
        <PropRow label={w('fieldTurn')}>
          <NumberField
            testId="holddown-card-turn" ariaLabel={w('fieldTurn')} quantity="angle" precision={1} value={facts.turnDeg}
            onChange={v => { if (v === null) return; if (onEdge) store.moveClampOnEdge(instance.id, { yawOffsetDeg: v }); else turnGear(instance.id, v, setupId) }}
          />
        </PropRow>
      </Section>
      {onEdge && (
        <Section caption={w('secFollows')} summary={w('summaryFollows')} defaultOpen testId="holddown-card-follows">
          <PropRow label={w('fieldStockMoves')}>
            <Segmented
              testId="holddown-card-follow" ariaLabel={w('fieldStockMoves')} value={facts.follows ? 'follow' : 'stay'}
              options={[{ value: 'follow', label: w('follow') }, { value: 'stay', label: w('stay') }]} onChange={v => setClampFollow(instance.id, v === 'follow')}
            />
          </PropRow>
        </Section>
      )}
      <Section caption={w('secKeepOut')} summary={w('summaryKeepOut', { mm: keepOut })} defaultOpen testId="holddown-card-keepout">
        <PropRow label={w('fieldClearance')}>
          <NumberField testId="holddown-card-clearance" ariaLabel={w('fieldClearance')} quantity="length" min={0} precision={2} value={facts.keepOutMm} onChange={v => { if (v !== null) setGearKeepOut(instance.id, v) }} />
        </PropRow>
        {/* what the software always does with a hold-down: toolpaths keep clear of it and Simulate checks the tool against it */}
        <div className="ui2-objcard-facts" data-testid="holddown-card-always">
          <span className="ui2-objcard-fact"><span className="ui2-objcard-tick" aria-hidden="true" />{w('toolpathsAvoid')}</span>
          <span className="ui2-objcard-fact"><span className="ui2-objcard-tick" aria-hidden="true" />{w('checkInSimulate')}</span>
        </div>
      </Section>
      <Section caption={w('secSource')} summary={w('sourceProject')} defaultOpen testId="holddown-card-source">
        <PropRow label={w('fieldTemplate')}><span className="ui2-readout ui2-objcard-mono" data-testid="holddown-card-template">{definition?.name ?? ''}</span></PropRow>
      </Section>
    </Frame>
  )
}

// ---------------------------------------------------------------- bed
/** A bed (the strip's bed label, a bed row): its name and machine, what is on its table, its setups. */
export function BedCard() {
  const w = useText('ui2-setup.m3b8')
  const project = useCamStore(s => s.project)
  const library = useCamStore(s => s.machineLibrary)
  const picked = usePickedBed()
  const { revert, changed, accept } = useKept(picked ?? '')
  const bed = picked ? bedById(project, picked) : null
  if (!bed) return null
  const machine = machineOfBed(project, bed)
  const setups = setupsOfBed(project, bed)
  const table = tableItemsOf(project, bed)
  const defName = (id: string) => project.workholding?.definitions.find(d => d.id === id)?.name ?? id
  // each bed keeps its own machine: any machine in the library, or the one it has now
  const machineOptions = [
    ...(library.some(m => m.id === machine.id) ? [] : [{ value: machine.id, label: machine.name }]),
    ...library.map(m => ({ value: m.id, label: m.name })),
  ]
  const placeKit = async () => {
    const r = await placeMachineKit(machine)
    for (const p of r.placed) moveTableItemToBed(p.instanceId, bed.id)
  }
  return (
    <Frame title={bed.name} icon="bed" tag={machine.name} testId="bed-card" w={w} changed={changed} onDone={accept} onCancel={revert} ghost={{ label: w('newSetup'), onPress: () => setupIntent.openNew() }}>
      <Section caption={w('secBed')} summary={machine.name} defaultOpen testId="bed-card-bed">
        <PropRow label={w('fieldName')}><TextField testId="bed-card-name" ariaLabel={w('fieldName')} value={bed.name} onChange={v => { if (v.trim() !== '') renameBed(bed.id, v) }} /></PropRow>
        <PropRow label={w('fieldMachine')}>
          <Select
            testId="bed-card-machine" ariaLabel={w('fieldMachine')} value={machine.id} options={machineOptions}
            onChange={v => { const m = library.find(x => x.id === v); if (m && m.id !== machine.id) setBedMachine(bed.id, { ...m }) }}
          />
        </PropRow>
        {/* the Machine window edits the active bed's machine: an empty bed changes machine with the field above */}
        {canFocusBed(bed.id) && <div className="ui2-card-actions"><Button kind="momentary" form="small" label={w('openMachine')} testId="bed-card-open-machine" onPress={() => { if (focusBed(bed.id)) openMachineWindow() }} /></div>}
        <Toggle testId="bed-card-show" ariaLabel={w('fieldShow')} label={w('fieldShow')} on={bed.hidden !== true} onChange={on => setBedHidden(bed.id, !on)} />
      </Section>
      <Section caption={w('secOnTable')} summary={String(table.length)} defaultOpen testId="bed-card-table">
        {table.length === 0 && <p className="ui2-hint">{w('tableEmpty')}</p>}
        {table.map(i => (
          <button key={i.id} type="button" className="ui2-objcard-row" data-testid={`bed-card-table-${i.id}`} onClick={() => selectClamp(i.id)}>
            <Icon id="vise" /><span>{defName(i.definitionId)}</span>
          </button>
        ))}
        {(machine.kit ?? []).length > 0 && <div className="ui2-card-actions"><Button kind="momentary" form="small" label={w('placeKit')} testId="bed-card-place-kit" onPress={() => { void placeKit() }} /></div>}
      </Section>
      <Section caption={w('secSetups')} summary={String(setups.length)} defaultOpen testId="bed-card-setups">
        {setups.length === 0 && <p className="ui2-hint">{w('noSetups')}</p>}
        {setups.map(s => (
          <button key={s.id} type="button" className="ui2-objcard-row" data-testid={`bed-card-setup-${s.id}`} data-active={s.id === project.activeSetupId ? 'true' : undefined}
            onClick={() => { objectPick.pickBed(null); useCamStore.getState().setActiveSetup(s.id) }}>
            <Icon id="setup-new" /><span>{s.name}</span>
          </button>
        ))}
      </Section>
    </Frame>
  )
}

// ---------------------------------------------------------------- setup
type SetupNode = ReturnType<typeof buildBedTree>[number]['setups'][number]

/** M3 B8 (new-user audit 4): the holding method a setup's own workholding shows, for a setup whose
 *  method was never chosen: a vise it uses, a fixture, its clamps. A chosen method always wins. */
export function holdingMethodOfGear(node: Pick<SetupNode, 'gear' | 'holdDowns'>): HoldingMethodId | undefined {
  const kinds = new Set(node.gear.filter(g => !g.off).map(g => g.definition.kind))
  if (kinds.has('vise')) return 'vise'
  if (kinds.has('fixture')) return 'fixture_plate'
  if (kinds.has('clamp') || node.holdDowns.length > 0) return 'clamps'
  return undefined
}

/** The setup picked in the tree (plan-bed.png tree: Setup A · Top): its name and bed, work origin,
 *  stock, the parts it links and what holds it (the bed's gear as this setup uses it, its
 *  hold-downs), then the holding method and notes. Each row opens that object's own card. */
/** The Setup card's sections, in order (one open at a time). */
const SETUP_CARD_SECTIONS = ['setup', 'origin', 'stock', 'holding'] as const

export function SetupObjectCard({ setupId: forSetup }: { setupId?: string } = {}) {
  const w = useText('ui2-setup.m3b8')
  const t = useText('ui2-setup.wo3294')
  const tp = useText('ui2-toolpath-post.wo3296')
  const helpWords = useText('ui2-panels.m3b4')
  const project = useCamStore(s => s.project)
  const setupId = forSetup ?? project.activeSetupId
  // W3: the card edits the setup's stock too, so Cancel puts the stock and its parts back as well
  const { revert, changed, accept } = useKept(setupId ?? '', true)
  const setup = project.setups.find(x => x.id === setupId)
  const node = useMemo(
    () => (setup ? buildBedTree(project).flatMap(b => b.setups).find(x => x.setup.id === setup.id) ?? null : null),
    [project, setup],
  )
  // Owner 11-18 (no scroll at 1680 x 979): one section open at a time, Stock first; each folded
  // section's header keeps its summary (G54, G54 · stock corner, the holding)
  const one = useOneOpenSection('setup-card', SETUP_CARD_SECTIONS, 'stock')
  if (!setup || !node) return null
  const store = useCamStore.getState()
  const bed = bedOfSetup(project, setup.id)
  const machine = bed ? machineOfBed(project, bed) : project.machine
  // review C-18: corner, centre or side centre, by where the zero is
  const originText = t(originWordKey(setup))
  const gearText = (g: (typeof node.gear)[number]) => g.off ? w('gearOff', { name: g.definition.name })
    : g.openingMm !== null ? w('gearOpen', { name: g.definition.name, mm: mm(g.openingMm) }) : g.definition.name
  const holdDownName = (h: (typeof node.holdDowns)[number]) => `${h.definition.name}${h.number !== null ? ` ${h.number}` : ''}`
  const holding = [...node.gear.filter(g => !g.off).map(gearText), ...(node.holdDowns.length === 0 ? []
    : [node.holdDowns.length === 1 ? w('summaryHoldDownsOne') : w('summaryHoldDowns', { n: node.holdDowns.length })])]
  const turnWord = { none: w('turnNone'), x: w('turnX'), y: w('turnY') } as const
  const method = setup.holdingMethod ?? holdingMethodOfGear(node)
  const methodLabel = HOLDING_METHODS.find(m => m.id === method)?.label
  const { geometry, stocks, nests } = project
  // the stock the setup cuts must be one; the offset the program uses (WO-1389) can differ from the stored label
  const consistency = setupStockConsistency(setup, geometry, stocks ?? [], nests ?? [])
  let wcs = setup.wcs.label ?? ''
  try { wcs = resolveSetupWorkOffset({ geometry, stocks: stocks ?? [], nests: nests ?? [] }, setup).setup.wcs.label ?? wcs } catch { /* the stored label stands */ }
  return (
    <Frame
      title={setup.name} icon="setup-new" tag={bed?.name ?? machine.name} testId="setup-card" w={w} changed={changed} onDone={accept} onCancel={revert}
      ghost={{ label: w('editWorkOrigin'), onPress: () => store.openEditSetup(setup.id) }}
    >
      <NestContextSection />
      {/* P11-14 (owner 11-25): a setup whose stock does not add up is a sign on its Setup caption */}
      <Section caption={w('secSetup')} summary={wcs} {...one('setup')} testId="setup-card-setup"
        actions={!consistency.ok && consistency.reason ? <WarnSign tone="error" testId="setup-card-stock-conflict" text={w('stockConflict', { reason: consistency.reason })} /> : undefined}>
        <PropRow label={w('fieldName')}><TextField testId="setup-card-name" ariaLabel={w('fieldName')} value={setup.name} onChange={v => { if (v.trim() !== '') store.updateSetup(setup.id, { name: v }) }} /></PropRow>
        <PropRow label={w('fieldBed')}>
          {bed && (project.beds ?? []).length > 0
            ? <button type="button" className="ui2-objcard-row" data-testid="setup-card-bed" onClick={() => objectPick.pickBed(bed.id)}><Icon id="bed" /><span>{`${bed.name} · ${machine.name}`}</span></button>
            : <span className="ui2-readout" data-testid="setup-card-bed">{machine.name}</span>}
        </PropRow>
      </Section>
      <Section caption={w('secWorkOrigin')} summary={`${wcs} · ${originText}`} {...one('origin')} testId="setup-card-origin">
        {/* M3 B4's help glyph on the work offset, kept from the Toolpath card this one replaces */}
        <PropRow
          label={tp('setupWcs')}
          help={{ text: helpWords('originHelp'), label: helpWords('helpFor', { field: tp('setupWcs') }), testId: 'setup-wcs-help', onPress: () => openHelpTopic('setup-wcs') }}
        >
          <span className="ui2-readout" data-testid="setup-wcs">{wcs}</span>
        </PropRow>
        <button type="button" className="ui2-objcard-row" data-testid="setup-card-origin-row" onClick={() => store.openEditSetup(setup.id)}>
          <Icon id="work-origin" /><span>{`${wcs} · ${originText}`}</span>
        </button>
      </Section>
      <SetupStockSection setup={setup} section={one('stock')} partName={geoId => {
        const l = node.links.find(x => x.link.partId === geoId)
        return l === undefined ? undefined : l.turn === 'none' ? l.name : `${l.name} · ${turnWord[l.turn]}`
      }} />
      <UnreachableFacesSection partIds={node.links.map(l => l.link.partId)} />
      {/* the caption's summary is the gear in use, else the chosen method (tape and glue holds with no gear):
          it said "None" beside a chosen method; with nothing chosen the caption and the Method box both say None */}
      <Section caption={w('secHolding')} summary={holding.length > 0 ? holding.join(', ') : methodLabel ?? t('holdingNone')} {...one('holding')} testId="setup-card-holding">
        {node.gear.map(g => (
          <button key={g.instance.id} type="button" className="ui2-objcard-row" data-testid={`setup-card-gear-${g.instance.id}`} data-off={g.off ? 'true' : undefined} onClick={() => selectClamp(g.instance.id)}>
            <Icon id="vise" /><span>{gearText(g)}</span>
          </button>
        ))}
        {node.holdDowns.map(h => (
          <button key={h.instance.id} type="button" className="ui2-objcard-row" data-testid={`setup-card-holddown-${h.instance.id}`} onClick={() => selectClamp(h.instance.id)}>
            <Icon id="clamps" /><span>{h.alongPercent !== null ? w('holdDownAt', { name: holdDownName(h), percent: h.alongPercent }) : holdDownName(h)}</span>
          </button>
        ))}
        <PropRow label={w('fieldMethod')}>
          <Select
            testId="setup-holding-method" ariaLabel={t('fieldHoldingMethod')} value={method ?? ''}
            options={[{ value: '', label: t('holdingNone') }, ...HOLDING_METHODS.map(m => ({ value: m.id, label: m.label }))]}
            onChange={v => store.updateSetup(setup.id, { holdingMethod: isHoldingMethodId(v) ? v : undefined })}
          />
        </PropRow>
        <PropRow label={w('fieldNotes')}>
          <textarea
            key={`${setup.id}:${setup.notes ?? ''}`}
            className="ui2-textarea" data-testid="setup-holding-note" aria-label={t('fieldSetupNotes')} rows={3}
            defaultValue={setup.notes ?? ''}
            onBlur={e => { if (e.currentTarget.value !== (setup.notes ?? '')) store.updateSetup(setup.id, { notes: e.currentTarget.value }) }}
          />
        </PropRow>
      </Section>
    </Frame>
  )
}

// ---------------------------------------------------------------- part link
/** A part linked into the active setup: where it sits there, which way up, copies, and the setups
 *  that use it (the A/B chips of its tree row). */
export function PartLinkCard() {
  const w = useText('ui2-setup.m3b8')
  const words = useText('ui2-setup.wo3294')
  const project = useCamStore(s => s.project)
  const geoId = useCamStore(s => s.viewer.selectedGeometryId)
  const { revert, changed, accept } = useKept(`${project.activeSetupId ?? ''}:${geoId ?? ''}`, true)
  // part configurations: Cancel also puts back the configuration this place uses
  const configuration = useConfigurationKept(`${project.activeSetupId ?? ''}:${geoId ?? ''}`)
  const found = linkOfSelection(project, geoId)
  if (!found) return null
  const { setup, link, geo } = found
  const pattern = link.pattern
  const copies = linkQuantity(link)
  const patch = (p: Parameters<typeof updatePartLink>[2]) => updatePartLink(setup.id, link.id, p)
  // where it sits: the link and the part's row together (placeLinkedPart), as a drag does
  const place = (pose: Parameters<typeof placeLinkedPart>[2]) => placeLinkedPart(setup.id, link.id, pose)
  // A-15: where the part is drawn; a Design part sits at its own placement plus this offset
  const shown = shownLinkPose(project, link)
  const pos = shown.position
  const stockFacts = setupStockFacts(project, setup)
  const stockKind = stockFacts.kind
  const stockName = stockFacts.name ?? ''
  const stockChoices = importStockChoices(project, setup.id)
  // Design parts D3: a 2D part has no height of its own; it sits at the stock's top, its bottom
  // or a height, in place of a Z.
  const flat = isFlatLink(project, link)
  const anchor = zAnchorOf(link)
  const allSetups = project.setups
  const linked = (sid: string) => {
    const s = allSetups.find(x => x.id === sid)
    return s ? partLinksOf(project, s).find(l => l.partId === link.partId) : undefined
  }
  const short = (name: string) => name.split(/\s*·\s*/)[0]
  // the section's summary tells where the part sits (spec 6.4), not only its flip: "X 0 · Y 0 · Top"
  const at = (v: number) => units.format('length', v, { precision: 2, withUnit: false, trim: true })
  const placedSummary = [
    `X ${at(pos.x)}`, `Y ${at(pos.y)}`,
    flat ? (anchor.at === 'stock-top' ? w('sitsStockTop') : anchor.at === 'stock-bottom' ? w('sitsStockBottom') : `Z ${at(anchor.heightMm ?? 0)}`) : `Z ${at(pos.z)}`,
    ...(link.turn === 'x' ? [w('turnX')] : link.turn === 'y' ? [w('turnY')] : []),
  ].join(' · ')
  return (
    <Frame
      title={geo.name} icon="link-part" tag={short(setup.name)} testId="link-card" w={w} // a configuration change is not in the kept project, so this card keeps Cancel and OK
      changed={changed || configuration.changed} onDone={accept} onCancel={() => { revert(); configuration.revert() }}
      ghost={{ label: w('removeFromSetup'), onPress: () => { deselect(); unlinkPart(setup.id, link.id) } }}
    >
      <LinkConfigurationSection setupId={setup.id} link={link} />
      <NestContextSection />
      <PropRow label={words('fieldSize')}>
        <span data-testid="link-card-size" className="ui2-readout">
          {(['x', 'y', 'z'] as const).map(a => units.formatLength(geo.boundingBox.size[a], { withUnit: false, trim: true })).join(' x ')} {units.unitLabel('length')}
        </span>
      </PropRow>
      <Section caption={w('secPlacedInSetup', { setup: short(setup.name) })} defaultOpen testId="link-card-placed"
        summary={placedSummary}>
        {(flat ? ['x', 'y'] as const : ['x', 'y', 'z'] as const).map(a => (
          <PropRow key={a} label={a.toUpperCase()}>
            <NumberField testId={`link-card-pos-${a}`} ariaLabel={`${w('secPlacedInSetup', { setup: short(setup.name) })} ${a.toUpperCase()}`} quantity="length" precision={2} value={pos[a]}
              onChange={v => { if (v !== null) place({ position: { ...pos, [a]: v }, rotation: { ...shown.rotation } }) }} />
          </PropRow>
        ))}
        {flat && (
          <PropRow label={w('fieldSitsAt')}>
            <Segmented<PartZAnchor['at']>
              testId="link-card-sits-at" ariaLabel={w('fieldSitsAt')} value={anchor.at}
              options={[{ value: 'stock-top', label: w('sitsStockTop') }, { value: 'height', label: w('sitsHeight') }, { value: 'stock-bottom', label: w('sitsStockBottom') }]}
              onChange={at => patch({ zAnchor: at === 'height' ? { at, heightMm: anchor.heightMm ?? 0 } : { at } })}
            />
          </PropRow>
        )}
        {flat && anchor.at === 'height' && (
          <PropRow label={w('fieldHeight')}>
            <NumberField testId="link-card-height" ariaLabel={w('fieldHeight')} quantity="length" precision={2} value={anchor.heightMm ?? 0}
              onChange={v => { if (v !== null) patch({ zAnchor: { at: 'height', heightMm: v } }) }} />
          </PropRow>
        )}
        {/* review A-16: a typed turn about Z, with quarter-turn buttons (Rotate was a handle only) */}
        <PropRow label={w('fieldTurn')}>
          <span className="ui2-turn-row">
          <NumberField testId="link-card-turn-z" ariaLabel={w('fieldTurn')} quantity="angle" precision={1} value={shown.rotation.z}
            onChange={v => { if (v !== null) place({ position: { ...pos }, rotation: { ...shown.rotation, z: quarterTurn(v, 0) } }) }} />
          <Button kind="momentary" form="small" label="−90°" hint={w('hintTurnMinus90')} testId="link-card-turn-minus"
            onPress={() => place({ position: { ...pos }, rotation: { ...shown.rotation, z: quarterTurn(shown.rotation.z, -90) } })} />
          <Button kind="momentary" form="small" label="+90°" hint={w('hintTurnPlus90')} testId="link-card-turn-plus"
            onPress={() => place({ position: { ...pos }, rotation: { ...shown.rotation, z: quarterTurn(shown.rotation.z, 90) } })} />
          </span>
        </PropRow>
        <PropRow label={w('fieldWhichWayUp')}>
          <Segmented<PartTurn>
            testId="link-card-turn" ariaLabel={w('fieldWhichWayUp')} value={link.turn}
            options={[{ value: 'none', label: w('turnNone') }, { value: 'x', label: w('turnX') }, { value: 'y', label: w('turnY') }]}
            onChange={turn => patch({ turn })}
          />
        </PropRow>
      </Section>
      {/* Owner 11-05: the stock this part is cut from, beside its own controls (proximity rule): which
          stock (another setup's, or a new one with its own setup, item 4) and Auto or Fixed (2c, the
          part keeps its X/Y/Z). The words for what each does are in the hovers. */}
      {stockKind !== 'none' && (
        <Section caption={w('secStock')} summary={`${stockName} · ${w(stockKind === 'fixed' ? 'stockFixed' : 'stockAuto')}`} defaultOpen testId="link-card-stock">
          <PropRow label={w('secStock')}>
            <Select
              testId="link-card-stock-pick" ariaLabel={w('secStock')} value={setup.id}
              options={[...stockChoices.map(o => ({ value: o.setupId, label: `${o.stockName} · ${short(o.setupName)}` })), { value: NEW_STOCK, label: words('importWhereNew') }]}
              onChange={v => { if (v !== setup.id) movePartToStock(setup.id, { partId: link.partId, partKind: link.partKind }, v) }}
            />
          </PropRow>
          <PropRow label={w('stockKind')}>
            <Segmented<'auto' | 'fixed' | 'part'>
              testId="link-card-stock-kind" ariaLabel={w('stockKind')} value={stockKind}
              options={[
                { value: 'auto', label: w('stockAuto'), hint: w('hintStockAuto'), testId: 'link-card-stock-kind-auto' },
                { value: 'fixed', label: w('stockFixed'), hint: w('hintStockFixed'), testId: 'link-card-stock-kind-fixed' },
                { value: 'part', label: words('stockSourcePart'), hint: words('hintStockFromPartCommand'), testId: 'link-card-stock-kind-part' },
              ]}
              onChange={kind => {
                if (kind === 'part') setupIntent.openFromPart()
                else setSetupStockKind(setup.id, kind, { auto: n => w('stockNewAuto', { n }), fixed: n => w('stockNewFixed', { n }) })
              }}
            />
          </PropRow>
        </Section>
      )}
      <Section caption={w('secCopies')} summary={copies > 1 ? w('summaryCopies', { n: copies }) : w('summaryOne')} defaultOpen testId="link-card-copies">
        <PropRow label={w('fieldColumns')}>
          <NumberField testId="link-card-columns" ariaLabel={w('fieldColumns')} quantity="count" min={1} value={pattern?.columns ?? 1}
            onChange={v => { if (v !== null) patch({ pattern: gridOf(pattern, { columns: Math.max(1, Math.round(v)) }) }) }} />
        </PropRow>
        <PropRow label={w('fieldRows')}>
          <NumberField testId="link-card-rows" ariaLabel={w('fieldRows')} quantity="count" min={1} value={pattern?.rows ?? 1}
            onChange={v => { if (v !== null) patch({ pattern: gridOf(pattern, { rows: Math.max(1, Math.round(v)) }) }) }} />
        </PropRow>
        {pattern && (
          <>
            <PropRow label={w('fieldPitchX')}>
              <NumberField testId="link-card-pitch-x" ariaLabel={w('fieldPitchX')} quantity="length" min={0} value={pattern.pitchXMm} onChange={v => { if (v !== null) patch({ pattern: gridOf(pattern, { pitchXMm: v }) }) }} />
            </PropRow>
            <PropRow label={w('fieldPitchY')}>
              <NumberField testId="link-card-pitch-y" ariaLabel={w('fieldPitchY')} quantity="length" min={0} value={pattern.pitchYMm} onChange={v => { if (v !== null) patch({ pattern: gridOf(pattern, { pitchYMm: v }) }) }} />
            </PropRow>
          </>
        )}
      </Section>
      <Section caption={w('secUsedBy')} summary={allSetups.filter(s => linked(s.id)).map(s => short(s.name)).join(' · ')} defaultOpen testId="link-card-used-by">
        <div className="ui2-objcard-checks">
          {allSetups.map(s => {
            const l = linked(s.id)
            return (
              <Toggle key={s.id} testId={`link-card-used-${s.id}`} ariaLabel={s.name} label={short(s.name)} on={l !== undefined}
                onChange={on => { if (on) linkPartToSetup(s.id, { partId: link.partId, partKind: link.partKind }); else if (l) unlinkPart(s.id, l.id) }} />
            )
          })}
        </div>
      </Section>
      <Section caption={w('secSource')} defaultOpen testId="link-card-source">
        <PropRow label={w('fieldPart')}><span className="ui2-readout ui2-objcard-mono">{geo.name}</span></PropRow>
        {geo.filename && <PropRow label={w('fieldFile')}><span className="ui2-readout ui2-objcard-file">{geo.filename}</span></PropRow>}
      </Section>
    </Frame>
  )
}

/** A grid with one field changed; a 1 x 1 grid is no grid. */
function gridOf(p: { columns: number; rows: number; pitchXMm: number; pitchYMm: number } | undefined, change: Partial<{ columns: number; rows: number; pitchXMm: number; pitchYMm: number }>) {
  const next = { columns: 1, rows: 1, pitchXMm: 0, pitchYMm: 0, ...p, ...change }
  return next.columns === 1 && next.rows === 1 ? null : next
}

/** The active setup's link to the selected part, when the selection is a part that setup links. */
export function linkOfSelection(project: Project, geoId: string | null) {
  if (geoId === null || project.activeSetupId === null) return null
  const setup = project.setups.find(s => s.id === project.activeSetupId)
  const geo = project.geometry.find(g => g.id === geoId)
  if (!setup || !geo || geo.workholding === true) return null
  // Design parts D3: a Design part (2D or 3D) is linked by its model item; a body or outline row
  // of it selects that link. A body row of the project's first 3D part carries no item id; it
  // belongs to that part all the same, as the setup tree says.
  const item = geo.modelItemId ?? resolveOwningModelItemId(geo)
  const link = partLinksOf(project, setup).find(l => l.partKind === 'geometry'
    ? l.partId === geoId
    : item !== undefined && l.partId === item)
  return link ? { setup, link, geo } : null
}

/** The bed card shows while a bed is picked and nothing else is selected. */
export function bedPicked(): boolean {
  return objectPick.bed() !== null
}

/** Picked gear of one role, for the card registration. */
export function gearPicked(s: { project: Project; viewer: { selectedGeometryId: string | null } }, role: 'table' | 'hold-down'): boolean {
  return pickedGear(s.project, s.viewer.selectedGeometryId, role) !== null
}

