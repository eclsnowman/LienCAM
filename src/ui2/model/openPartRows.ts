// Design redo step 2 (one part on screen): the open part's 2D sketches, for the Browser's lists.
import { useSketchEntryCandidates } from '../../components/modals/SketchEntryModal'
import type { SketchEntryCandidate } from '../../lib/sketch/entryChooser'
import { useCamStore } from '../../store'
import { partOfSketchRow, useOpenPartId } from './openPart'

/** Design redo step 2: the 2D sketches of the open part only (none while no part is open), so the
 *  Browser never lists another part's sketches. */
export function useOpenPartSketchRows(): readonly SketchEntryCandidate[] {
  const rows = useSketchEntryCandidates()
  const openId = useOpenPartId()
  const geometry = useCamStore(s => s.project.geometry)
  const modelItems = useCamStore(s => s.project.modelItems)
  if (openId === null) return []
  return rows.filter(r => partOfSketchRow({ geometry, modelItems }, r.geoId, r.layerId) === openId)
}
