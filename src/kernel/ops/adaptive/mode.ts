// Owner 2026-11-19: the pack-v4 stack is the default; old is a fallback only.
// Explicit experiment settings continue to override individual stack settings.
export const ADAPTIVE_3D_NEW = import.meta.env.VITE_ADAPTIVE_3D !== 'old'

const GRADED_STACK: Readonly<Record<string, string>> = {
  LOAD_METHOD: 'bitmap',
  TRANSIT: 'budget',
  TRANSIT_VERTS: '1500',
  // P1-A3D tray 40: a transit under 2 tool diameters keeps the engine's own stay-down rules (load-graded
  // cut-through and wall step at feed); the final linker cannot cut, so it lifted 10 of them on tray 40.
  TRANSIT_MIN: '2',
  SIDE_REENTRY: 'staydown',
  LEVELS: 'predicted',
  LINK_PROOF: 'levels',
  FEED: 'levels',
  FIT: 'half',
  TAIL: 'one-proof',
  SEAM: 'edge',
  NEXT_START: 'reach',
  PEEL: 'level',
}

// Individual flags retain the pack's experimental route without changing the default route.
export const ADAPTIVE_3D_ACTIVE = ADAPTIVE_3D_NEW

export function adaptive3dSetting(name: string): string | undefined {
  if (!ADAPTIVE_3D_ACTIVE) return undefined
  return import.meta.env[`VITE_ADAPTIVE_3D_${name}`]
    ?? (ADAPTIVE_3D_NEW ? GRADED_STACK[name] : undefined)
}

// The composite and the equivalent explicit flags name the same method. Include experiment
// overrides so a saved path from one method cannot pass as a result of another method.
export const ADAPTIVE_3D_MODE_KEY = ADAPTIVE_3D_ACTIVE ? JSON.stringify(
  [...new Set([...Object.keys(GRADED_STACK), ...Object.keys(import.meta.env)
    .filter(key => key.startsWith('VITE_ADAPTIVE_3D_')).map(key => key.slice('VITE_ADAPTIVE_3D_'.length))])]
    .sort().map(key => [key, adaptive3dSetting(key)]).filter(([, value]) => value !== undefined),
) : undefined
