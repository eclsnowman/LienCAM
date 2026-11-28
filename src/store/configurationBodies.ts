// B-05 slice 3b: the body rows of one configuration of a part, made headlessly.
//
// A configuration is a view of the part's one history (src/doc/configuration.ts). Its rows come from
// the SAME pipeline as every other syncModelBodies input (Architect condition): the part's saved
// document is replayed through the headless replay the background reference check already uses
// (lib/cam replayDocumentHeadless, which applies the configuration to its own working copy), each
// live body is tessellated with the workbench's two-phase pass (progressiveTessellate into a
// ModelGeometryCache, the cache the Model screen uses), and the live list and rows are gathered by lib/model3d/modelBodySyncInput,
// exactly as the live workbench gathers them. With no configuration this is the default rows.
//
// Fail loud (ADR-0003): no saved document, a configuration that cannot apply, or a body that cannot
// be rebuilt in this configuration refuses with the reason; nothing half-made is returned.
import { collectDocumentArchive } from '../doc/documentHolder'
import type { DocumentConfiguration } from '../doc/configuration'
import { loadDocumentArchive } from '../doc/persist'
import { describeHeadlessFailure, replayDocumentHeadless } from '../lib/cam/modelBodyHoleRecognition'
import type { ModelBodySyncInput } from '../lib/cam/modelBodyAdapter'
import { ModelGeometryCache } from '../viewport3d/ModelGeometryCache'
import { progressiveTessellate } from '../viewport3d/progressiveTessellate'
import { derivedModelBodies, liveModelBodies } from '../lib/model3d/modelBodySyncInput'

export async function configurationBodiesHeadless(
  modelItemId: string,
  configuration?: DocumentConfiguration,
): Promise<ModelBodySyncInput> {
  const bytes = collectDocumentArchive(modelItemId)
  if (bytes === undefined) throw new Error(`Part "${modelItemId}" has no document held for it here.`)
  const loaded = loadDocumentArchive(bytes)
  const dag = loaded.dag
  const { client, scheduler, bodyHandles } = await replayDocumentHeadless(dag, loaded.elementMap, modelItemId, configuration)
  // the Model screen's own cache: it drops seam edges by the kernel's seam flag, as the live view does
  const cache = new ModelGeometryCache()
  try {
    const live = liveModelBodies(dag, (id) => bodyHandles.has(id), (id) => scheduler.statusOf(id) === 'failed')
    if (dag.nodeIds().some((id) => scheduler.statusOf(id) === 'failed')) {
      throw new Error(`${configuration?.name ?? 'The part'}: ${describeHeadlessFailure(dag, scheduler)}.`)
    }
    for (const { bodyId } of live) await progressiveTessellate(client, cache, bodyId, bodyHandles.get(bodyId)!)
    const derived = derivedModelBodies(live, (bodyId) => cache.get(bodyId), {
      missing: (bodyId) => { throw new Error(`body "${bodyId}" could not be tessellated.`) },
    })
    return { live, derived, modelItemId }
  } finally {
    cache.disposeAll()
    await client.terminate().catch(() => undefined)
  }
}
