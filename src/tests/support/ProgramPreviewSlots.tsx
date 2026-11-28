import { PreviewContent } from '../../components/machine/programPreviewContent'
import type { ComponentProps } from 'react'
import type { ProgramPreview } from '../../components/machine/ProgramPreview'

// ADR-0040 / #684: New UI Control puts its program bar inside the preview.
// Replace only the canvas seam, retaining the production controls passed to it.
// The owner 11-20: the hold card slot also carries the run-from-line box (it sits in the 3D display).
export function ProgramPreviewSlots(props: ComponentProps<typeof ProgramPreview> = {}) {
  return <div data-testid="program-preview-stub">
    {props.content ? <>{(['loadControls', 'notesControls', 'holdCard', 'programReadouts', 'programControls', 'programError'] as const)
      .map(field => <PreviewContent key={field} store={props.content!} field={field} />)}</>
      : <>{props.loadControls}{props.notesControls}{props.holdCard}{props.programReadouts}{props.programControls}{props.programError}</>}
  </div>
}
