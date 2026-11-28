import { expect, it } from 'vitest'
import { HUANYANG_GT, canonicalVfdDefinitionJson, parseVfdDefinition, VFD_MODEL_TEMPLATES, vfdLinkFromTemplate } from '../../lib/machine/vfd'
import { readDeclaredVfdDefinition } from '../../lib/machine/bridgeTransport'

it('P3-14 definitions, saved text, imports and bridge readbacks omit the retired verification field', () => {
  // Owner 2026-11-23: remove the label; ADR-0040 requires no legacy migration.
  expect(HUANYANG_GT).not.toHaveProperty('verified')
  const definition = vfdLinkFromTemplate(VFD_MODEL_TEMPLATES[0].id, 'p3-14-machine')!
  expect(definition).not.toHaveProperty('verified')
  const text = canonicalVfdDefinitionJson(HUANYANG_GT)
  expect(JSON.parse(text)).not.toHaveProperty('verified')
  const imported = parseVfdDefinition(JSON.stringify({ ...JSON.parse(text), verified: true }))
  expect(imported.ok).toBe(true)
  expect(imported.definition).not.toHaveProperty('verified')
  // Older bridge executables can still echo their retired schema member.
  const readback = readDeclaredVfdDefinition({ ...definition, verified: true })
  expect(readback.refusal).toBeNull()
  expect(readback.definition).not.toHaveProperty('verified')
  expect(readback.definition?.link).toEqual(definition.link)
})
