// V2-CONTACT-AO: the Contact shading option, session-owned like Rendered. Off by default:
// with it off every viewport draws exactly as before (baked vertex AO only).
let preferences = { enabled: false }
const listeners = new Set<() => void>()
export function subscribeContactShading(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } }
const snapshot = () => preferences
export function contactShadingEnabled() { return preferences.enabled }
export function setContactShadingEnabled(enabled: boolean) {
  if (enabled === preferences.enabled) return
  preferences = { ...preferences, enabled }
  for (const listener of listeners) listener()
}
export const contactShadingSnapshot = snapshot
