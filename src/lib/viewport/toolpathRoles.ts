// WO-3297: the move roles the played toolpath really draws (the viewer's legend list), the one
// answer the legend chip and the Simulate Show card share. Cached per project object.
import type { Project } from '../../types'
import { collectToolpathSections } from '../cam/nesting/nestRuntime'
import { selectEnabledOperations } from '../cam/operationSuppression'
import { moveRole } from './toolpathSegments'

let cachedFor: Project | null = null
let cached: readonly string[] = []

/** The roles with a real rendered segment for the matched operations of the active setup. A
 *  synthetic rapid joins separate sections, so Rapid counts when more than one section is drawn. */
export function toolpathRolesPresent(project: Project): readonly string[] {
  if (cachedFor === project) return cached
  const setup = project.setups.find(st => st.id === project.activeSetupId)
  const present = new Set<string>()
  if (setup) {
    const operations = selectEnabledOperations(setup.operations, project.activeOperationId)
    const sections = collectToolpathSections(operations, project.geometry, project.nests, { project, setup })
    for (const section of sections) for (const move of section.moves) present.add(moveRole(move))
    if (sections.length > 1) present.add('rapid')
  }
  cachedFor = project
  cached = [...present]
  return cached
}
