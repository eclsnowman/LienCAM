// UI M3 lane C1: the Shop library as one full-screen kit Window, laid out like the Tool library
// (M1 w2-tool-library): the Browser card on the left lists the vises, clamps and fixtures you own,
// grouped by kind with kind chips, and under them what this project has placed, each with Save to
// library; the centre draws the entry shown (top and front views) with its size and travel; the
// Item card on the right names it and holds what can be done with it. The footer carries Import…
// and Export…, Close and the one primary action, Add to project.
import { useCamStore } from '../../store'
import { markWorkholding } from '../../store/slices/setup'
import { enterWorkspace } from '../shell/workspaces'
import { closeShopLibrary } from './windowState'
import { useRef, type KeyboardEvent } from 'react'
import { Button, Card, Confirm, PropRow, Section, TextField, Tooltip, Window } from '../../components/kit'
import { openHelpTopic } from '../../help/helpOpen'
import { useText } from '../../i18n'
import { units } from '../../lib/units'
import { ItemDrawing } from './ItemDrawing'
import { SHOP_ITEM_KINDS, type ShopItem } from './library'
import { useShopLibraryWindow, type ShopLibraryVm } from './useShopLibraryWindow'
import './shopLibrary.css'

type Words = ReturnType<typeof useText<'ui2-shop-library.m3c1'>>

const len = (mm: number) => units.formatLength(mm, { precision: 1, trim: true })
const bare = (mm: number) => units.formatLength(mm, { precision: 1, trim: true, withUnit: false })

/** Up and Down move between the rows of the list. */
function rowKeys(e: KeyboardEvent<HTMLElement>) {
  const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
  if (!step) return
  e.preventDefault()
  const rows = [...(e.currentTarget.closest('.sl-rows')?.querySelectorAll<HTMLElement>('.sl-row') ?? [])]
  rows[rows.indexOf(e.currentTarget) + step]?.focus()
}

function itemSubline(item: ShopItem, t: Words): string {
  const parts = item.file.definition.components.length
  return `${t(`one_${item.kind}`)} · ${t('rParts')} ${parts}`
}

function KindGlyph({ kind }: { kind: ShopItem['kind'] }) {
  return (
    <svg className="sl-glyph" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" data-kind={kind}>
      {kind === 'vise' && <><rect x="2" y="11" width="16" height="5" /><rect x="3" y="6" width="4" height="5" /><rect x="12" y="6" width="4" height="5" className="sl-glyph-acc" /></>}
      {kind === 'clamp' && <><path d="M3 8H15V11H6V15H3Z" /><rect x="9" y="4" width="2" height="12" className="sl-glyph-acc" /></>}
      {kind === 'fixture' && <><rect x="2" y="6" width="16" height="10" /><circle cx="6" cy="11" r="1.4" className="sl-glyph-acc" /><circle cx="14" cy="11" r="1.4" className="sl-glyph-acc" /></>}
    </svg>
  )
}

/** A Card ⋯ menu entry. */
function MenuItem({ id, label, onPress }: { id: string; label: string; onPress(): void }) {
  return <button type="button" role="menuitem" className="sl-menuitem kit-menuitem" data-testid={`sl-menu-${id}`} onClick={onPress}>{label}</button>
}

/** A header icon button: its label is its name and its tooltip. */
function ImportButton({ label, onPress }: { label: string; onPress(): void }) {
  return (
    <Tooltip text={label}>
      <button type="button" className="sl-iconbtn" data-testid="sl-import" aria-label={label} onClick={onPress}>
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 2.5V13.5M2.5 8H13.5" /></svg>
      </button>
    </Tooltip>
  )
}

function BrowserCard({ vm, t, importClick }: { vm: ShopLibraryVm; t: Words; importClick(): void }) {
  const setup = useText('ui2-setup.m3b8')
  const selected = useCamStore(s => s.project.geometry.find(g => g.id === s.viewer.selectedGeometryId))

  const menu = (
    <>
      <MenuItem id="import" label={t('importButton')} onPress={importClick} />
      {vm.projectRows.map(r => (
        <MenuItem key={r.instanceId} id={`save-${r.instanceId}`} label={t('saveToLibrary', { name: r.definition.name })} onPress={() => { void vm.saveFromProject(r.instanceId) }} />
      ))}
    </>
  )
  return (
    <Card
      testId="sl-browser" title={t('browser')} menu={menu} menuLabel={t('libraryActions')}
      headerTools={<ImportButton label={t('importButton')} onPress={importClick} />}
    >
      <div className="sl-browser-body">
        <div className="sl-chips" role="group" aria-label={t('kindsLabel')}>
          {(['all', ...SHOP_ITEM_KINDS] as const).map(k => (
            <button key={k} type="button" className="sl-chip" data-testid={`sl-chip-${k}`} aria-pressed={vm.focus === k} onClick={() => vm.setFocus(k)}>
              {k === 'all' ? t('chipAll') : t(`kind_${k}`)}
            </button>
          ))}
        </div>
        <div className="sl-rows" role="tree" aria-label={t('browser')}>
          {vm.groups.map(g => (
            <div key={g.kind} role="group" aria-label={t(`kind_${g.kind}`)}>
              <p className="sl-grph" data-testid={`sl-group-${g.kind}`}><span>{t(`kind_${g.kind}`)}</span><span>{g.items.length}</span></p>
              {g.items.map(item => {
                const on = vm.selected?.id === item.id
                return (
                  <button
                    key={item.id} type="button" role="treeitem" className="sl-row" data-testid={`sl-item-${item.id}`} aria-selected={on}
                    tabIndex={on ? 0 : -1} onClick={() => vm.select(item)} onKeyDown={rowKeys}
                  >
                    <KindGlyph kind={item.kind} />
                    <span className="sl-row-text">
                      <span className="sl-row-name">{item.name}</span>
                      <span className="sl-row-sub">{itemSubline(item, t)}</span>
                    </span>
                  </button>
                )
              })}
            </div>
          ))}
          {vm.groups.length === 0 && vm.place !== null
            ? <p className="sl-hint" data-testid="sl-empty">{vm.place.empty}</p>
            : vm.items.length === 0 && <p className="sl-hint" data-testid="sl-empty">{t('empty')}</p>}
          {vm.groups.length === 0 && vm.place?.kind === 'clamp' && (
            <Button kind="momentary" form="small" icon="pin" testId="sl-clamp-from-body"
              label={selected ? setup('actMarkHolding') : setup('clampChooseBody')}
              hint={setup('libraryNoClamps')}
              onPress={() => {
                closeShopLibrary()
                enterWorkspace('setup')
                if (selected) {
                  if (!selected.workholding) markWorkholding(selected.id, true)
                  useCamStore.getState().setActivePanel('properties')
                }
              }} />
          )}
        </div>
        {vm.said && <p className="sl-feedback" role="status" data-testid="sl-feedback" data-tone={vm.said.tone}>{vm.said.text}</p>}
      </div>
    </Card>
  )
}

function Centre({ vm, t }: { vm: ShopLibraryVm; t: Words }) {
  const item = vm.selected
  if (!item) return <Card testId="sl-centre" title={t('itemCard')}><div className="sl-emptycard"><p>{t('nothingSelected')}</p></div></Card>
  const box = vm.box
  const open = vm.travel ? item.file.placedAt?.jointValuesMm[vm.travel.componentId] : undefined
  return (
    <Card
      testId="sl-centre" title={item.name} tag={{ tone: 'neutral', label: t(`one_${item.kind}`) }}
      status={vm.usedHere ? { tone: 'ok', label: t('usedYes') } : undefined}
    >
      <div className="sl-centre-body">
        {box ? <ItemDrawing pieces={vm.pieces} box={box} label={t('drawingLabel', { name: item.name })} words={{ top: t('viewTop'), front: t('viewFront') }} /> : <div className="sl-drawing" />}
        <div className="sl-readout" data-testid="sl-readout">
          <p className="sl-subhead">{t('secFacts')}</p>
          {box && (
            <PropRow label={t('rSize')}>
              <span className="sl-value" data-testid="sl-size">{t('sizeValue', { x: bare(box.max.x - box.min.x), y: bare(box.max.y - box.min.y), z: len(box.max.z - box.min.z) })}</span>
            </PropRow>
          )}
          <PropRow label={t('rKind')}><span className="sl-value">{t(`one_${item.kind}`)}</span></PropRow>
          <PropRow label={t('rParts')}><span className="sl-value">{item.file.definition.components.length}</span></PropRow>
          {vm.travel && <PropRow label={t('rTravel')}><span className="sl-value" data-testid="sl-travel">{t('travelValue', { min: bare(vm.travel.min), max: len(vm.travel.max) })}</span></PropRow>}
          {open !== undefined && <PropRow label={t('rOpen')}><span className="sl-value">{len(open)}</span></PropRow>}
          <PropRow label={t('rUsed')}><span className="sl-value" data-testid="sl-used">{vm.usedHere ? t('usedYes') : t('usedNo')}</span></PropRow>
        </div>
      </div>
    </Card>
  )
}

const KIND_ICON = { vise: 'vise', clamp: 'clamps', fixture: 'fixture' } as const

function ItemCard({ vm, t }: { vm: ShopLibraryVm; t: Words }) {
  const item = vm.selected
  if (!item) return <Card testId="sl-item" title={t('itemCard')}><div className="sl-emptycard" /></Card>
  const menu = (
    <>
      {vm.canKit && <MenuItem id="add-kit" label={t('addToKit')} onPress={vm.addToKit} />}
      <MenuItem id="export" label={t('exportItem')} onPress={vm.exportSelected} />
      <MenuItem id="remove" label={t('removeItem')} onPress={vm.askRemove} />
    </>
  )
  const parts = item.file.definition.components
  return (
    <Card testId="sl-item" title={t(`one_${item.kind}`)} icon={KIND_ICON[item.kind]} menu={menu} menuLabel={t('itemMenu', { name: item.name })}>
      <Section caption={t('secGeneral')} testId="sl-general">
        <PropRow label={t('nameLabel')}>
          <TextField key={item.id} testId="sl-name" ariaLabel={t('nameLabel')} value={item.name} onChange={vm.rename} />
        </PropRow>
        <PropRow label={t('rKind')}><span className="sl-value" data-testid="sl-kind">{t(`one_${item.kind}`)}</span></PropRow>
      </Section>
      <Section caption={t('secParts')} summary={String(parts.length)} testId="sl-parts">
        {parts.map(c => (
          <PropRow key={c.id} label={c.name || c.id}>
            <span className="sl-value">{c.joint ? t('movingTag') : t('fixedTag')}</span>
          </PropRow>
        ))}
      </Section>
      {vm.canKit && (
        <Section caption={t('secKit')} summary={vm.machine.name} testId="sl-kit">
          <p className="sl-note">{t('kitNote', { machine: vm.machine.name })}</p>
          <Button kind="momentary" form="small" testId="sl-add-kit" label={t('addToKit')} onPress={vm.addToKit} />
        </Section>
      )}
    </Card>
  )
}

export function ShopLibraryWindow() {
  const t = useText('ui2-shop-library.m3c1')
  const vm = useShopLibraryWindow()
  const fileInput = useRef<HTMLInputElement>(null)
  if (!vm.isOpen) return null
  const name = vm.selected?.name ?? ''
  return (
    <>
      <Window
        open size="full" icon="vise" testId="shop-library-window" title={t('windowTitle')} closeLabel={t('closeWindow')} onClose={vm.close}
        help={{ label: t('help'), onPress: () => openHelpTopic('workholding') }}
        footer={{
          ghost: { label: t('importButton'), onPress: () => fileInput.current?.click() },
          ghost2: vm.selected ? { label: t('exportItem'), onPress: vm.exportSelected } : undefined,
          cancel: { label: t('close'), onPress: vm.close },
          primary: vm.selected ? { label: vm.place !== null && vm.selected.kind === vm.place.kind ? vm.place.label : t('addToProject'), onPress: () => { void vm.addToProject() } } : undefined,
        }}
      >
        <div className="sl-body" data-kinds={SHOP_ITEM_KINDS.join(' ')}>
          <BrowserCard vm={vm} t={t} importClick={() => fileInput.current?.click()} />
          <Centre vm={vm} t={t} />
          <ItemCard vm={vm} t={t} />
        </div>
        <input
          ref={fileInput} type="file" accept=".json,application/json" hidden data-testid="sl-import-input" tabIndex={-1}
          onChange={e => { const file = e.target.files?.[0]; if (file) void vm.importFile(file); e.target.value = '' }}
        />
      </Window>
      <Confirm
        open={vm.removing} testId="sl-remove-confirm" danger
        title={t('removeTitle')} sentence={t('removeSentence', { name })}
        actionLabel={t('removeAction', { name })} cancelLabel={t('cancel')}
        onConfirm={vm.confirmRemove} onCancel={vm.keep}
      />
    </>
  )
}
