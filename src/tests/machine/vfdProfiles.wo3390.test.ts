// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { BUILT_IN_VFD_PROFILES } from '../../lib/machine/vfd/vfdProfiles'
import { HUANYANG_GT } from '../../lib/machine/vfd/huanyangGt'
import { customVfdLink, linkFromVfdProfile, readVfdLibrary, resetVfdLibraryProfile, saveVfdLibraryProfile } from '../../lib/machine/vfd/vfdLibrary'
import { validateVfdDefinition, type VfdDefinition } from '../../lib/machine/vfd'
import { BACKED_UP_LOCAL_STORAGE_RECORDS, readRegisteredLocalData, writeRegisteredLocalData } from '../../store/persistedKeys'
import { useCamStore, persistMerge, persistPartialize } from '../../store'
import { createShopDataBackup, restoreShopDataBackup } from '../../store/userSpaceStorage'

beforeEach(() => localStorage.clear())

describe('WO-3390 researched VFD profiles', () => {
  it('keeps the machine-proven GT defaults byte-identical, without changing commissioning', () => {
    expect(JSON.stringify(BUILT_IN_VFD_PROFILES[0].definition)).toBe(JSON.stringify(HUANYANG_GT))
    const output = linkFromVfdProfile(BUILT_IN_VFD_PROFILES[0], 'rtu')
    delete output.libraryProfileId; delete output.libraryProfileName; delete output.libraryProfileSignature
    for (const row of output.requiredParameters) delete (row as { follows?: string }).follows
    expect(JSON.stringify(output)).toBe(JSON.stringify(HUANYANG_GT))
    expect(BUILT_IN_VFD_PROFILES[0].verifiedOnHardware).toBe(true)
    expect(HUANYANG_GT).not.toHaveProperty('verified')
    expect(() => { BUILT_IN_VFD_PROFILES[0].definition.link.slaveAddress = 8 }).toThrow()
  })

  for (const profile of BUILT_IN_VFD_PROFILES) {
    it(`${profile.name}: profile -> machine -> persisted definition round-trip`, () => {
      const definition = linkFromVfdProfile(profile, 'rtu')
      expect(validateVfdDefinition(definition as VfdDefinition).errors).toEqual([])
      expect(profile.sources.every(url => url.startsWith('https://'))).toBe(true)
      expect(profile.definition.requiredParameters.length).toBeGreaterThan(0)
      const state = useCamStore.getState()
      const machine = { ...state.project.machine, id: 'vfd-roundtrip', spindleLinkDefinition: definition }
      const payload = JSON.parse(JSON.stringify(persistPartialize({ ...state, machineLibrary: [machine], project: { ...state.project, machine } })))
      const restored = persistMerge(payload, state)
      expect(restored.machineLibrary[0].spindleLinkDefinition).toEqual(definition)
      expect(restored.project.machine.spindleLinkDefinition).toEqual(definition)
      expect(JSON.parse(JSON.stringify(definition)).registers).toEqual(profile.definition.registers)
      const tcp = linkFromVfdProfile(profile, 'tcp', { transport: 'tcp', host: '192.0.2.10', tcpPort: 502, slaveAddress: 1, pollIntervalMs: 200, retryCount: 1, timeoutMs: 500 })
      expect(validateVfdDefinition(tcp as VfdDefinition).errors).toEqual([])
      expect(tcp.registers).toEqual(profile.definition.registers)
    })
  }

  it('rejects every advertised unsupported link type in the persistence boundary', () => {
    for (const transport of ['analog-voltage', 'analog-current', 'EtherNet/IP', 'Profibus', 'Profinet']) {
      const definition = linkFromVfdProfile(BUILT_IN_VFD_PROFILES[0], 'rtu')
      Object.assign(definition.link, { transport })
      expect(validateVfdDefinition(definition as VfdDefinition).ok).toBe(false)
      expect(() => saveVfdLibraryProfile(definition, 'Unsupported')).toThrow()
    }
    expect(readVfdLibrary()).toEqual([])
    expect(validateVfdDefinition(customVfdLink('rtu') as VfdDefinition).ok).toBe(false)
  })

  it('duplicates, edits, reloads and resets user profiles without mutating defaults or machine snapshots', () => {
    const original = JSON.stringify(BUILT_IN_VFD_PROFILES)
    const machine = linkFromVfdProfile(BUILT_IN_VFD_PROFILES[0], 'rtu')
    const duplicate = saveVfdLibraryProfile(machine, 'My GT')
    const copy = linkFromVfdProfile(duplicate, 'rtu')
    if (copy.link.transport !== 'rtu') throw new Error('RTU expected')
    copy.link.baud = 38400
    saveVfdLibraryProfile(copy, 'My GT tuned', duplicate.id)
    expect(readVfdLibrary()[0].definition.link).toMatchObject({ baud: 38400 })
    expect(machine.link).toMatchObject({ baud: 19200 })
    expect(readVfdLibrary()[0].verifiedOnHardware).toBe(false)
    expect(resetVfdLibraryProfile(duplicate.id).definition).toEqual(HUANYANG_GT)
    expect(JSON.stringify(BUILT_IN_VFD_PROFILES)).toBe(original)
    expect(BACKED_UP_LOCAL_STORAGE_RECORDS).toContainEqual(expect.objectContaining({ key: expect.any(String), collectionId: 'shared-libraries', count: 'value' }))
  })

  it('preserves an unreadable library instead of saving defaults over it', () => {
    writeRegisteredLocalData('vfdLibrary', 'broken-json')
    expect(() => saveVfdLibraryProfile(linkFromVfdProfile(BUILT_IN_VFD_PROFILES[0], 'rtu'), 'My GT')).toThrow()
    expect(readRegisteredLocalData('vfdLibrary')).toBe('broken-json')
  })

  it('carries the edited VFD library through Backup and restore to another PC', async () => {
    saveVfdLibraryProfile(linkFromVfdProfile(BUILT_IN_VFD_PROFILES[0], 'rtu'), 'My portable GT')
    const raw = readRegisteredLocalData('vfdLibrary')
    const registry = await import('../../store/persistedKeys')
    const source = new Map<string, string>([
      [registry.PERSISTED_USER_DATA_REGISTRY.activeProject.key, JSON.stringify({ state: {}, version: 6 })],
      [registry.PERSISTED_USER_DATA_REGISTRY.vfdLibrary.key, raw!],
    ])
    const storage = (values: Map<string, string>) => ({ getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value) }, removeItem: (key: string) => { values.delete(key) } })
    const backup = await createShopDataBackup({ durableStorage: null, legacyStorage: storage(source) })
    expect(JSON.parse(backup.text).content.manifest.find((row: { id: string }) => row.id === 'shared-libraries').itemCount).toBe(1)
    const target = new Map<string, string>()
    await restoreShopDataBackup(backup.text, { durableStorage: null, legacyStorage: storage(target) })
    expect(target.get(registry.PERSISTED_USER_DATA_REGISTRY.vfdLibrary.key)).toBe(raw)
  })
})
