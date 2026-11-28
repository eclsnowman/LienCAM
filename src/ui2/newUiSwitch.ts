// WO-3463: read-only compatibility for shared UI and the independently owned sketch package.
// The New UI is the only UI. This module has no switch, persistence or query override.
export function isNewUiOn(): boolean { return true }
export function useNewUi(): boolean { return true }
export function subscribeNewUi(_listener: () => void): () => void { return () => {} }
