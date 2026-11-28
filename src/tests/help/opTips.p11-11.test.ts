// P11-11: every operation type has a two-sentence hover tip (what it does, when to use it), in
// plain words, naming no other software; the Toolpath ribbon buttons and the command list
// (search, menus) show it.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(__dirname, '../../..')
const { default: tips } = await import('../../i18n/locales/en/op-tips.p11-11')
const { opTipKey } = await import('../../help/opTips')
const { resolveMessage } = await import('../../notices')
const { registration } = await import('../../ui2/toolpath/registration')
const { OPERATION_CARD_COMMANDS, createCommandId } = await import('../../ui2/operation-card/commands')

const typesSource = readFileSync(join(root, 'src/types/index.ts'), 'utf8').split('export type OperationType =')[1].split('// CAM-1 added')[0]
const OPERATION_TYPES = [...typesSource.matchAll(/\|\s*'(\w+)'/g)].map(m => m[1])

// Product and company names of other CAM, CAD and control programs: none may show in a tip.
const OTHER_SOFTWARE = /fusion|mastercam|vcarve pro|aspire|carbide|easel|solidworks|hsm|esprit|featurecam|powermill|gibbscam|sheetcam|estlcam|cambam|meshcam|freecad|inventor|onshape|mach ?3|mach ?4|uccnc|linuxcnc|grbl|autodesk|vectric|siemens|nx cam|hypermill|worknc|bobcad|alphacam|rhino/i

describe('P11-11 operation tips', () => {
  it('names all 17 operation types', () => {
    expect(OPERATION_TYPES).toHaveLength(17)
    expect(Object.keys(tips).sort()).toEqual([...OPERATION_TYPES].sort())
  })

  it.each(OPERATION_TYPES)('%s: two plain sentences, what it does then "Use it ..."', type => {
    const tip = resolveMessage(opTipKey(type))
    expect(tip, 'the key resolves to words').not.toBe(opTipKey(type))
    const sentences = tip.split(/(?<=\.)\s+/)
    expect(sentences, tip).toHaveLength(2)
    for (const s of sentences) expect(s, 'each sentence starts upper case and ends with a full stop').toMatch(/^[A-Z].*\.$/)
    expect(sentences[1], 'the second sentence says when to use it').toMatch(/^Use it /)
    expect(tip.length, 'short enough to read on hover').toBeLessThanOrEqual(200)
    expect(tip).not.toMatch(OTHER_SOFTWARE)
  })

  it('every Toolpath ribbon type button shows its tip on hover', () => {
    const actions = (registration.ribbonGroups ?? []).flatMap(g => g.actions).filter(a => a.id.startsWith('new-') && a.id !== 'new-slot')
    expect(actions.map(a => a.id.replace(/^new-/, '')).sort()).toEqual([...OPERATION_TYPES].sort())
    for (const a of actions) expect(a.hint?.(), a.id).toBe(opTipKey(a.id.replace(/^new-/, '')))
  })

  it('every create command carries the tip as its help line (command search, menus)', () => {
    for (const type of OPERATION_TYPES) {
      const spec = OPERATION_CARD_COMMANDS.find(c => c.id === createCommandId(type))
      expect(spec?.helpKey, type).toBe(opTipKey(type))
    }
  })
})
