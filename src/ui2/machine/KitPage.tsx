// UI M3 lane C1: the Machine window's "On the table" page, the machine kit: the gear that stays on
// this machine's table (a fixture plate, the usual vise in its usual spot), saved with the machine
// and placed on every new bed. The centre pane lists the kit (name, kind, what it is mated to,
// where it sits) with an Add from the Shop library row; the card on the right edits the picked
// item. Every edit goes into the definition draft, so Revert and Save work as on every other page.
import { useState } from 'react'
import { useText } from '../../i18n'
import { Button, Card, NumberField, Pill, PropRow, Section, Segmented, Select, TextField, Toggle } from '../../components/kit'
import type { MachineDefinitionPanelState } from '../../components/machine/definition/useMachineDefinitionPanel'
import { units } from '../../lib/units'
import { tableLayoutOf, type TableLayout } from '../../lib/workholding/tableMates'
import type { TableMate, TableMateTarget } from '../../types/beds'
import type { MachineKitItem } from '../../types/machineKit'
import { isKitKind, kitItemFor, kitItemGear } from '../shop-library/kit'
import { useShopLibrary, type ShopItem } from '../shop-library/library'
import { jointTravel } from '../shop-library/shape'
import { openShopLibrary } from '../shop-library/windowState'
import { SaveActions } from './DefinitionPage'
import { KitTableDrawing } from './KitTableDrawing'
import { Pane } from './Pane'
import './kit.css'

type Panel = MachineDefinitionPanelState
type Words = ReturnType<typeof useText<'ui2-shop-library.m3c1'>>
type Corner = Extract<TableMateTarget, { kind: 'table-corner' }>['corner']
const CORNERS: readonly Corner[] = ['x-min-y-min', 'x-max-y-min', 'x-min-y-max', 'x-max-y-max']

const len = (mm: number) => units.formatLength(mm, { precision: 1, trim: true })

/** What a kit item is mated to, in words. */
function mateText(mate: TableMate, t: Words): string {
  const m = mate.target
  switch (m.kind) {
    case 'grid-hole': return t('mate_grid_hole', { hole: m.hole })
    case 't-slot': return t('mate_t_slot', { slot: m.slot + 1, along: len(m.alongMm) })
    case 'table-corner': return t('mate_table_corner')
    case 'typed': return t('mate_typed')
  }
}

/** A mate of another kind, keeping what can carry over. */
function mateOfKind(kind: TableMateTarget['kind'], mate: TableMate): TableMate {
  const target: TableMateTarget = kind === 'grid-hole' ? { kind, hole: 'A1' }
    : kind === 't-slot' ? { kind, slot: 0, alongMm: 0 }
      : kind === 'table-corner' ? { kind, corner: 'x-min-y-min' }
        : { kind: 'typed' }
  return { ...mate, target }
}

export function KitPage({ panel }: { panel: Panel }) {
  const t = useText('ui2-shop-library.m3c1')
  const { draft, editDraft } = panel
  const kit = draft.kit ?? []
  const { items } = useShopLibrary()
  const choices = items.filter(isKitKind)
  const [picked, setPicked] = useState<string | null>(null)
  const [adding, setAdding] = useState('')
  const selected = kit.find(k => k.id === picked) ?? kit[0]
  const writeKit = (next: MachineKitItem[]) => editDraft(m => ({ ...m, kit: next }))
  const patch = (id: string, change: Partial<MachineKitItem>) => writeKit(kit.map(k => (k.id === id ? { ...k, ...change } : k)))
  const add = () => {
    const item = choices.find(i => i.id === adding)
    if (!item) return
    const next = kitItemFor(item)
    writeKit([...kit, next])
    setPicked(next.id)
    setAdding('')
  }
  const shopOf = (k: MachineKitItem) => kitItemGear(k, items)
  const table = tableLayoutOf(draft)
  return (
    <>
      <Pane
        testId="machine-pane-kit"
        className="ui2-machine-center"
        title={t('navKit')}
        caption={t('kitCaption')}
        end={<SaveActions panel={panel} />}
      >
        <div className="ui2-machine-definition" data-testid="machine-kit" data-machine-id={draft.id}>
          <div className="ui2-machine-drawing">
            <KitTableDrawing
              layout={table} kit={kit} shopOf={shopOf} picked={selected?.id}
              label={t('tableLabel', { x: len(table.max.x - table.min.x), y: len(table.max.y - table.min.y) })}
            />
          </div>
          {kit.length === 0 ? <p className="ui2-machine-note" data-testid="machine-kit-empty" data-tooltip={t('kitEmpty')}>{t('kitEmptyShort')}</p> : (
            <table className="ui2-axis-table" data-testid="machine-kit-table">
              <thead>
                <tr><th>{t('colName')}</th><th>{t('colKind')}</th><th>{t('colMate')}</th><th>{t('colAt')}</th><th>{t('colTurn')}</th></tr>
              </thead>
              <tbody>
                {kit.map(k => {
                  const shop = shopOf(k)
                  return (
                    <tr key={k.id} data-testid={`machine-kit-row-${k.id}`} aria-selected={k.id === selected?.id} data-axis-enabled="" onClick={() => setPicked(k.id)}>
                      <td>
                        <button type="button" className="ui2-axis-pick" data-testid={`machine-kit-pick-${k.id}`} aria-pressed={k.id === selected?.id} onClick={e => { e.stopPropagation(); setPicked(k.id) }}>{k.name}</button>
                        {!shop && <span className="ui2-axis-tag"><Pill tone="warn" label={t('notInLibrary')} testId={`machine-kit-missing-${k.id}`} /></span>}
                      </td>
                      <td>{shop ? t(`one_${shop.kind}`) : ''}</td>
                      <td data-testid={`machine-kit-mate-${k.id}`}>{mateText(k.mate, t)}</td>
                      <td className="ui2-axis-mono">{t('atValue', { x: len(k.pose.position.x), y: len(k.pose.position.y) })}</td>
                      <td className="ui2-axis-mono">{units.formatAngle(k.pose.rotation.z)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
          <div className="ui2-machine-bar" data-testid="machine-kit-add">
            <Select
              testId="machine-kit-add-choice" ariaLabel={t('kitAddLabel')} value={adding}
              options={[{ value: '', label: t('kitAddPick') }, ...choices.map(i => ({ value: i.id, label: `${i.name} · ${t(`one_${i.kind}`)}` }))]}
              onChange={setAdding}
            />
            <Button kind="momentary" testId="machine-kit-add-button" label={t('kitAdd')} onPress={add} />
            <Button kind="momentary" emphasis="ghost" testId="machine-kit-open-library" label={t('kitOpenLibrary')} onPress={() => openShopLibrary()} />
          </div>
        </div>
      </Pane>
      {selected && (
        <KitItemCard
          key={selected.id} panel={panel} item={selected} shop={shopOf(selected)} table={table} t={t}
          patch={change => patch(selected.id, change)}
          remove={() => { writeKit(kit.filter(k => k.id !== selected.id)); setPicked(null) }}
        />
      )}
    </>
  )
}

interface KitItemCardProps {
  readonly panel: Panel
  readonly item: MachineKitItem
  readonly shop: ShopItem | undefined
  readonly table: TableLayout
  readonly t: Words
  patch(change: Partial<MachineKitItem>): void
  remove(): void
}

/** The picked kit item: name, what it is mated to, where it sits, its opening. */
function KitItemCard({ panel, item, shop, table, t, patch, remove }: KitItemCardProps) {
  const { dirty, save, revert } = panel
  const m = item.mate.target
  const setMate = (mate: TableMate) => patch({ mate })
  const at = item.pose.position
  const setAt = (axis: 'x' | 'y' | 'z', v: number | null) => {
    if (v !== null) patch({ pose: { ...item.pose, position: { ...at, [axis]: v } } })
  }
  const travel = shop ? jointTravel(shop.file) : null
  const opening = travel ? item.jointValuesMm?.[travel.componentId] ?? shop?.file.placedAt?.jointValuesMm[travel.componentId] ?? null : null
  return (
    <div className="ui2-machine-axiscard ui2-machine-kit-card">
      <Card
        testId="machine-kit-card"
        title={item.name}
        footer={{
          ghost: { label: t('removeFromKit'), onPress: remove },
          cancel: { label: t('revert'), onPress: () => { if (dirty) revert() } },
          primary: { label: t('applyChanges'), onPress: () => { void save() } },
        }}
      >
        <Section caption={t('nameLabel')} summary={item.name} testId="machine-kit-name-section">
          <TextField testId="machine-kit-name" ariaLabel={t('nameLabel')} value={item.name} onChange={name => patch({ name })} />
        </Section>
        <Section caption={t('secMate')} summary={mateText(item.mate, t)} testId="machine-kit-mate">
          <Segmented
            testId="machine-kit-mate-kind" ariaLabel={t('mateKind')} value={m.kind}
            options={[
              { value: 'grid-hole', label: t('mateGrid') }, { value: 't-slot', label: t('mateSlot') },
              { value: 'table-corner', label: t('mateCorner') }, { value: 'typed', label: t('mateTyped') },
            ]}
            onChange={kind => setMate(mateOfKind(kind, item.mate))}
          />
          {m.kind === 'grid-hole' && (
            <PropRow label={t('holeLabel')}>
              <TextField testId="machine-kit-hole" ariaLabel={t('holeLabel')} mono value={m.hole} onChange={hole => setMate({ ...item.mate, target: { ...m, hole } })} />
            </PropRow>
          )}
          {m.kind === 't-slot' && (
            <>
              <PropRow label={t('slotLabel')}>
                <NumberField testId="machine-kit-slot" ariaLabel={t('slotLabel')} quantity="count" precision={0} min={1} max={table.slots.length} value={m.slot + 1} onChange={v => { if (v !== null) setMate({ ...item.mate, target: { ...m, slot: Math.round(v) - 1 } }) }} />
              </PropRow>
              <PropRow label={t('alongLabel')}>
                <NumberField testId="machine-kit-along" ariaLabel={t('alongLabel')} quantity="length" value={m.alongMm} onChange={v => { if (v !== null) setMate({ ...item.mate, target: { ...m, alongMm: v } }) }} />
              </PropRow>
            </>
          )}
          {m.kind === 'table-corner' && (
            <PropRow label={t('cornerLabel')}>
              <Select
                testId="machine-kit-corner" ariaLabel={t('cornerLabel')} value={m.corner}
                options={CORNERS.map(c => ({ value: c, label: t(`corner_${c.replaceAll('-', '_') as 'x_min_y_min'}`) }))}
                onChange={corner => setMate({ ...item.mate, target: { kind: 'table-corner', corner } })}
              />
            </PropRow>
          )}
          <Toggle testId="machine-kit-locked" ariaLabel={t('locked')} label={t('locked')} on={item.mate.locked} onChange={locked => setMate({ ...item.mate, locked })} />
        </Section>
        <Section caption={t('secPlace')} summary={t('atValue', { x: len(at.x), y: len(at.y) })} testId="machine-kit-place">
          {(['x', 'y', 'z'] as const).map(axis => (
            <PropRow key={axis} label={t(axis === 'x' ? 'posX' : axis === 'y' ? 'posY' : 'posZ')}>
              <NumberField testId={`machine-kit-${axis}`} ariaLabel={t(axis === 'x' ? 'posX' : axis === 'y' ? 'posY' : 'posZ')} quantity="length" value={at[axis]} onChange={v => setAt(axis, v)} />
            </PropRow>
          ))}
          <PropRow label={t('turnZ')}>
            <NumberField
              testId="machine-kit-turn" ariaLabel={t('turnZ')} quantity="angle" value={item.pose.rotation.z}
              onChange={v => { if (v !== null) patch({ pose: { ...item.pose, rotation: { ...item.pose.rotation, z: v } } }) }}
            />
          </PropRow>
          {travel && (
            <PropRow label={t('opening')}>
              <NumberField
                testId="machine-kit-opening" ariaLabel={t('opening')} quantity="length" min={travel.min} max={travel.max} value={opening}
                onChange={v => { if (v !== null) patch({ jointValuesMm: { ...(item.jointValuesMm ?? {}), [travel.componentId]: v } }) }}
              />
            </PropRow>
          )}
        </Section>
      </Card>
    </div>
  )
}
