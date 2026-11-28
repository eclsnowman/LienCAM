import { useSyncExternalStore } from 'react'
import { getRayTraceEnabled, renderedSnapshot, subscribeRayTrace, subscribeRendered } from '../../lib/viewport/renderedPreferences'

// The react hook lives here: lib/viewport may not import react.
export function useRenderedPreferences() { return useSyncExternalStore(subscribeRendered, renderedSnapshot, renderedSnapshot) }
export function useRayTraceEnabled() { return useSyncExternalStore(subscribeRayTrace, getRayTraceEnabled, getRayTraceEnabled) }
