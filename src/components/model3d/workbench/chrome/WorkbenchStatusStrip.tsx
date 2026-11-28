// WO-3300 (UI M2 W2-7a): the status line: what the kernel, the solver and the document are doing, with Cancel.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { KernelCancelControl } from '../../runtime/KernelCancelControl'
import type { WorkbenchScope } from '../../runtime/scope'
import type { ReactElement } from 'react'

export function WorkbenchStatusLine({ w }: { w: Pick<WorkbenchScope, 'bodies' | 'debugExportError' | 'debugSceneLoadStatus' | 'documentLoadStatus' | 'exportError' | 'featureCount' | 'geometryInitFailed' | 'handleKernelCancel' | 'kernelBusySince' | 'sketchMode' | 'solverElapsedS' | 'solverState' | 'status' | 'stlBody' | 'stlInModel' | 'workbenchText'> }): ReactElement {
  const {
    bodies, debugExportError, debugSceneLoadStatus, documentLoadStatus, exportError, featureCount,
    geometryInitFailed, handleKernelCancel, kernelBusySince, sketchMode, solverElapsedS, solverState, status,
    stlBody, stlInModel, workbenchText
  } = w
  return (
      <div className="workbench-status-strip" data-testid="workbench-status-strip">
        {/* WO-091: no control lives beside this string. Operator's ruling -- a
            Retry button is the wrong solve for a user-facing product -- and
            the code agrees: recovery is automatic and bounded above, and by
            the time this text turns red three genuine attempts (fresh worker
            each) have already failed, which is exactly what a button would
            have done. What is left is an honest message, not a chore.

            WO-120 fix round: the conditional colour is authored INSIDE the
            style object (`{{ color: cond ? x : undefined }}`), not as a whole
            style object behind a ternary (`cond ? {...} : undefined`). Same
            render, but the second form is opaque to the overlay census's
            static walk -- an `undefined` arm makes the whole style attribute
            unresolvable, so the span lands as an INDETERMINATE floating
            surface and inflates the app-wide census count. The in-object form
            is this file's own idiom already (see the measure/appearance rail
            buttons above). Keep it. */}
        <span
          data-testid="solids-workbench-status"
          style={{ color: geometryInitFailed ? 'var(--text-danger)' : undefined }}
        >
          {status}
        </span>
        {/* WO-108: the constraint solver's own state, beside the workbench's --
            never inside it, because they are two different subsystems and
            merging them is how "initializing geometry kernel..." ended up
            describing a planegcs fetch for thirty seconds. Rendered ONLY when
            there is something true to say: nothing at all once the solver is
            up. No control here either, for the same reason as above -- the
            recovery is automatic and bounded, so a button would only ask the
            user to do what the app has already done three times.

            The unavailable colour is var(--warning), not --text-danger: a
            solverless workbench is degraded, not broken -- everything still
            works, sketches just commit as drawn -- and danger red beside a
            green Ready would overstate it. Deliberately NOT an invented
            --text-warning: an undefined token paints transparent, which is the
            UI-70 defect (tokens.css line 160) and would make this disclosure
            invisible, the exact failure mode this WO exists to close. */}
        {solverState !== 'ready' && (
          <span
            data-testid="solids-workbench-solver-state"
            className={solverState === 'unavailable' ? '' : 'wb-status-dim'}
            style={{ color: solverState === 'unavailable' ? 'var(--warning)' : undefined }}
          >
            {/* WO-120: 'not-started' reads the SAME as 'loading' here on
                purpose. It is the single tick between mount and the boot
                effect starting the solver -- the instant that was already
                labelled 'loading' before this WO -- and inventing a second
                pre-solver string would be churn the user reads as noise. The
                distinction exists for the ACTION SEAMS, where "nothing has
                started" and "something is in flight" lead to different
                sentences. What must never be shared is 'unavailable': that is
                the terminal one, and it is branched on FIRST so a future
                fourth state cannot fall through into it by accident. */}
            {solverState === 'unavailable'
              ? workbenchText('SolidsWorkbenchPage.sketchSolverUnavailableSketchesAreCommittedExactlyAsDrawn')
              : workbenchText('SolidsWorkbenchPage.sketchSolverLoading', { value1: String(solverElapsedS === null ? '' : ` (${solverElapsedS}s)`) })}
          </span>
        )}
        <span className="wb-status-sep" />
        <span className="wb-status-dim" data-testid="workbench-status-bodies">{workbenchText('SolidsWorkbenchPage.bodies2', { value1: String((bodies.length + (stlBody === null || stlInModel ? 0 : 1))) })}</span>
        <span className="wb-status-dim">{featureCount}{workbenchText('SolidsWorkbenchPage.features')}</span>
        <KernelCancelControl busySince={kernelBusySince} onCancel={() => { void handleKernelCancel() }} />
        {sketchMode.kind === 'package' && <span>{workbenchText('SolidsWorkbenchPage.sketchSessionActive')}</span>}
        {exportError !== null && (
          <span data-testid="workbench-export-error" style={{ color: 'var(--text-danger)' }}>
            {exportError}
          </span>
        )}
        {debugExportError !== null && (
          <span data-testid="workbench-debug-export-error" style={{ color: 'var(--text-danger)' }}>
            {debugExportError}
          </span>
        )}
        {debugSceneLoadStatus !== null && (
          <span data-testid="workbench-debug-scene-load-status" className="wb-status-dim">
            {workbenchText('SolidsWorkbenchPage.debugScene')}{debugSceneLoadStatus}
          </span>
        )}
        {documentLoadStatus !== null && (
          <span data-testid="workbench-document-load-status" className="wb-status-dim">
            {workbenchText('SolidsWorkbenchPage.model3')}{documentLoadStatus}
          </span>
        )}
      </div>
  )
}
