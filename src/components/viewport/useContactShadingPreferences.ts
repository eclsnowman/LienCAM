import { useSyncExternalStore } from 'react'
import { contactShadingSnapshot, subscribeContactShading } from '../../lib/viewport/contactShadingPreferences'

// The react hook lives here: lib/viewport may not import react.
export function useContactShadingPreferences() { return useSyncExternalStore(subscribeContactShading, contactShadingSnapshot, contactShadingSnapshot) }
