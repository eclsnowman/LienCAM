import { readRegisteredLocalData, writeRegisteredLocalData } from '../../../store/persistedKeys'
import type { MachineSpindleLinkDefinition } from '../../../types'
import { BUILT_IN_VFD_PROFILES, type VfdProfile } from './vfdProfiles'
import { validateVfdDefinition, type VfdDefinition, type VfdLink } from './vfdDefinition'

export interface UserVfdProfile extends VfdProfile { defaultProfileId?: string }
const listeners = new Set<() => void>()
const changed = () => { for (const notify of listeners) notify() }
export const subscribeVfdLibrary = (notify: () => void) => { listeners.add(notify); return () => { listeners.delete(notify) } }
export const vfdLibrarySnapshot = () => readRegisteredLocalData('vfdLibrary')

export function readVfdLibrary(): UserVfdProfile[] {
  const raw = readRegisteredLocalData('vfdLibrary')
  if (raw === null) return []
  const parsed: unknown = JSON.parse(raw)
  if (!Array.isArray(parsed) || parsed.some(p => !p || typeof p.id !== 'string' || typeof p.name !== 'string'
    || !Array.isArray(p.sources) || !p.sources.every((s: unknown) => typeof s === 'string')
    || !p.definition || !validateVfdDefinition(p.definition).ok)) {
    throw new Error('The saved VFD library could not be read. Its stored copy has been preserved.')
  }
  return parsed as UserVfdProfile[]
}

export function vfdSettingsSignature(definition: VfdDefinition | MachineSpindleLinkDefinition): string {
  const { libraryProfileId: _id, libraryProfileName: _name, libraryProfileSignature: _signature,
    provenance: _provenance, ...settings } = definition as MachineSpindleLinkDefinition
  return JSON.stringify(settings)
}

/** Embedded snapshots keep today's machine files independent of a library on another PC. */
export function linkFromVfdProfile(profile: VfdProfile, transport: VfdLink['transport'], currentLink?: VfdLink): MachineSpindleLinkDefinition {
  const copy = structuredClone(profile.definition) as MachineSpindleLinkDefinition
  if (transport === 'tcp') {
    copy.link = { transport, host: currentLink?.transport === 'tcp' ? currentLink.host : '',
      tcpPort: currentLink?.transport === 'tcp' ? currentLink.tcpPort : 502,
      slaveAddress: copy.link.slaveAddress, pollIntervalMs: copy.link.pollIntervalMs,
      timeoutMs: copy.link.timeoutMs, retryCount: copy.link.retryCount }
  }
  if (profile.id === 'huanyang-gt') {
    copy.requiredParameters = copy.requiredParameters.map(row => ({ ...row,
      ...({ 'PC.00': { follows: 'slaveAddress' }, 'PC.01': { follows: 'baud' }, 'PC.02': { follows: 'framing' } }[row.parameter] ?? {}) }))
  }
  copy.libraryProfileId = profile.id
  copy.libraryProfileName = profile.name
  copy.libraryProfileSignature = vfdSettingsSignature(copy)
  return copy
}

/** Never overwrite the built-in originals. A changed entry is not hardware verified. */
export function saveVfdLibraryProfile(definition: MachineSpindleLinkDefinition, name: string, overwriteId?: string): UserVfdProfile {
  const validation = validateVfdDefinition(definition as VfdDefinition)
  if (!validation.ok) throw new Error(validation.errors.map(e => e.sentence).join(' '))
  if (!name.trim()) throw new Error('Give the VFD profile a name.')
  const existing = readVfdLibrary()
  const previous = existing.find(p => p.id === overwriteId)
  const id = previous?.id ?? `user-vfd-${globalThis.crypto.randomUUID()}`
  const original = [...BUILT_IN_VFD_PROFILES, ...existing].find(p => p.id === definition.libraryProfileId)
  const copy = structuredClone(definition)
  delete copy.libraryProfileId; delete copy.libraryProfileName; delete copy.libraryProfileSignature
  copy.provenance = { kind: 'user', source: original?.sources.join('\n') || definition.provenance.source }
  const profile: UserVfdProfile = { id, name: name.trim(), definition: copy as VfdDefinition,
    verifiedOnHardware: false, sources: original?.sources ?? [],
    defaultProfileId: previous?.defaultProfileId ?? (original && 'defaultProfileId' in original
      ? (original as UserVfdProfile).defaultProfileId : original?.id) }
  writeRegisteredLocalData('vfdLibrary', JSON.stringify([...existing.filter(p => p.id !== id), profile]))
  changed()
  return profile
}

export function resetVfdLibraryProfile(id: string): UserVfdProfile {
  const profiles = readVfdLibrary()
  const profile = profiles.find(p => p.id === id)
  const original = BUILT_IN_VFD_PROFILES.find(p => p.id === profile?.defaultProfileId)
  if (!profile || !original) throw new Error('This profile has no built-in default.')
  const reset: UserVfdProfile = { ...profile, definition: structuredClone(original.definition), verifiedOnHardware: false }
  writeRegisteredLocalData('vfdLibrary', JSON.stringify(profiles.map(p => p.id === id ? reset : p)))
  changed()
  return reset
}

/** Blank register addresses are deliberate. A custom map cannot be saved until filled. */
export function customVfdLink(transport: VfdLink['transport'], current?: VfdLink): MachineSpindleLinkDefinition {
  const d = linkFromVfdProfile(BUILT_IN_VFD_PROFILES[0], transport, current)
  d.id = 'custom-vfd'; d.name = 'Custom VFD'
  delete d.libraryProfileId; delete d.libraryProfileName; delete d.libraryProfileSignature
  d.provenance = { kind: 'edited-here' }
  d.registers = { command: { address: NaN, count: 1 },
    setpoint: { address: NaN, count: 1, scale: '', encode: { round: 'nearest', min: 0, max: 65535 } },
    runState: { address: NaN, count: 1, values: [] }, status: { address: NaN, count: 1 } }
  d.commands = { style: 'value', values: { runCw: NaN, runCcw: NaN, stop: NaN } }
  d.resetSequence = []; d.status = []; d.requiredParameters = []; d.constants = {}
  d.fault = { kind: 'nonZero' }; d.notes = ''
  return d
}
