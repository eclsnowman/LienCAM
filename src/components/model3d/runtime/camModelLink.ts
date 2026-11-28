// WO-3300 (UI M2 W2-7a): the runtime's one link to the CAM engine (the page's own two engine imports, moved here).
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { selectBodiesToDerive, findModelBodyGeometryRow, type DerivedModelBody } from '../../../lib/cam/modelBodyAdapter'
import type { BodyResolution } from '../../../lib/cam/modelReferenceResolution'
import { referenceStableIds } from '../../../lib/cam/modelReferenceResolution'

export { selectBodiesToDerive, findModelBodyGeometryRow, referenceStableIds }
export type { DerivedModelBody, BodyResolution }
