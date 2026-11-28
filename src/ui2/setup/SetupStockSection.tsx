import { StockShapeFields } from './StockShapeFields'
// W3 (workflow plan decision 3): the setup card's Stock section, the one place a stock is edited.
// Auto | Fixed picks the kind (a setup with none gets one here); Auto shows its margins, Fixed its
// size, place, lock and Move; then the parts in the stock, each with a trash can that takes it out. A stock
// another setup also cuts says so plainly, since an edit here changes it for both.
import { Button, NumberField, PropRow, Section, Segmented, TextField, Toggle, type OneOpenSection } from '../../components/kit'
import { useText } from '../../i18n'
import { geometryDisplayName } from '../../lib/operatorLabels'
import { useCamStore } from '../../store'
import type { Setup } from '../../types'
import { alignPartInSetupStock, removeSetupStock, setPartInSetupStock, setSetupStockKind, setSetupStockOffsets, setSetupStockSide, setupStockFacts, type AlignSide } from './setupStock'
// eslint-disable-next-line liencam-ui/no-engine-import -- beta release lint (P4-7 dry run 11-26); tracked for a view-model hook after beta
import { AUTO_SIDE_KEYS } from '../../kernel/world/autoMargins'
import { setupIntent } from './intent'
import { stockGizmo, useStockGizmo } from './stockGizmo'

const AXES = ['x', 'y', 'z'] as const
const SIZE = { x: 'width', y: 'height', z: 'depth' } as const
const SIZE_WORD = { x: 'stockSizeX', y: 'stockSizeY', z: 'stockSizeZ' } as const
// P7-20: one margin per side (left -X, right +X, front -Y, back +Y) and the Align part buttons
const SIDE_WORD = { left: 'stockSideLeft', right: 'stockSideRight', front: 'stockSideFront', back: 'stockSideBack' } as const
const ALIGN: readonly { side: AlignSide; word: 'stockAlignLeft' | 'stockAlignRight' | 'stockAlignFront' | 'stockAlignBack' | 'stockAlignCentre' }[] = [
  { side: 'left', word: 'stockAlignLeft' }, { side: 'right', word: 'stockAlignRight' }, { side: 'front', word: 'stockAlignFront' },
  { side: 'back', word: 'stockAlignBack' }, { side: 'centre', word: 'stockAlignCentre' },
]

/** a linked part's name as the card shows it, with its turn when it has one ("Bracket · Over X") */
export type StockPartName = (geoId: string) => string | undefined

/** `section`: the open state when the card opens one section at a time (the Setup card); else open. */
export function SetupStockSection({ setup, partName, section }: { setup: Setup; partName?: StockPartName; section?: OneOpenSection }) {
  const w = useText('ui2-setup.m3b8')
  const t = useText('ui2-setup.wo3294')
  const tp = useText('cam-operations-new-operation')
  const project = useCamStore(s => s.project)
  useStockGizmo()
  const facts = setupStockFacts(project, setup)
  const store = useCamStore.getState()
  const names = { auto: (n: number) => w('stockNewAuto', { n }), fixed: (n: number) => w('stockNewFixed', { n }) }
  const kinds = [
    { kind: 'auto', icon: 'stock-auto', label: w('stockAuto'), hint: w('hintStockAuto') },
    { kind: 'fixed', icon: 'stock-fixed', label: w('stockFixed'), hint: w('hintStockFixed') },
    { kind: 'part', icon: 'stock-auto', label: t('stockSourcePart'), hint: t('hintStockFromPartCommand') },
  ] as const
  const offset = (key: 'top' | 'bottom', word: 'stockOffsetTop' | 'stockOffsetBottom', testId: string) => (
    <PropRow label={w(word)}>
      <NumberField
        testId={testId} ariaLabel={w(word)} quantity="length" min={0} value={facts.offsets?.[key] ?? 0}
        onChange={v => { if (v !== null) setSetupStockOffsets(setup.id, { [key]: v }) }}
      />
    </PropRow>
  )
  const fixed = facts.fixed
  const held = facts.kind === 'none' ? [] : facts.parts.filter(p => p.inStock).map(p => {
    const plain = geometryDisplayName(p.geo, project.modelItems, project.geometry)
    return { geo: p.geo, plain, name: partName?.(p.geo.id) ?? plain }
  })
  const gizmoOn = fixed !== undefined && stockGizmo.active() === fixed.id
  // a fixed stock a nest drives: the nest's re-pack overwrites its width and height (the old Stock card said so)
  const boundNest = fixed ? (project.nests ?? []).find(n => n.boundStockId === fixed.id) : undefined
  return (
    <Section caption={w('secStock')} summary={facts.name ?? w('noStock')} defaultOpen {...section} testId="setup-card-stock">
      {/* Owner 2026-11-08 C1: From part leads to the existing source picker in New setup. */}
      <Segmented
        testId="setup-stock-kind" ariaLabel={w('stockKind')} value={facts.kind}
        options={kinds.map(k => ({ value: k.kind, icon: k.icon, label: k.label, hint: k.hint, testId: `setup-stock-kind-${k.kind}` }))}
        onChange={kind => {
          if (kind === 'part') setupIntent.openFromPart()
          else if (kind !== 'none') setSetupStockKind(setup.id, kind, names)
        }}
      />
      {facts.sharedWith.length > 0 && (
        <p className="ui2-hint" data-testid="setup-stock-shared">{w('stockShared', { setups: facts.sharedWith.map(s => s.name).join(', ') })}</p>
      )}
      {facts.kind === 'none' && <p className="ui2-hint" data-testid="setup-card-stock-row">{w('noStock')}</p>}
      {(facts.auto || fixed) && (
        <PropRow label={w('stockNameField')}>
          <TextField
            testId="setup-stock-name" ariaLabel={w('stockNameField')} value={facts.name ?? ''}
            onChange={v => { if (fixed) store.updateFixedStock(fixed.id, { name: v }); else if (facts.auto) store.updateAutoStock(facts.auto.id, { name: v }) }}
          />
        </PropRow>
      )}
      {facts.kind === 'auto' && facts.flatOnly && facts.offsets && (
        <>
          <PropRow label={w('stockThickness')}>
            <NumberField
              testId="setup-stock-thickness" ariaLabel={w('stockThickness')} quantity="length" min={0.1}
              value={facts.offsets.top + facts.offsets.bottom}
              onChange={v => { if (v !== null && facts.offsets) setSetupStockOffsets(setup.id, { top: Math.max(0, v - facts.offsets.bottom) }) }}
            />
          </PropRow>
          <p className="ui2-hint" data-testid="setup-stock-thickness-hint">{w('hintStockThickness')}</p>
        </>
      )}
      {facts.kind === 'auto' && (
        <>
          {AUTO_SIDE_KEYS.map(side => (
            <PropRow key={`side-${side}`} label={w(SIDE_WORD[side])}>
              <NumberField
                testId={`setup-stock-offset-${side}`} ariaLabel={w(SIDE_WORD[side])} quantity="length" min={0} value={facts.offsets?.sides[side] ?? 0}
                onChange={v => { if (v !== null) setSetupStockSide(setup.id, side, v) }}
              />
            </PropRow>
          ))}
          {offset('top', 'stockOffsetTop', 'setup-stock-offset-top')}
          {offset('bottom', 'stockOffsetBottom', 'setup-stock-offset-bottom')}
        </>
      )}
      {fixed && (
        <>
          {boundNest && <p className="ui2-hint" data-testid="setup-stock-nest-binding" data-tooltip={tp('PropertiesPanel.Width_Height_are_nest_driven_by_and_regenerate_on', { p1: boundNest.name })}>{t('stockSetByNest', { name: boundNest.name })}</p>}
          <StockShapeFields stock={fixed} />
          {AXES.filter(a => !fixed.shape || (fixed.shape.kind === 'cylinder' && a === 'z')).map(a => (
            <PropRow key={`size-${a}`} label={w(SIZE_WORD[a])}>
              <NumberField
                testId={`setup-stock-size-${a}`} ariaLabel={w(SIZE_WORD[a])} quantity="length" min={1} value={fixed[SIZE[a]]}
                onChange={v => { if (v !== null) store.updateFixedStock(fixed.id, { [SIZE[a]]: v }) }}
              />
            </PropRow>
          ))}
          {AXES.map(a => (
            <PropRow key={`pos-${a}`} label={`${w('stockPlace')} ${a.toUpperCase()}`}>
              <NumberField
                testId={`setup-stock-position-${a}`} ariaLabel={`${w('stockPlace')} ${a.toUpperCase()}`} quantity="length" value={fixed.position[a]}
                availability={fixed.locked ? { ready: false, reason: 'ui2-setup.wo3294:reasonLocked', lock: true } : undefined}
                onChange={v => { if (v !== null) store.updateFixedStock(fixed.id, { position: { ...fixed.position, [a]: v } }) }}
              />
            </PropRow>
          ))}
          {held.length > 0 && (
            <PropRow label={w('stockAlign')}>
              <div className="ui2-setup-stock-align" role="group" aria-label={w('stockAlign')} data-testid="setup-stock-align">
                {ALIGN.map(a => (
                  <Button
                    key={a.side} kind="momentary" form="icon" emphasis="ghost" icon={`align-${a.side}`} label={w(a.word)} hint={w(a.word)}
                    testId={`setup-stock-align-${a.side}`}
                    availability={fixed.locked ? { ready: false, reason: 'ui2-setup.wo3294:reasonLocked', lock: true } : boundNest ? { ready: false, reason: 'ui2-setup.wo3294:stockSetByNest', params: { name: boundNest.name } } : undefined}
                    onPress={() => alignPartInSetupStock(setup.id, a.side)}
                  />
                ))}
              </div>
            </PropRow>
          )}
          <div className="ui2-setup-stock-lockrow">
            <Toggle testId="setup-stock-lock" ariaLabel={w('stockLock')} label={w('stockLock')} on={fixed.locked === true} onChange={on => store.setFixedStockLocked(fixed.id, on)} />
            <Button
              kind="latched" form="small" icon="drag" label={w('stockMove')} testId="setup-stock-move" on={gizmoOn}
              availability={fixed.locked ? { ready: false, reason: 'ui2-setup.wo3294:reasonLocked', lock: true } : undefined}
              onToggle={() => stockGizmo.toggle(fixed.id)}
            />
          </div>
        </>
      )}
      {/* Owner 11-05: ONE list of the parts in the stock (it was a checkbox list here and a plain Parts
          section under it); a row selects its part, and the kit trash can takes it out of this stock */}
      {held.length > 0 && (
        <div className="ui2-setup-stock-parts" role="group" aria-label={w('stockPartsIn')} data-testid="setup-stock-parts">
          <span className="ui2-hint">{w('stockPartsIn')}</span>
          {held.map(p => (
            <div key={p.geo.id} className="ui2-setup-stock-partrow">
              <Button
                kind="momentary" form="small" emphasis="ghost" icon="link-part" label={p.name} testId={`setup-stock-part-${p.geo.id}`}
                onPress={() => store.setSelectedGeometry(p.geo.id)}
              />
              <Button
                kind="momentary" form="icon" emphasis="ghost" icon="delete" testId={`setup-stock-part-remove-${p.geo.id}`}
                label={w('stockPartRemove', { name: p.plain })} onPress={() => setPartInSetupStock(setup.id, p.geo.id, false)}
              />
            </div>
          ))}
        </div>
      )}
      {(facts.auto || fixed) && (
        <div className="ui2-card-actions">
          <Button
            kind="momentary" form="small" emphasis="danger" icon="close" label={w('stockRemove')} hint={w('hintStockRemove')} testId="setup-stock-remove"
            onPress={() => removeSetupStock(setup.id)}
          />
        </div>
      )}
    </Section>
  )
}
