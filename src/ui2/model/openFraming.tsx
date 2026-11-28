// ONE-PART-EDITOR (11-02 workflow walk): a 2D part opened in a small isometric view, its outline
// off in a corner, and nothing framed it (the camera frames only the first body, and a 2D part has
// none). Once a part finishes opening, a part with steps but no body is looked at straight down
// (Top) and fitted. A 3D part keeps today's opening (its first body frames it).
import { useEffect, useRef } from 'react'
import { useModelActions, useModelSnapshot, type ModelActions, type ModelSnapshot } from './modelPort'

/** What to do when a part has just finished opening: 'top' for a 2D part, 'iso' for a new part
 *  that has only its origin planes (review B-09: it opened straight down, where XZ and YZ are
 *  edge-on and cannot be picked for its first sketch), null otherwise. */
export function openingView(snap: ModelSnapshot): 'top' | 'iso' | null {
  if (snap.loading === true) return null
  if (snap.features.length > 0 && snap.bodies.length === 0 && snap.features.every(f => f.genesis)) return 'iso'
  return snap.features.length > 0 && snap.bodies.length === 0 ? 'top' : null
}

/** Once per opened part: a 2D part opens looking straight at its sketch, fitted. */
export function useOpenFraming(partId: string | undefined, snap: ModelSnapshot, act: ModelActions): void {
  const framed = useRef<string | undefined>(undefined)
  const view = openingView(snap)
  const settled = snap.loading !== true && snap.features.length > 0
  useEffect(() => {
    if (partId === undefined || framed.current === partId || !settled) return
    framed.current = partId
    if (view === null) return
    act.setCameraView?.(view)
    // the sketch outlines draw in the same pass that ends the opening; fit once they are in
    window.setTimeout(() => act.fitView?.(), 120)
  }, [partId, settled, view, act])
}

/** Review B-18: the 3D features that grow a body out of a sketch; their preview and distance arrow
 *  are edge-on from straight above. */
const SOLID_FROM_SKETCH: ReadonlySet<string> = new Set(['extrude', 'revolve', 'sweep', 'loft'])

/** True when the camera looks straight down (its forward axis within about 8 degrees of -Z). */
export function looksStraightDown(q: readonly [number, number, number, number] | null | undefined): boolean {
  if (!q) return false
  const [x, y] = q
  // the camera's forward (0, 0, -1) turned by q; only its Z matters
  const fz = -(1 - 2 * (x * x + y * y))
  return fz < -0.99
}

/** Review B-18: after Finish sketch the view stayed straight down, so a new Extrude's preview and
 *  arrow were edge-on. A new solid-from-sketch feature started while the camera looks straight
 *  down turns the view to Iso; any other view is left as the operator set it. */
export function useFeatureFraming(snap: ModelSnapshot, act: ModelActions): void {
  const running = snap.running
  const key = running !== null && running.mode === 'create' && SOLID_FROM_SKETCH.has(running.kind) ? running.kind : null
  const last = useRef<string | null>(null)
  useEffect(() => {
    const started = key !== null && last.current !== key
    last.current = key
    if (started && looksStraightDown(act.cameraQuaternion?.())) act.setCameraView?.('iso')
  }, [key, act])
}

/** Mounted beside the part view; draws nothing. */
export function OpenFraming({ partId }: { partId: string | undefined }) {
  const snap = useModelSnapshot()
  const act = useModelActions()
  useOpenFraming(partId, snap, act)
  useFeatureFraming(snap, act)
  return null
}
