// WO-3300 (UI M2 W2-7a): the workbench root: its frame and the input block while a feature is being adopted.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import type { WorkbenchScope } from '../scope'
import type { ReactElement, ReactNode } from 'react'

export function WorkbenchRoot({ w, children }: { w: Pick<WorkbenchScope, 'blockWorkbenchInteractionDuringFeatureAdoption' | 'chamferAdoptionPending' | 'embedded' | 'featureAdoptionPending' | 'resizeHoleAdoptionPending' | 'shellAdoptionPending'>; children: ReactNode }): ReactElement {
  const {
    blockWorkbenchInteractionDuringFeatureAdoption, chamferAdoptionPending, embedded, featureAdoptionPending,
    resizeHoleAdoptionPending, shellAdoptionPending
  } = w
  return (
    <div
      data-testid="solids-workbench-root"
      aria-busy={featureAdoptionPending}
      data-chamfer-adoption-pending={chamferAdoptionPending ? 'true' : undefined}
      data-shell-adoption-pending={shellAdoptionPending ? 'true' : undefined}
      data-resize-hole-adoption-pending={resizeHoleAdoptionPending ? 'true' : undefined}
      onBlurCapture={blockWorkbenchInteractionDuringFeatureAdoption}
      onChangeCapture={blockWorkbenchInteractionDuringFeatureAdoption}
      onClickCapture={blockWorkbenchInteractionDuringFeatureAdoption}
      onContextMenuCapture={blockWorkbenchInteractionDuringFeatureAdoption}
      onDoubleClickCapture={blockWorkbenchInteractionDuringFeatureAdoption}
      onDragStartCapture={blockWorkbenchInteractionDuringFeatureAdoption}
      onDragOverCapture={blockWorkbenchInteractionDuringFeatureAdoption}
      onDropCapture={blockWorkbenchInteractionDuringFeatureAdoption}
      onInputCapture={blockWorkbenchInteractionDuringFeatureAdoption}
      onKeyDownCapture={blockWorkbenchInteractionDuringFeatureAdoption}
      onPointerDownCapture={blockWorkbenchInteractionDuringFeatureAdoption}
      onPointerUpCapture={blockWorkbenchInteractionDuringFeatureAdoption}
      onSubmitCapture={blockWorkbenchInteractionDuringFeatureAdoption}
      // WO INT-13A-R2: `embedded` (App's 3D modeling workspace host, see the prop's own doc comment on
      // SolidsWorkbenchPageProps) makes this root a `flex:1` column child that fills whatever
      // space App leaves below its top toolbar + workspace bar, instead of the legacy
      // `position:fixed; inset:0` full-viewport root the standalone ?lab3d=1&workbench=1 route
      // (mountLab3DPage.ts, no `embedded` prop) still uses unchanged.
      style={embedded ? {
        position: 'relative',
        flex: '1 1 auto',
        width: '100%',
        minHeight: 0,
        minWidth: 0,
        // B-03: clip, not hidden. A hidden box still scrolls when a focused child (the sketch text
        // input near the bottom edge on a large screen) is pulled into view, which shifted the whole
        // part editor up while typing; a clipped box never scrolls.
        overflow: 'clip',
        display: 'flex',
        // WO UI-13B: column so the bottom strip + BottomConsole (plain flex
        // children) dock below the panel/viewport/rail row.
        flexDirection: 'column',
        background: 'var(--surface-page)',
        color: 'var(--text-primary)',
        fontFamily: 'var(--font-ui)',
        fontSize: 'var(--font-size-md)',
        lineHeight: 1.5,
      } : {
        position: 'fixed',
        inset: 0,
        display: 'flex',
        // WO UI-13B: column so the bottom strip + BottomConsole (plain flex
        // children) dock below the panel/viewport/rail row.
        flexDirection: 'column',
        background: 'var(--surface-page)',
        color: 'var(--text-primary)',
        fontFamily: 'var(--font-ui)',
        fontSize: 'var(--font-size-md)',
        lineHeight: 1.5,
      }}
    >
      {children}
    </div>
  )
}
