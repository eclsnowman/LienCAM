// WO-3300 (UI M2 W2-7a): the old page's console above its status line.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { BottomConsole } from '../../../panels/BottomConsole'
import type { ReactElement } from 'react'

export function WorkbenchConsole(): ReactElement {
  return (
    <>
      {/* WO UI-17 (criterion 3, Operator Q1 answer: "the bottom bar is needlessly
          large ... make that compact by default, more information dense and
          match our brand/software look and feel"): a one-line token'd status
          strip, alongside the Bottom Console at its CAM default -- a
          collapsed strip, expansion one click away (defaultExpanded
          dropped). BK-117(1): CAM stacks BottomConsole ABOVE the status strip
          (App.tsx:145-155); this page had them inverted -- same DOM order now. */}
      <BottomConsole />
    </>
  )
}
