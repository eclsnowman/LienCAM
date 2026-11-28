// WO-3321: the Machine page of the Machine window (M1 w3-machine-area). The centre pane draws the
// machine as the shaded square gantry with its X/Y/Z travel, then one table row per axis (travel,
// step and dir pins, the end it homes to, steps per mm); the row picked opens that axis in the
// card on the right, whose Travel, Homing, Motion and Wiring sections carry every per-axis number
// today's Machine area and its "Pins and more" drawer edit, with Revert and Apply at its foot.
// What belongs to the whole machine (home order, gantry skew, safe Z, axes the record does not
// carry, GRBL's own limits) folds under the table. Same record, same store writes as the old area.
import { useState } from 'react'
import { textFor, useText } from '../../i18n'
import { Button, Card, NumberField, PropRow, Section, Segmented, Select, Toggle, Pill } from '../../components/kit'
import type { MachineDefinitionPanelState } from '../../components/machine/definition/useMachineDefinitionPanel'
import { PinField } from '../../components/machine/definition/DefinitionFields'
import { AXIS_CURRENT_HI_LOW_PROFILE_FIELDS, AxisProfileReadouts, PIN_FIELDS, axisCatalogueFields } from '../../components/machine/definition/AxisProfileFields'
import { SkewField } from '../../components/machine/definition/SkewField'
import { units } from '../../lib/units'
import {
  AXIS_NAMES, axisTravelArea, controllerZeroIsHomeSwitch, machineTravel, machineSafeZ, withMachineSafeZ, type AxisDefinition, type AxisName, type ControllerDefinition,
} from '../../types'
import { GantryDrawing } from './GantryDrawing'
import type { FixingItem } from './fixing'
import { useGrblAuthority, type GrblAuthority } from './grblAuthority'
import { Pane } from './Pane'
import { SaveActions } from './DefinitionPage'
import { setMachinePage } from './windowState'
import { ToolChangeParkSection } from '../../components/machine/definition/ToolChangeParkSection'

const controlText = textFor('control-screens-not-probing')
type Panel = MachineDefinitionPanelState

export interface MachinePageProps {
  readonly panel: Panel
  readonly def: ControllerDefinition
  /** What needs fixing on this page (its own and the whole definition's). */
  readonly items: readonly FixingItem[]
}

export function MachinePage({ panel, def, items }: MachinePageProps) {
  const t = useText('ui2-machine.wo3303')
  useText('control-screens-not-probing')
  const { draft } = panel
  const grbl = useGrblAuthority(draft)
  const axes = AXIS_NAMES.map(n => def.axes.find(a => a.axis === n)).filter((a): a is AxisDefinition => a !== undefined)
  const [picked, setPicked] = useState<AxisName | null>(null)
  const selected = axes.find(a => a.axis === picked) ?? axes.find(a => a.enabled) ?? axes[0]
  const pinProblemOf = (axis: AxisName, field: string) => {
    const label = PIN_FIELDS.find(([, f]) => f === field)?.[0]
    return label === undefined ? undefined : panel.pinProblem(`${axis} ${label}`)
  }
  const len = (mm: number) => units.formatLength(mm, { precision: 1 })
  const travelSpan = machineTravel(draft)
  const travelOf = (a: AxisDefinition) => {
    const own = grbl.ownsAxis(a.axis) ? grbl.axisValue(a.axis, 130) : null
    if (own !== null && a.travelMin === undefined && a.travelMax === undefined) return Number.isFinite(Number(own)) ? len(Number(own)) : own
    const travel = axisTravelArea(a)
    return travel.max > travel.min ? len(travel.max - travel.min) : t('unset')
  }
  const homesTo = (axis: AxisName) => {
    const dir = grbl.ownsAxis(axis) ? grbl.direction(axis) : def.homing.perAxis[axis]?.direction ?? null
    return dir === null ? t('notSet') : dir === 'positive' ? t('homesMax') : t('homesMin')
  }
  const steps = (a: AxisDefinition) => grbl.axisValue(a.axis, 100) ?? units.format('none', a.stepsPerUnit, { precision: 3 })
  const pinCell = (a: AxisDefinition, field: 'stepPin' | 'dirPin') => {
    const problem = pinProblemOf(a.axis, field)
    return (
      <>
        <span className="ui2-axis-mono">{panel.pinText(a[field])}</span>
        {problem !== undefined && <span className="ui2-axis-tag"><Pill tone="warn" label={t('pinNeedsFix')} /></span>}
      </>
    )
  }
  return (
    <>
      <Pane
        testId="machine-pane-machine"
        className="ui2-machine-center"
        title={t('navMachine')}
        caption={t('caption_machine')}
        end={(
          <>
            {items.length > 0 && <Pill tone="warn" label={t('toFix', { count: items.length })} testId="machine-page-fix" />}
            <SaveActions panel={panel} save={false} />
          </>
        )}
      >
        <div className="ui2-machine-definition" data-testid="machine-definition" data-page="machine" data-machine-id={draft.id}>
          <div className="ui2-machine-drawing">
            <GantryDrawing travel={travelSpan} dimensions label={t('gantryLabel', { x: travelSpan.x, y: travelSpan.y, z: travelSpan.z })} />
          </div>
          <table className="ui2-axis-table" data-testid="machine-axis-table">
            <thead>
              <tr>
                <th>{t('colAxis')}</th><th>{t('colTravel')}</th><th>{t('colStepPin')}</th>
                <th>{t('colDirPin')}</th><th>{t('colHomesTo')}</th><th>{t('colSteps')}</th>
              </tr>
            </thead>
            <tbody>
              {axes.map(a => (
                <tr
                  key={a.axis}
                  data-testid={`machine-axis-row-${a.axis}`}
                  aria-selected={a.axis === selected?.axis}
                  data-axis-enabled={a.enabled ? '' : undefined}
                  onClick={() => setPicked(a.axis)}
                >
                  <td>
                    <button type="button" className="ui2-axis-pick" data-testid={`machine-axis-pick-${a.axis}`} aria-pressed={a.axis === selected?.axis} aria-label={t('axisTitle', { axis: a.axis })} onClick={e => { e.stopPropagation(); setPicked(a.axis) }}>
                      {a.axis}
                    </button>
                    {!a.enabled && <span className="ui2-axis-off">{t('axisOffTag')}</span>}
                  </td>
                  <td className="ui2-axis-mono" data-testid={`machine-axis-travel-${a.axis}`}>{travelOf(a)}</td>
                  <td>{pinCell(a, 'stepPin')}</td>
                  <td>{pinCell(a, 'dirPin')}</td>
                  <td data-testid={`machine-axis-homes-${a.axis}`}>{homesTo(a.axis)}</td>
                  <td className="ui2-axis-mono" data-testid={`machine-axis-steps-${a.axis}`}>{steps(a)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {items.length > 0 && (
            <ul className="ui2-machine-fixing ui2-machine-fixing-here" data-testid="machine-def-fixing">
              {items.map(i => <li key={i.id} data-testid="machine-def-fixing-item">{i.text}</li>)}
            </ul>
          )}
          <ToolChangeParkSection />
          <WholeMachine panel={panel} def={def} grbl={grbl} />
        </div>
      </Pane>
      {selected !== undefined && <AxisCard key={selected.axis} panel={panel} def={def} a={selected} grbl={grbl} pinProblemOf={pinProblemOf} />}
    </>
  )
}

/** The facts of the whole machine, folded under the table. */
function WholeMachine({ panel, def, grbl }: { panel: Panel; def: ControllerDefinition; grbl: GrblAuthority }) {
  const t = useText('ui2-machine.wo3303')
  const { draft, editDraft, order, enabledAxes, setHomingOrderAt, unsetSoftLimitAxes } = panel
  const safeZ = machineSafeZ(draft)
  const absent = AXIS_NAMES.filter(n => !def.axes.some(a => a.axis === n))
  const onOff = (id: number) => grbl.onOff(id) ?? '--'
  return (
    <Section
      testId="machine-whole"
      caption={t('wholeMachine')}
      summary={t('wholeSummary', { order: order.join(' ') || '—' })}
      defaultOpen={false}
    >
      {grbl.owns && (
        <>
          <p className="ui2-machine-note" data-testid="machine-def-grbl-travel-authority">{controlText('MachineArea.text004')}</p>
          <p className="ui2-machine-note" data-testid="machine-def-grbl-homing-summary">
            {controlText('MachineArea.text005', { value1: onOff(20) })} · {controlText('MachineArea.text006', { value1: onOff(21) })} · {controlText('MachineArea.text007', { value1: onOff(22) })}
          </p>
        </>
      )}
      <PropRow label={controlText('MachineArea.text048')}>
        {order.length === 0 && <span className="ui2-machine-note">{controlText('MachineArea.text050')}</span>}
        {order.map((ax, i) => (
          <Select
            key={`${ax}-${i}`}
            testId={`machine-def-panel-homing-order-${i}`}
            ariaLabel={controlText('MachineArea.text049', { value1: String(i + 1) })}
            value={ax}
            options={Array.from(new Set<AxisName>([...enabledAxes.map(a => a.axis), ax])).map(n => ({ value: n, label: n }))}
            onChange={v => setHomingOrderAt(i, v as AxisName)}
          />
        ))}
      </PropRow>
      {unsetSoftLimitAxes.length > 0 && (
        <p className="ui2-machine-warn" data-testid="machine-def-panel-unset-soft-limits">
          {controlText('MachineArea.text053', {
            value1: unsetSoftLimitAxes.join(', '),
            value2: grbl.owns ? controlText('MachineArea.text051') : controlText('MachineArea.text052'),
            value3: ' ',
          })}
        </p>
      )}
      <div className="ui2-machine-legacy">
        <SkewField machine={draft} typed={panel.skewTyped} onTyped={panel.setSkewTyped} onChange={editDraft} standalone />
      </div>
      <PropRow label={controlText('MachineArea.text056')}>
        <NumberField
          testId="machine-def-safe-z"
          ariaLabel={controlText('MachineArea.text057')}
          quantity="length"
          value={safeZ?.z ?? null}
          optional={safeZ?.from !== 'profile'}
          onChange={v => editDraft(m => withMachineSafeZ(m, v))}
        />
        {safeZ === null && <span className="ui2-machine-note" data-testid="machine-def-panel-safe-z-unset">{controlText('MachineArea.text059')}</span>}
      </PropRow>
      {absent.length > 0 && (
        <table className="ui2-machine-table ui2-machine-absent">
          <tbody>{absent.map(n => panel.absentAxisRow(n, 1))}</tbody>
        </table>
      )}
    </Section>
  )
}

interface AxisCardProps {
  readonly panel: Panel
  readonly def: ControllerDefinition
  readonly a: AxisDefinition
  readonly grbl: GrblAuthority
  pinProblemOf(axis: AxisName, field: string): string | undefined
}

/** The selected axis (M1: Travel, Homing, Motion, Wiring; Revert and Apply). */
function AxisCard({ panel, def, a, grbl, pinProblemOf }: AxisCardProps) {
  const t = useText('ui2-machine.wo3303')
  const { draft, dirty, save, revert, patchAxis, patchAxisPin, patchAxisTravel, patchAxisSoftLimit, patchHoming, defineHoming, toggleAxisEnabled, polarityBoxFor, unsent } = panel
  const axis = a.axis
  const h = def.homing.perAxis[axis]
  const owns = grbl.ownsAxis(axis)
  const controllerSpan = Number(grbl.axisValue(axis, 130))
  const reportedSoft = owns && Number.isFinite(controllerSpan) && controllerSpan > 0
    ? grbl.direction(axis) === 'negative' ? { min: 0, max: controllerSpan } : { min: -controllerSpan, max: 0 }
    : undefined
  const travel = a.travelMin === undefined && a.travelMax === undefined && reportedSoft ? reportedSoft : axisTravelArea(a)
  const grblHoming = grbl.homing(axis)
  const nth = def.homing.order.indexOf(axis)
  const len = (mm: number) => units.formatLength(mm, { trim: true, precision: 1 })
  const feed = (v: number) => units.formatFeed(v, { precision: 0 })
  const rate = grbl.axisValue(axis, 110)
  const accel = grbl.axisValue(axis, 120)
  const dirWords = { dir: controlText('MachineArea.text001'), limits: controlText('MachineArea.text002') }
  const end = (dir: 'negative' | 'positive' | null | undefined) => (dir == null ? t('notSet') : dir === 'positive' ? t('homesMax') : t('homesMin'))
  const homingSummary = nth >= 0
    ? t('homingSummaryOrder', { end: end(owns ? grbl.direction(axis) : h?.direction), n: nth + 1 })
    : end(owns ? grbl.direction(axis) : h?.direction)
  const readOnly = (text: string, testId?: string) => <span className="ui2-axis-mono" data-testid={testId}>{text}</span>
  return (
    <div className="ui2-machine-axiscard">
      <Card
        testId="machine-axis-card"
        title={t('axisTitle', { axis })}
        menuLabel={t('axisMenu', { axis })}
        menu={(
          <>
            <button type="button" role="menuitem" className="kit-menuitem" data-testid="machine-axis-toggle" onClick={() => toggleAxisEnabled(axis, !a.enabled)}>
              {a.enabled ? t('axisTurnOff', { axis }) : t('axisTurnOn', { axis })}
            </button>
            <button type="button" role="menuitem" className="kit-menuitem" data-testid="machine-axis-all-settings" onClick={() => { panel.setSettingSearch(axis); setMachinePage('allSettings') }}>
              {t('axisInAllSettings')}
            </button>
          </>
        )}
        footer={{
          cancel: { label: t('revert'), onPress: () => { if (dirty) revert() } },
          primary: { label: t('applyChanges'), onPress: () => { void save() } },
        }}
      >
        <Section caption={t('secTravel')} summary={travel.max > travel.min ? len(travel.max - travel.min) : t('unset')} testId="machine-axis-travel">
          <PropRow label={t('travelArea')}>
            <span className="ui2-axis-range">
              <NumberField testId={`machine-axis-min-${axis}`} ariaLabel={`${axis} ${t('travelArea')} ${t('travelFrom')}`} quantity="length" precision={1} value={travel.min} onChange={v => { if (v !== null) patchAxisTravel(axis, 'min', v, reportedSoft) }} />
              <NumberField testId={`machine-axis-max-${axis}`} ariaLabel={`${axis} ${t('travelArea')} ${t('travelTo')}`} quantity="length" precision={1} value={travel.max} onChange={v => { if (v !== null) patchAxisTravel(axis, 'max', v, reportedSoft) }} />
            </span>
          </PropRow>
          <PropRow label={t('softLimit')}>
            <span className="ui2-axis-range">
              {owns ? <>
                {readOnly(reportedSoft ? len(reportedSoft.min) : '--', `machine-axis-soft-min-${axis}`)}
                {readOnly(reportedSoft ? len(reportedSoft.max) : '--', `machine-axis-soft-max-${axis}`)}
              </> : <>
                <NumberField testId={`machine-axis-soft-min-${axis}`} ariaLabel={`${axis} ${t('softLimit')} ${t('travelFrom')}`} quantity="length" precision={1} value={a.softLimitMin} onChange={v => { if (v !== null) patchAxisSoftLimit(axis, 'min', v) }} />
                <NumberField testId={`machine-axis-soft-max-${axis}`} ariaLabel={`${axis} ${t('softLimit')} ${t('travelTo')}`} quantity="length" precision={1} value={a.softLimitMax} onChange={v => { if (v !== null) patchAxisSoftLimit(axis, 'max', v) }} />
              </>}
            </span>
          </PropRow>
        </Section>
        <Section caption={t('secHoming')} summary={homingSummary} testId="machine-axis-homing">
          {owns ? (
            <>
              <PropRow label={t('homesTo')}>{readOnly(end(grbl.direction(axis)), `machine-def-grbl-homing-direction-${axis}`)}</PropRow>
              <PropRow label={t('seek')}>{readOnly(grbl.value(25) ?? '--')}</PropRow>
              {grblHoming && <PropRow label={t('slowApproach')}>{readOnly(grblHoming.slowSpeed, `machine-def-grbl-homing-slow-${axis}`)}</PropRow>}
              {grblHoming && <PropRow label={t('pullOff')}>{readOnly(grblHoming.backOff, `machine-def-grbl-homing-backoff-${axis}`)}</PropRow>}
            </>
          ) : h && (
            <>
              <PropRow label={t('homesTo')}>
                <Segmented
                  testId={`machine-axis-homes-to-${axis}`}
                  ariaLabel={controlText('MachineArea.text031', { value1: axis })}
                  value={h.direction}
                  options={[{ value: 'negative', label: t('homesMinShort') }, { value: 'positive', label: t('homesMaxShort') }]}
                  onChange={v => patchHoming(axis, { direction: v })}
                />
              </PropRow>
              <PropRow label={t('seek')}>
                <NumberField testId={`machine-axis-seek-${axis}`} ariaLabel={controlText('MachineArea.text034', { value1: axis })} quantity="feed" precision={0} min={0} value={h.fastSpeed} onChange={v => { if (v !== null) patchHoming(axis, { fastSpeed: v }) }} />
              </PropRow>
              <PropRow label={t('slowApproach')}>
                <NumberField testId={`machine-axis-slow-${axis}`} ariaLabel={controlText('AxisDrawer.text014', { value1: axis })} quantity="feed" precision={0} min={0} value={h.slowSpeed} onChange={v => { if (v !== null) patchHoming(axis, { slowSpeed: v }) }} />
              </PropRow>
              <PropRow label={t('pullOff')}>
                <NumberField testId={`machine-axis-backoff-${axis}`} ariaLabel={controlText('AxisDrawer.text017', { value1: axis })} quantity="length" precision={2} min={0} value={h.backOff} onChange={v => { if (v !== null) patchHoming(axis, { backOff: v }) }} />
              </PropRow>
            </>
          )}
          {h ? (
            <>
              {!controllerZeroIsHomeSwitch(draft.controller) && (
                <PropRow label={t('homeValue')}>
                  <NumberField testId={`machine-axis-home-value-${axis}`} ariaLabel={controlText('AxisDrawer.text009', { value1: axis })} quantity="length" value={h.homingValue} onChange={v => { if (v !== null) patchHoming(axis, { homingValue: v }) }} />
                </PropRow>
              )}
              <PropRow label="">
                <Toggle testId={`machine-axis-auto-zero-${axis}`} ariaLabel={controlText('AxisDrawer.text019', { value1: axis })} label={t('zeroAfterHoming')} on={h.autoZero} onChange={on => patchHoming(axis, { autoZero: on })} />
              </PropRow>
            </>
          ) : (
            <div className="ui2-machine-undefined" data-testid={`machine-def-axis-drawer-no-homing-${axis}`}>
              <p className="ui2-machine-note">{controlText('MachineArea.text035')}</p>
              <Button kind="momentary" testId={`machine-def-panel-homing-define-${axis}`} label={controlText('MachineArea.text029', { value1: axis })} onPress={() => defineHoming(axis)} />
            </div>
          )}
        </Section>
        <Section caption={t('secMotion')} summary={t('motionSummary', { rate: rate ?? feed(a.maxVelocity), accel: accel ?? units.format('none', a.acceleration, { trim: true, precision: 3 }) })} testId="machine-axis-motion">
          <PropRow label={t('colSteps')}>
            {grbl.axisValue(axis, 100) !== null ? readOnly(grbl.axisValue(axis, 100)!, `machine-def-grbl-axis-steps-${axis}`) : (
              <NumberField testId={`machine-axis-steps-input-${axis}`} ariaLabel={`${axis} ${t('colSteps')}`} quantity="none" precision={3} min={0} value={a.stepsPerUnit} onChange={v => { if (v !== null) patchAxis(axis, { stepsPerUnit: v }) }} />
            )}
          </PropRow>
          <PropRow label={t('maxRate')}>
            {rate !== null ? readOnly(rate, `machine-def-grbl-axis-rate-${axis}`) : (
              <NumberField testId={`machine-axis-rate-${axis}`} ariaLabel={controlText('MachineArea.text012')} quantity="feed" precision={0} min={0} value={a.maxVelocity} onChange={v => { if (v !== null) patchAxis(axis, { maxVelocity: v }) }} />
            )}
          </PropRow>
          <PropRow label={t('accel')}>
            {accel !== null ? readOnly(accel, `machine-def-grbl-axis-accel-${axis}`) : (
              <NumberField testId={`machine-axis-accel-${axis}`} ariaLabel={controlText('MachineArea.text014')} quantity="none" precision={0} min={0} value={a.acceleration} onChange={v => { if (v !== null) patchAxis(axis, { acceleration: v }) }} />
            )}
          </PropRow>
          <PropRow label={t('slavedTo')}>
            <Select
              testId={`machine-axis-slave-${axis}`}
              ariaLabel={controlText('MachineArea.text038', { value1: axis })}
              value={a.slaveAxis ?? ''}
              options={[{ value: '', label: t('slaveNone') }, ...AXIS_NAMES.filter(n => n !== axis).map(n => ({ value: n, label: n }))]}
              onChange={v => patchAxis(axis, { slaveAxis: v === '' ? null : v as AxisName })}
            />
          </PropRow>
          <PropRow label={t('backlash')}>
            <NumberField testId={`machine-axis-backlash-${axis}`} ariaLabel={`${axis} ${controlText('AxisDrawer.text028')}`} quantity="length" precision={3} min={0} value={a.backlash.distance} onChange={v => { if (v !== null) patchAxis(axis, { backlash: { ...a.backlash, distance: v } }) }} />
          </PropRow>
          <PropRow label="">
            <Toggle testId={`machine-axis-backlash-on-${axis}`} ariaLabel={controlText('AxisDrawer.text026', { value1: axis })} label={t('backlashOn')} on={a.backlash.enabled} onChange={on => patchAxis(axis, { backlash: { ...a.backlash, enabled: on } })} />
          </PropRow>
          <PropRow label={t('enableDelay')}>
            <NumberField testId={`machine-axis-enable-delay-${axis}`} ariaLabel={`${axis} ${controlText('AxisDrawer.text029')}`} quantity="none" precision={0} min={0} value={a.enableDelayMs} onChange={v => { if (v !== null) patchAxis(axis, { enableDelayMs: v }) }} />
          </PropRow>
        </Section>
        <Section caption={t('secWiring')} summary={t('wiringSummary', { step: panel.pinText(a.stepPin), dir: panel.pinText(a.dirPin) })} defaultOpen={false} testId="machine-axis-wiring">
          <div className="ui2-machine-legacy ui2-axis-pins">
            {PIN_FIELDS.map(([label, field]) => {
              const own = grbl.polarityFor(axis, field, dirWords)
              return (
                <PinField
                  key={field}
                  label={label}
                  name={`${axis} ${label}`}
                  testId={`machine-def-panel-pin-${axis}-${field}`}
                  value={own === null ? a[field] : { ...a[field], negate: own.value }}
                  problem={pinProblemOf(axis, field)}
                  polarityBox={own?.setting ?? polarityBoxFor(`axes[${axis}].${field}`)}
                  onChange={pin => patchAxisPin(axis, field, pin)}
                />
              )
            })}
          </div>
          {unsent.catalogued && (
            <div className="ui2-machine-legacy" data-testid={`machine-def-axis-drawer-current-hi-low-${axis}`}>
              <span className="ui2-machine-note">{controlText('AxisDrawer.text006')}</span>
              <AxisProfileReadouts axis={axis} fields={axisCatalogueFields(axis, AXIS_CURRENT_HI_LOW_PROFILE_FIELDS)} settings={unsent} testId={`machine-def-panel-axis-current-hi-low-${axis}`} />
            </div>
          )}
        </Section>
      </Card>
    </div>
  )
}
