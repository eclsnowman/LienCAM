// Part-open speed, plan step 1 (Architect YES 11-03): the body shaders are linked while the kernel
// boots. The scene runtime is handed a stand-in body built through the same helpers as a real one,
// in both states a body is drawn in (just added, then registered as sectionable), and it is never
// added to the scene. Its materials stay alive so three keeps the warmed programs.

import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { warmBodyShaders } from '../../components/model3d/runtime/bodyShaderWarmup'

describe('warmBodyShaders', () => {
  it('hands the runtime a stand-in body in both draw states, and adds nothing to any scene', async () => {
    let given: THREE.Object3D | null = null
    const precompile = vi.fn(async (o: THREE.Object3D) => { given = o })
    await warmBodyShaders({ precompile })
    expect(precompile).toHaveBeenCalledTimes(1)
    const meshes: THREE.Mesh[] = []
    const lines: THREE.Object3D[] = []
    given!.traverse(o => { if (o instanceof THREE.Mesh && o.userData.isBodyPresentationMesh === true) meshes.push(o); else if (o !== given) lines.push(o) })
    expect(meshes).toHaveLength(2)
    expect(lines).toHaveLength(2)
    for (const m of meshes) {
      const mat = m.material as THREE.MeshStandardMaterial
      expect(mat).toBeInstanceOf(THREE.MeshStandardMaterial)
      expect(mat.vertexColors, 'a real body draws with vertex colours').toBe(true)
      expect(m.geometry.getAttribute('color'), 'highlight attributes, as a real body has').toBeDefined()
    }
    expect(meshes.map(m => m.userData.precompileAsSectionable === true).sort()).toEqual([false, true])
    expect(given!.parent, 'never added to a scene').toBeNull()
  })

  it('keeps the stand-in materials (disposing them would free the warmed programs)', async () => {
    let given: THREE.Object3D | null = null
    await warmBodyShaders({ precompile: async (o) => { given = o } })
    const disposed = vi.fn()
    given!.traverse(o => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; m?.addEventListener('dispose', disposed) })
    await Promise.resolve()
    expect(disposed).not.toHaveBeenCalled()
  })

  it('a runtime that cannot precompile (a test runtime) is left alone', () => {
    expect(warmBodyShaders({})).toBeNull()
  })

  it('a failed precompile is quiet: the first draw links the programs, as before', async () => {
    await expect(warmBodyShaders({ precompile: () => Promise.reject(new Error('no GL')) })).resolves.toBeUndefined()
  })
})
