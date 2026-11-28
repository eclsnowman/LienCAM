// WO-3300 (UI M2 W2-7a): the workbench page props.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.
import type { GeomClient } from '../../../geom'
import type { Sketch3dSolveService } from '../../../sketch3d'
import type { DebugSceneExport } from '../debugScene'
import type { CreatePushPullGizmoTestDriver } from '../gizmos'
import type { CreateSceneRuntime } from '../sceneRuntime'
import type { GeometryBootPolicy } from './geometryBoot'

export interface SolidsWorkbenchPageProps {
  createClient?: () => GeomClient
  createSceneRuntime?: CreateSceneRuntime
  /** WO-091: override the boot timeout/attempt/backoff policy. Tests set
   *  millisecond values so the REAL recovery loop runs, rather than faking it. */
  geometryBootPolicy?: GeometryBootPolicy
  /** WO-108: the same injection-seam contract as createClient, for the OTHER
   *  wasm subsystem on the boot path. WO-091's section 1 was entirely about
   *  this call and there was no way to make it fail from a test, which is a
   *  large part of why its blocker survived a capture, an audit and a review.
   *  Defaults to the real createSketch3dSolveService. */
  createSolveService?: () => Promise<Sketch3dSolveService>
  /** WO UI-5/UI-57: same injection-seam contract as createClient/
   *  createSceneRuntime above -- lets a test drive the push/pull gizmo's
   *  drag sequence through PushPullGizmoTestDriver instead of real DOM
   *  pointer events + raycasting (jsdom lacks setPointerCapture; mount/
   *  attach alone is jsdom-safe, see PushPullGizmo.tsx's own header
   *  rationale, but this page has no other seam to reach the gizmo's
   *  simulateDrag/simulateDragEnd from outside). Defaults to undefined (the
   *  real pointer-event path), so production behavior is unchanged. */
  createPushPullTestDriver?: CreatePushPullGizmoTestDriver
  /** WO UI-24: boot the page from a debug-export snapshot instead of a blank document -- the
   *  REPLAY half of the debug-export channel. Applied ONCE, at construction (same lazy-ref-init
   *  seam every other document object below uses): the dag is restored from
   *  `initialDebugScene.dag` instead of seeded blank, and an effect (mount boot, below) applies
   *  camera/display-mode/plane-visibility and forces a full kernel recompute once the client is
   *  ready. Undefined (the default) boots exactly as before -- additive only, no existing caller's
   *  behavior changes. Mounting a FRESH page with this prop (rather than hot-swapping an
   *  already-mounted one's dag) is deliberate: every other object here (scheduler/history/
   *  paramTable/bridge session) is itself constructed once, from `dag`, at mount -- a live swap
   *  would desync them from a dag object they never saw. */
  initialDebugScene?: DebugSceneExport
  /** WO INT-13A-R2: the App host mounts this page BELOW its own top toolbar + workspace bar
   *  (both z-index 100 -- see app.css), so the page's root must participate in that flex column
   *  instead of covering the full viewport itself. `embedded` (default false/undefined) switches
   *  the root from the legacy full-viewport `position:fixed; inset:0` to a `flex:1` column child
   *  that fills whatever space App leaves below its own chrome. The standalone `?lab3d=1&workbench=1`
   *  route (mountLab3DPage.ts) renders this page with NO host chrome above it, so it never sets
   *  this prop and keeps the original full-bleed fixed root unchanged. */
  embedded?: boolean
  /** WO INT-17C Stage C1 step 5 (preflight extraction-order step 5): the
   *  Model Item this mount's document/generation/autosave are keyed on.
   *  Defaults to `LEGACY_MODEL_ITEM_ID` -- every existing caller keeps
   *  omitting this prop, so it keeps landing on the same single registry
   *  entry it always implicitly owned (externally unchanged behavior,
   *  step 4's own strangler contract one layer up). A future multi-item
   *  host (Stage C1 step 6's "New Model Item" UI) passes a real id here to
   *  mount a DIFFERENT item's document without disturbing this one's. */
  modelItemId?: string
}
