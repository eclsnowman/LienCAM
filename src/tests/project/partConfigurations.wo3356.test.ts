// WO-3356: part configurations data shape - one case per architect addition
// (docs/design/SKETCH-LAYERS-AND-PICKS-PLAN.md "Part configurations").
import { describe, expect, it } from 'vitest'
import {
  deleteConfiguration,
  geometryCacheKey,
  makeInstanceUnique,
  newConfiguration,
  resolveInstance,
  resolvePick,
  saveAsNewPart,
  setConfigurationValue,
  switchInstanceConfiguration,
  type SetupOperationsView,
} from '../../lib/project/partConfigurations'
import type { PartDefinition, PartHistoryView, PartInstance } from '../../types/partConfigurations'

const history: PartHistoryView = {
  steps: [
    { id: 'S1', name: 'Sketch 1', consumes: [], produces: ['layer-outline'] },
    { id: 'F1', name: 'Extrude 1', consumes: ['S1'], produces: ['F10', 'F11'] },
    { id: 'S2', name: 'Sketch 2', consumes: ['F1'], produces: ['layer-slot'] },
    { id: 'F2', name: 'Cut 1', consumes: ['S2'], produces: ['F12'] },
    { id: 'F3', name: 'Fillet 1', consumes: ['F2'], produces: ['F13'] },
  ],
}

function bracket(): PartDefinition {
  return {
    id: 'part-1',
    name: 'Bracket',
    history: { modelItemId: 'item-1' },
    params: [
      { id: 'p-len', name: 'length', expression: '100 mm' },
      { id: 'p-wid', name: 'width', expression: '40 mm' },
    ],
    configurations: [
      { id: 'cfg-long', name: 'Long', valueOverrides: {}, suppressedStepIds: [] },
      { id: 'cfg-short', name: 'Short', valueOverrides: { 'p-len': '60 mm' }, suppressedStepIds: ['F2'] },
    ],
    defaultConfigurationId: 'cfg-long',
    revision: 3,
  }
}

function instance(id: string, configurationId: string, setupId = 'setup-1'): PartInstance {
  return {
    id,
    name: `Bracket ${id}`,
    partId: 'part-1',
    configurationId,
    setupId,
    pose: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } },
    turn: 0,
    flip: 'none',
    zAnchor: 'bottom',
  }
}

describe('WO-3356 part configurations', () => {
  it('1. a step depending on a suppressed step is suppressed with it, and says why', () => {
    const r = resolveInstance(bracket(), instance('a', 'cfg-short'), history)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.resolved.suppressed.map(s => [s.stepId, s.reason.kind])).toEqual([
      ['F2', 'configuration'],
      ['F3', 'depends-on'],
    ])
    expect(r.resolved.suppressed[0].text).toBe('Cut 1 is suppressed in configuration Short')
    expect(r.resolved.suppressed[1].text).toBe('Fillet 1 is suppressed because it depends on Cut 1')
  })

  it('2. a pick the configuration suppresses refuses with the plain reason, never dropped', () => {
    const def = bracket()
    const short = instance('a', 'cfg-short')
    const refused = resolvePick(def, short, history, 'Pocket 2', { instanceId: 'a', kind: 'face', elementId: 'F12' })
    expect(refused).toEqual({ ok: false, text: 'Pocket 2: face F12 is suppressed in configuration Short' })
    const dependent = resolvePick(def, short, history, 'Pocket 2', { instanceId: 'a', kind: 'face', elementId: 'F13' })
    expect(dependent.ok).toBe(false)
    const kept = resolvePick(def, short, history, 'Pocket 2', { instanceId: 'a', kind: 'face', elementId: 'F10' })
    expect(kept).toEqual({ ok: true, stepId: 'F1' })
    const unknown = resolvePick(def, short, history, 'Pocket 2', { instanceId: 'a', kind: 'face', elementId: 'F99' })
    expect(unknown).toEqual({ ok: false, text: 'Pocket 2: face F99 is not in Bracket.' })
  })

  it('3. two instances of one part in different configurations resolve differently', () => {
    const def = bracket()
    const a = resolveInstance(def, instance('a', 'cfg-long'), history)
    const b = resolveInstance(def, instance('b', 'cfg-short'), history)
    if (!a.ok || !b.ok) throw new Error('resolve refused')
    expect(a.resolved.expressions).toEqual({ length: '100 mm', width: '40 mm' })
    expect(b.resolved.expressions).toEqual({ length: '60 mm', width: '40 mm' })
    expect(a.resolved.suppressed).toEqual([])
    const pick = { kind: 'face' as const, elementId: 'F12' }
    expect(resolvePick(def, instance('a', 'cfg-long'), history, 'Pocket 2', { ...pick, instanceId: 'a' }).ok).toBe(true)
    expect(resolvePick(def, instance('b', 'cfg-short'), history, 'Pocket 2', { ...pick, instanceId: 'b' }).ok).toBe(false)
  })

  it('4. deleting a used configuration is refused with the instances, or moves them on request', () => {
    const def = bracket()
    const instances = [instance('a', 'cfg-short'), instance('b', 'cfg-short'), instance('c', 'cfg-long')]
    expect(deleteConfiguration(def, instances, 'cfg-short')).toEqual({
      ok: false,
      text: 'Configuration Short is used by Bracket a, Bracket b. Move them to Long first.',
    })
    const moved = deleteConfiguration(def, instances, 'cfg-short', { moveInstancesTo: 'cfg-long' })
    if (!moved.ok) throw new Error(moved.text)
    expect(moved.definition.configurations.map(c => c.id)).toEqual(['cfg-long'])
    expect(moved.instances.map(i => i.configurationId)).toEqual(['cfg-long', 'cfg-long', 'cfg-long'])
    expect(moved.notes).toEqual(['Moved Bracket a, Bracket b to Long.'])
    const unused = deleteConfiguration(def, [instance('c', 'cfg-short')], 'cfg-long')
    if (!unused.ok) throw new Error(unused.text)
    expect(unused.definition.defaultConfigurationId).toBe('cfg-short')
    expect(deleteConfiguration(moved.definition, [], 'cfg-long').ok).toBe(false)
  })

  it('5. switching an instance returns its setup ops (and program) outdated with "configuration changed"', () => {
    const def = bracket()
    const instances = [instance('a', 'cfg-long', 'setup-1'), instance('b', 'cfg-long', 'setup-2')]
    const setups: SetupOperationsView[] = [
      { id: 'setup-1', operations: [{ id: 'op-1', partInstanceIds: ['a'] }, { id: 'op-2' }] },
      { id: 'setup-2', operations: [{ id: 'op-3', partInstanceIds: ['b'] }, { id: 'op-4', partInstanceIds: ['a'] }] },
      { id: 'setup-3', operations: [{ id: 'op-5', partInstanceIds: ['b'] }] },
    ]
    const r = switchInstanceConfiguration(def, instances, 'a', 'cfg-short', setups)
    if (!r.ok) throw new Error(r.text)
    expect(r.instances.map(i => i.configurationId)).toEqual(['cfg-short', 'cfg-long'])
    expect(r.outdated).toEqual([
      { setupId: 'setup-1', operationIds: ['op-1', 'op-2'], programOutdated: true, reason: 'configuration changed' },
      { setupId: 'setup-2', operationIds: ['op-4'], programOutdated: true, reason: 'configuration changed' },
    ])
    const same = switchInstanceConfiguration(def, instances, 'a', 'cfg-long', setups)
    expect(same.ok && same.outdated).toEqual([])
    expect(switchInstanceConfiguration(def, instances, 'a', 'cfg-gone', setups)).toEqual({
      ok: false,
      text: 'Configuration cfg-gone is not in part Bracket.',
    })
  })

  it('6. only parameter-table values are overridable', () => {
    const def = bracket()
    const set = setConfigurationValue(def, 'cfg-short', 'p-wid', '30 mm')
    if (!set.ok) throw new Error(set.text)
    expect(set.definition.configurations[1].valueOverrides).toEqual({ 'p-len': '60 mm', 'p-wid': '30 mm' })
    expect(set.definition.configurations[0].valueOverrides).toEqual({})
    const sketchDim = setConfigurationValue(def, 'cfg-short', 'Sketch1.d3', '12 mm')
    expect(sketchDim.ok).toBe(false)
    expect(!sketchDim.ok && sketchDim.text).toBe(
      'Sketch1.d3 is not in the parameter table of Bracket. Only parameter values can differ between configurations; promote it to a parameter first.',
    )
    const cleared = setConfigurationValue(def, 'cfg-short', 'p-len', null)
    expect(cleared.ok && cleared.definition.configurations[1].valueOverrides).toEqual({})
  })

  it('7. the geometry cache key follows part, configuration and history+params version', () => {
    const def = bracket()
    const key = (d: PartDefinition, c: string) => {
      const r = geometryCacheKey(d, c)
      if (!r.ok) throw new Error(r.text)
      return r.key
    }
    const long = key(def, 'cfg-long')
    expect(key(def, 'cfg-long')).toBe(long)
    expect(key(def, 'cfg-short')).not.toBe(long)
    expect(key({ ...def, revision: 4 }, 'cfg-long')).not.toBe(long)
    const edited = setConfigurationValue(def, 'cfg-long', 'p-wid', '45 mm')
    if (!edited.ok) throw new Error(edited.text)
    expect(key(edited.definition, 'cfg-long')).not.toBe(long)
    expect(key(edited.definition, 'cfg-short')).toBe(key(def, 'cfg-short'))
    const baseEdit = { ...def, params: def.params.map(p => (p.id === 'p-wid' ? { ...p, expression: '50 mm' } : p)) }
    expect(key(baseEdit, 'cfg-long')).not.toBe(long)
  })

  it('8. Make unique gives one instance its own configuration; Save as new part is a plain copy', () => {
    const def = bracket()
    const instances = [instance('a', 'cfg-short'), instance('b', 'cfg-short')]
    const unique = makeInstanceUnique(def, instances, 'b', 'cfg-b')
    if (!unique.ok) throw new Error(unique.text)
    expect(unique.configuration).toEqual({
      id: 'cfg-b',
      name: 'Short - Bracket b',
      valueOverrides: { 'p-len': '60 mm' },
      suppressedStepIds: ['F2'],
    })
    expect(unique.instances.map(i => i.configurationId)).toEqual(['cfg-short', 'cfg-b'])
    const made = newConfiguration(unique.definition, { id: 'cfg-x', name: 'Short - Bracket b', fromConfigurationId: 'cfg-short' })
    expect(made.ok && made.configuration.name).toBe('Short - Bracket b 2')

    const saved = saveAsNewPart(def, instances, { partId: 'part-2', name: 'Bracket B', modelItemId: 'item-2', instanceIds: ['b'] })
    if (!saved.ok) throw new Error(saved.text)
    expect(saved.definition).toMatchObject({ id: 'part-2', name: 'Bracket B', history: { modelItemId: 'item-2' }, revision: 0 })
    expect(saved.definition.configurations).toEqual(def.configurations)
    expect(saved.definition.configurations[1]).not.toBe(def.configurations[1])
    expect(saved.instances.map(i => [i.partId, i.configurationId])).toEqual([['part-1', 'cfg-short'], ['part-2', 'cfg-short']])
    expect(def.configurations).toHaveLength(2)
  })
})
