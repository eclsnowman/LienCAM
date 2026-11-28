// The Form palette's shared pieces: which segment counts each starter reads, the cage's counts in
// words, and whether the cage has an opening. The old page's docked palette (FormPanel) and the New
// UI's Properties card (FormCard) both use them.

import { textFor } from '../../../i18n'
import type { StarterKind } from '../../../form/starters'

const workbenchText = textFor('sketch-and-model-workbench')

/** Which segment counts each starter reads, and what they are called. */
export const SEGMENT_FIELDS: Record<StarterKind, Array<{ axis: 'x' | 'y' | 'z'; label: string; min: number }>> = {
  box: [{ axis: 'x', label: 'X', min: 1 }, { axis: 'y', label: 'Y', min: 1 }, { axis: 'z', label: 'Z', min: 1 }],
  cylinder: [{ axis: 'x', get label() { return workbenchText('FormPanel.around') }, min: 3 }, { axis: 'z', get label() { return workbenchText('FormPanel.along') }, min: 1 }],
  sphere: [{ axis: 'x', get label() { return workbenchText('FormPanel.perSide') }, min: 1 }],
  torus: [{ axis: 'x', get label() { return workbenchText('FormPanel.around') }, min: 3 }, { axis: 'z', get label() { return workbenchText('FormPanel.tube') }, min: 3 }],
  plane: [{ axis: 'x', label: 'X', min: 1 }, { axis: 'y', label: 'Y', min: 1 }],
}
export const MAX_SEGMENTS = 32

export function plural(n: number, word: 'point' | 'edge' | 'face' | 'creased edge' | 'weighted edge'): string {
  const keys = {
    point: ['FormPanel.pointCount', 'FormPanel.pointsCount'],
    edge: ['FormPanel.edgeCount', 'FormPanel.edgesCount'],
    face: ['FormPanel.faceCount', 'FormPanel.facesCount'],
    'creased edge': ['FormPanel.creasedEdgeCount', 'FormPanel.creasedEdgesCount'],
    'weighted edge': ['FormPanel.weightedEdgeCount', 'FormPanel.weightedEdgesCount'],
  } as const
  return workbenchText(keys[word][n === 1 ? 0 : 1], { n })
}

/** An opening (an edge with one face) is what Thicken closes. */
export function hasOpening(cage: { faces: number[][] }): boolean {
  const uses = new Map<string, number>()
  for (const f of cage.faces) for (let i = 0; i < f.length; i++) {
    const a = f[i], b = f[(i + 1) % f.length]
    const k = a < b ? `${a}:${b}` : `${b}:${a}`
    uses.set(k, (uses.get(k) ?? 0) + 1)
  }
  for (const n of uses.values()) if (n === 1) return true
  return false
}
