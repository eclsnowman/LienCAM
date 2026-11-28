import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import {
  createRenderedMaterial, RENDERED_FINISHES, RENDERED_MATERIAL_KINDS, RENDERED_METALS, renderedMaterialKind,
  type RenderedFinish, type RenderedMetal, type RenderedSurface,
} from '../../lib/viewport/renderedMaterials'

const METALS = Object.keys(RENDERED_METALS) as RenderedMetal[]
const surface = (metal: RenderedMetal, finish: RenderedFinish): RenderedSurface => ({ metal, finish, size: 1, strength: 1, angle: 0 })

// What makes Three compile a different program for the same material object:
// its version (bumped when a lobe crosses zero) and every lobe flag it keys on.
function programState(material: THREE.MeshStandardMaterial) {
  const p = material as THREE.MeshPhysicalMaterial
  return {
    type: material.type, version: material.version, cacheKey: material.customProgramCacheKey(),
    physical: material instanceof THREE.MeshPhysicalMaterial,
    clearcoat: (p.clearcoat ?? 0) > 0, anisotropy: (p.anisotropy ?? 0) > 0, transmission: (p.transmission ?? 0) > 0,
    sheen: (p.sheen ?? 0) > 0, iridescence: (p.iridescence ?? 0) > 0, dispersion: (p.dispersion ?? 0) > 0,
    vertexColors: material.vertexColors, flatShading: material.flatShading, side: material.side,
  }
}

describe('rendered material mapping', () => {
  it('uses physical lobes only for glass, coated (anodized/painted) and brushed metal', () => {
    for (const metal of METALS) for (const finish of RENDERED_FINISHES) {
      const expected = metal === 'glass' ? 'glass'
        : finish === 'anodized' || finish === 'painted' || finish === 'powderCoat' || finish === 'carbon' || finish === 'molded' ? 'coated'
          : finish === 'brushed' && RENDERED_METALS[metal].metalness > 0 ? 'brushed' : 'standard'
      expect(renderedMaterialKind({ metal, finish }), `${metal}/${finish}`).toBe(expected)
    }
  })

  it('keeps MeshStandardMaterial for every other surface', () => {
    const rendered = createRenderedMaterial(new THREE.MeshStandardMaterial())
    for (const metal of METALS) for (const finish of ['smooth', 'machined', 'fine', 'coarse', 'cast'] as const) {
      if (metal === 'glass') continue
      rendered.update(surface(metal, finish))
      expect(rendered.kind).toBe('standard')
      expect(rendered.material).toBeInstanceOf(THREE.MeshStandardMaterial)
      expect(rendered.material).not.toBeInstanceOf(THREE.MeshPhysicalMaterial)
    }
  })

  it('gives glass transmission and a glass IOR, coated surfaces a clearcoat, brushed metal anisotropy', () => {
    const rendered = createRenderedMaterial(new THREE.MeshStandardMaterial())
    rendered.update(surface('glass', 'smooth'))
    const glass = rendered.material as THREE.MeshPhysicalMaterial
    expect(glass).toBeInstanceOf(THREE.MeshPhysicalMaterial)
    expect(glass.transmission).toBe(1)
    expect(glass.ior).toBeCloseTo(1.5)
    expect(glass.metalness).toBe(0)
    expect(glass.clearcoat).toBe(0); expect(glass.anisotropy).toBe(0)
    // See-through overlays (Design's floor grid) draw after glass; glass must not hide them.
    expect(glass.depthWrite).toBe(false)
    // Closed solids: inner back faces must not mirror the studio into the glass backdrop.
    expect(glass.side).toBe(THREE.FrontSide)

    rendered.update(surface('aluminium', 'anodized'))
    const coated = rendered.material as THREE.MeshPhysicalMaterial
    expect(coated).toBeInstanceOf(THREE.MeshPhysicalMaterial)
    // Owner 11-23 / P2-39: sealed anodized metal keeps metal sheen under its coating.
    expect(coated.clearcoat).toBe(0.5)
    expect(coated.transmission).toBe(0); expect(coated.anisotropy).toBe(0)
    expect(coated.metalness).toBe(1)

    rendered.update(surface('steel', 'brushed'))
    const brushed = rendered.material as THREE.MeshPhysicalMaterial
    expect(brushed).toBeInstanceOf(THREE.MeshPhysicalMaterial)
    expect(brushed.anisotropy).toBeGreaterThan(0)
    expect(brushed.transmission).toBe(0); expect(brushed.clearcoat).toBe(0)
    expect(brushed.color.getHex()).toBe(RENDERED_METALS.steel.color)
  })

  it('resolves catalogue IDs without guessing material from free text', async () => {
    const { defaultPartMaterial } = await import('../../lib/viewport/partAppearance')
    const project = (material: string) => ({
      geometry: [], modelItems: [], setups: [], designSettings: { materialId: material },
    }) as unknown as Parameters<typeof defaultPartMaterial>[0]
    // P2-38 deletes name guessing; materials outside the catalogue use the default.
    expect(defaultPartMaterial(project('Acrylic (cast)'), 'p')).toBe('aluminium')
    expect(defaultPartMaterial(project('Glass'), 'p')).toBe('aluminium')
    expect(defaultPartMaterial(project('PMMA'), 'p')).toBe('aluminium')
    expect(defaultPartMaterial(project('nylon-pa6'), 'p')).toBe('plastic')
    expect(defaultPartMaterial(project('Fiberglass G10'), 'p')).toBe('aluminium')
    expect(defaultPartMaterial(project('Nylon, glass-filled'), 'p')).toBe('aluminium')
  })
})

describe('finish switching recompiles nothing', () => {
  it('never changes any variant program state across every metal and finish switch', () => {
    const source = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide })
    const rendered = createRenderedMaterial(source)
    const before = rendered.materials.map(programState)
    const seen = new Set<THREE.Material>()
    for (const metal of METALS) for (const finish of RENDERED_FINISHES) for (const angle of [0, 45, 90]) {
      rendered.update({ metal, finish, size: 0.5, strength: 2, angle })
      seen.add(rendered.material)
      expect(rendered.materials).toContain(rendered.material)
    }
    // Back again, the reverse way, so every lobe would have crossed zero if it could.
    for (const metal of [...METALS].reverse()) for (const finish of [...RENDERED_FINISHES].reverse()) rendered.update(surface(metal, finish))
    expect(rendered.materials.map(programState)).toEqual(before)
    // No hidden material is created on a switch: four warm variants are the whole set.
    expect(rendered.materials).toHaveLength(RENDERED_MATERIAL_KINDS.length)
    expect(seen.size).toBe(RENDERED_MATERIAL_KINDS.length)
  })

  it('moves the finish through shared uniforms, so a switch inside one variant only writes values', () => {
    const rendered = createRenderedMaterial(new THREE.MeshStandardMaterial())
    const uniformSets = rendered.materials.map(material => {
      const shader = {
        uniforms: {} as Record<string, THREE.IUniform>,
        vertexShader: '#include <common>\n#include <project_vertex>',
        fragmentShader: '#include <common>\n#include <normal_fragment_maps>\n#include <lights_physical_fragment>',
      }
      material.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer)
      expect(shader.fragmentShader).toContain('finishTilt(vFinishWorld')
      expect(shader.fragmentShader).toContain('material.anisotropyT=normalize(across)')
      return shader.uniforms
    })
    rendered.update({ metal: 'brass', finish: 'brushed', size: 2, strength: 3, angle: 30 })
    for (const uniforms of uniformSets) {
      expect(uniforms.uFamily.value).toBe(1)
      expect(uniforms.uWave.value).toBe(1)
      expect(uniforms.uFinishAngle.value).toBeCloseTo(Math.PI / 6)
      expect(uniforms.uFinishSize.value).toBe(2)
      expect(uniforms.uFinishStrength.value).toBe(3)
    }
    // One uniform object is shared by every variant: a switch never rebinds a program input.
    expect(new Set(uniformSets.map(u => u.uFamily)).size).toBe(1)
    expect(new Set(uniformSets.map(u => u.uWave)).size).toBe(1)
  })

  it('gives each variant its own stable program key, so warm programs are reused, never rebuilt', () => {
    const a = createRenderedMaterial(new THREE.MeshStandardMaterial())
    const b = createRenderedMaterial(new THREE.MeshStandardMaterial())
    const keys = a.materials.map(m => m.customProgramCacheKey())
    expect(new Set(keys).size).toBe(RENDERED_MATERIAL_KINDS.length)
    expect(b.materials.map(m => m.customProgramCacheKey())).toEqual(keys)
  })
})

describe('glass backdrop clear', () => {
  // A stand-in for the renderer state withTransmissionClear touches.
  function fakeRenderer(shadowNeedsUpdate = false) {
    const state = { color: new THREE.Color().setRGB(0.051, 0.067, 0.09, THREE.SRGBColorSpace), alpha: 1, cleared: 0 }
    const renderer = {
      outputColorSpace: THREE.SRGBColorSpace, autoClear: true, autoClearColor: true, autoClearDepth: true, autoClearStencil: true,
      shadowMap: { enabled: true, autoUpdate: true, needsUpdate: shadowNeedsUpdate },
      getClearColor: (c: THREE.Color) => c.copy(state.color), getClearAlpha: () => state.alpha,
      setClearColor: (c: THREE.Color, a = 1) => { state.color = c.clone(); state.alpha = a },
      clear: () => { state.cleared++ },
    }
    return { renderer: renderer as unknown as THREE.WebGLRenderer, state, raw: renderer }
  }

  it('clears the screen with the canvas colour, then gives the glass backdrop that colour in linear terms', async () => {
    const { withTransmissionClear } = await import('../../lib/viewport/renderedRefinement')
    const { renderer, state, raw } = fakeRenderer()
    const canvas = state.color.clone()
    let during: THREE.Color | undefined, autoClear: boolean | undefined, shadowAuto: boolean | undefined
    withTransmissionClear(renderer, true, undefined, () => { during = state.color.clone(); autoClear = raw.autoClear; shadowAuto = raw.shadowMap.autoUpdate })
    expect(state.cleared).toBe(1)
    // setClearColor encodes for the screen (linear -> sRGB); what reaches GL must equal the linear canvas.
    expect(during!.clone().convertLinearToSRGB().r).toBeCloseTo(canvas.r, 6)
    expect(autoClear).toBe(false)
    expect(shadowAuto).toBe(false) // a settled shadow map does not repaint the clear white
    expect(state.color.equals(canvas)).toBe(true)
    expect(raw.autoClear).toBe(true)
    expect(raw.shadowMap.autoUpdate).toBe(true)
  })

  it('leaves a frame without glass, and a pending shadow update, alone', async () => {
    const { withTransmissionClear } = await import('../../lib/viewport/renderedRefinement')
    const none = fakeRenderer()
    withTransmissionClear(none.renderer, false, undefined, () => expect(none.raw.autoClear).toBe(true))
    expect(none.state.cleared).toBe(0)
    const pending = fakeRenderer(true)
    withTransmissionClear(pending.renderer, true, undefined, () => expect(pending.raw.shadowMap.autoUpdate).toBe(true))
  })
})
