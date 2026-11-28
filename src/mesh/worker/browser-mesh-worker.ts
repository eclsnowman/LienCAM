// MSH-4-BOOLEAN-EDIT: the app's mesh worker entry (the dev-only Mesh Shop Lab and its own
// worker were deleted in the 11-04 old UI removal). The frozen default manifold factory
// resolves 'manifold-3d' via `new Function('return import(...))`, invisible to Vite's
// import-analysis, which fails in a real browser. This entry composes the same frozen exports
// with a real `import('manifold-3d')` expression Vite can see and pre-bundle (used by
// src/mesh/browserMeshClient.ts).
import { createMeshWorkerApi, exposeMeshWorker } from '../index'
import type { ManifoldFactory, ManifoldWasmModule } from '../manifoldKernel'

const browserManifoldFactory: ManifoldFactory = async (options) => {
  const pkg = (await import('manifold-3d')) as
    | { default?: (opts?: unknown) => Promise<ManifoldWasmModule> }
    | ((opts?: unknown) => Promise<ManifoldWasmModule>)
  const factory = typeof pkg === 'function' ? pkg : pkg.default
  if (factory === undefined) throw new Error('manifold-3d default factory export was not found')
  return factory(options ?? {})
}

exposeMeshWorker(createMeshWorkerApi({ manifoldFactory: browserManifoldFactory }))
