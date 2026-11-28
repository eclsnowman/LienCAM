// B-05 slice 1: a replay of a part in one configuration (src/doc/configuration.ts). The configuration
// goes into a working copy of the document; the ordinary regeneration builds it.
import { describe, expect, it } from 'vitest'
import { EDGE_JOIN, ElementMap, FeatureDag, ParameterTable, RegenScheduler, applyConfiguration, switchedOffPick } from '../../doc'
import { documentConfiguration } from '../../lib/project/partConfigurations'
import type { PartDefinition } from '../../types/partConfigurations'

async function part(): Promise<{ dag: FeatureDag; table: ParameterTable; scheduler: RegenScheduler }> {
  const dag = new FeatureDag()
  const scheduler = new RegenScheduler(dag, new ElementMap())
  const table = new ParameterTable(dag, scheduler)
  await table.setExpression('length', '40')
  await table.setExpression('half', 'length/2')
  dag.insertNode({ id: 'F1', kind: 'feature', consumes: ['param:length'], payload: { opType: 'extrude', name: 'Extrude 1' } })
  dag.insertNode({ id: 'F2', kind: 'feature', consumes: ['F1'], payload: { opType: 'fillet', name: 'Fillet 2' } })
  dag.insertNode({ id: 'F3', kind: 'feature', consumes: ['F1'], payload: { opType: 'chamfer', name: 'Chamfer 3' } })
  return { dag, table, scheduler }
}

const definition: PartDefinition = {
  id: 'part-1',
  name: 'Bracket',
  history: { modelItemId: 'mi-1' },
  params: [{ id: 'p-length', name: 'length', expression: '40' }, { id: 'p-half', name: 'half', expression: 'length/2' }],
  configurations: [
    { id: 'long', name: 'Long', valueOverrides: {}, suppressedStepIds: [] },
    { id: 'short', name: 'Short', valueOverrides: { 'p-length': '25' }, suppressedStepIds: ['F2'] },
  ],
  defaultConfigurationId: 'long',
  revision: 1,
}

function configurationOf(id: string) {
  const r = documentConfiguration(definition, id)
  if (!r.ok) throw new Error(r.text)
  return r.configuration
}

describe('B-05 slice 1: replay with a configuration', () => {
  it('the default configuration changes nothing: the copy stays byte-identical', async () => {
    const { dag } = await part()
    const before = dag.serialize()
    expect(applyConfiguration(dag, configurationOf('long'))).toEqual({ ok: true, changed: [] })
    expect(dag.serialize()).toBe(before)
  })

  it('a configuration\'s values reach every parameter that uses them on the next replay', async () => {
    const { dag, table, scheduler } = await part()
    const applied = applyConfiguration(dag, configurationOf('short'))
    expect(applied).toEqual({ ok: true, changed: ['param:length', 'F2'] })
    for (const id of dag.nodeIds()) scheduler.markDirty(id)
    await scheduler.run(table.executor)
    expect(table.valueOf('length')).toBe(25)
    expect(table.valueOf('half')).toBe(12.5)
  })

  it('a step the configuration switches off takes its dependents with it, and only them', async () => {
    const { dag } = await part()
    applyConfiguration(dag, { name: 'Short', expressions: {}, suppressedStepIds: ['F1'] })
    expect(dag.isEffectivelySuppressed('F1')).toBe(true)
    expect(dag.isEffectivelySuppressed('F2')).toBe(true)
    expect(dag.isEffectivelySuppressed('F3')).toBe(true)
    const { dag: other } = await part()
    applyConfiguration(other, configurationOf('short'))
    expect(other.isEffectivelySuppressed('F2')).toBe(true)
    expect(other.isEffectivelySuppressed('F3')).toBe(false)
  })

  it('refuses by name, and a refusal writes nothing', async () => {
    const cases: Array<[Parameters<typeof applyConfiguration>[1], string]> = [
      [{ name: 'Short', expressions: { width: '3' }, suppressedStepIds: [] }, 'Configuration Short sets width, which is not a parameter of this part.'],
      [{ name: 'Short', expressions: { length: '2 +' }, suppressedStepIds: [] }, 'Configuration Short sets length = 2 +, which cannot be read.'],
      [{ name: 'Short', expressions: { length: 'length*2' }, suppressedStepIds: [] }, 'Configuration Short sets length = length*2, which uses length itself.'],
      [{ name: 'Short', expressions: { length: 'half*2' }, suppressedStepIds: [] }, 'Configuration Short makes length depend on itself through other parameters.'],
      [{ name: 'Short', expressions: { length: '25' }, suppressedStepIds: ['F9'] }, 'Configuration Short switches off F9, which is not a step of this part.'],
    ]
    for (const [configuration, text] of cases) {
      const { dag } = await part()
      const before = dag.serialize()
      expect(applyConfiguration(dag, configuration)).toEqual({ ok: false, text })
      expect(dag.serialize()).toBe(before)
    }
  })

  it('a missing configuration is refused by name', () => {
    expect(documentConfiguration(definition, 'medium')).toEqual({ ok: false, text: 'Configuration medium is not in part Bracket.' })
  })

  it('slice 3: names the first pick the configuration no longer makes, face or edge', async () => {
    const { dag } = await part()
    applyConfiguration(dag, configurationOf('short'))
    const kept = 'F1:XTR:cap1', filletFace = 'F2:FIL:S1.e2'
    expect(switchedOffPick(dag, [kept, 'F3:CHM:S1.e4'])).toBeUndefined()
    expect(switchedOffPick(dag, [kept, filletFace])).toEqual({ stableId: filletFace, kind: 'face', stepId: 'F2' })
    const edge = `(${kept}${EDGE_JOIN}${filletFace})@1`
    expect(switchedOffPick(dag, [edge])).toEqual({ stableId: edge, kind: 'edge', stepId: 'F2' })
    expect(switchedOffPick(dag, ['F9:XTR:cap0']), 'a step this part does not hold is another check').toBeUndefined()
  })
})
