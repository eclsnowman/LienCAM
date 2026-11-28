import { readRegisteredLocalData, writeRegisteredLocalData } from '../../store/persistedKeys'
import { clampExposure, DEFAULT_RENDERED_ENVIRONMENT, RENDERED_ENVIRONMENTS, type RenderedEnvironmentId } from './renderedEnvironments'

// Only the chosen look, its light and exposure are session-owned. Material and finish belong to each part.
export interface RenderedPreferences {
  readonly enabled: boolean
  readonly environment: RenderedEnvironmentId
  /** Stops; 0 leaves the Rendered look as it was. */
  readonly exposure: number
}
let preferences: RenderedPreferences = { enabled: false, environment: DEFAULT_RENDERED_ENVIRONMENT, exposure: 0 }
const listeners = new Set<() => void>()
export const subscribeRendered = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const snapshot = () => preferences
export const renderedSnapshot = snapshot
function publish() { for (const listener of listeners) listener() }

// Experimental (P2-19): the ray-traced Rendered look. Off by default; kept on this computer.
function readRayTrace() { try { return readRegisteredLocalData('renderedRayTrace') === '1' } catch { return false } }
let rayTrace = readRayTrace()
const rayTraceListeners = new Set<() => void>()
export function getRayTraceEnabled() { return rayTrace }
export function setRayTraceEnabled(on: boolean) {
  if (on === rayTrace) return
  rayTrace = on
  try { writeRegisteredLocalData('renderedRayTrace', on ? '1' : '0') } catch { /* private window: this session only */ }
  for (const listener of rayTraceListeners) listener()
}
export const subscribeRayTrace = (listener: () => void) => { rayTraceListeners.add(listener); return () => { rayTraceListeners.delete(listener) } }

function update(next: Partial<RenderedPreferences>) {
  const merged = { ...preferences, ...next }
  if (merged.enabled === preferences.enabled && merged.environment === preferences.environment && merged.exposure === preferences.exposure) return
  preferences = merged; publish()
}
export function setRenderedEnabled(enabled: boolean) { update({ enabled }) }
export function setRenderedEnvironment(environment: RenderedEnvironmentId) {
  if ((RENDERED_ENVIRONMENTS as readonly string[]).includes(environment)) update({ environment })
}
export function setRenderedExposure(stops: number) { update({ exposure: Math.round(clampExposure(stops) * 100) / 100 }) }
export function getRenderedPreferences() { return preferences }
