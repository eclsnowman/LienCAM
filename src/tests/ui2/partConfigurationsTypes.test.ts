// @vitest-environment jsdom
//
// Part configurations on the WO-3356 types: the screens' configurations are the PartDefinition's
// `configurations` / `defaultConfigurationId` and PartConfiguration itself, so what the screens make
// feeds the part-configuration functions (src/lib/project/partConfigurations.ts) unchanged. The
// type checks below fail `tsc -b` on the old stub, whose PartConfiguration was its own type.
import { beforeEach, describe, expect, it } from 'vitest'
import { resolveConfiguration } from '../../lib/project/partConfigurations'
import type { PartConfiguration as SharedConfiguration, PartDefinition, PartInstance } from '../../types/partConfigurations'
import { newConfiguration, setOf, setOverride, setStepOn } from '../../ui2/model/configurations/actions'
import { resetConfigurations, type ConfigState, type PartConfiguration, type PartConfigurationSet } from '../../ui2/model/configurations/state'

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false

describe('part configurations use the WO-3356 types', () => {
  beforeEach(() => resetConfigurations())

  it('the screens hold PartConfiguration, the PartDefinition fields and PartInstance.configurationId', () => {
    const configuration: Same<PartConfiguration, SharedConfiguration> = true
    const set: Same<PartConfigurationSet, Pick<PartDefinition, 'configurations' | 'defaultConfigurationId'>> = true
    const instance: Same<ConfigState['instances'][string], PartInstance['configurationId']> = true
    expect([configuration, set, instance]).toEqual([true, true, true])
  })

  it('a configuration made in the screens resolves through the part-configuration functions', () => {
    const id = newConfiguration('m-plate')
    setOverride('m-plate', id, 'param:thick', '15')
    setStepOn('m-plate', id, 'f-hole', false)
    const definition: PartDefinition = {
      id: 'm-plate', name: 'Plate', history: { modelItemId: 'm-plate' }, revision: 0,
      params: [{ id: 'param:thick', name: 'thick', expression: '10' }, { id: 'param:width', name: 'width', expression: '80' }],
      ...setOf('m-plate'),
    }
    const history = { steps: [{ id: 'f-hole', name: 'Hole', consumes: [] }, { id: 'f-chamfer', name: 'Chamfer', consumes: ['f-hole'] }] }
    const made = resolveConfiguration(definition, id, history)
    const base = resolveConfiguration(definition, definition.defaultConfigurationId, history)
    if (!made.ok || !base.ok) throw new Error('not resolved')
    expect(made.resolved.expressions).toEqual({ thick: '15', width: '80' })
    expect(made.resolved.suppressed.map(s => s.stepId)).toEqual(['f-hole', 'f-chamfer'])
    expect(base.resolved.expressions).toEqual({ thick: '10', width: '80' })
    expect(base.resolved.suppressed).toEqual([])
  })
})
