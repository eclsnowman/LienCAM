import * as THREE from 'three'

/** Saved paint only, independent of theme, hover and selection. X is the
 * override mask, YZW the linear RGB. A missing WebGL attribute defaults X to
 * zero, so bodies without paint keep their material colour. */
export const APPEARANCE_COLOR_ATTRIBUTE = 'appearanceColor'

export function injectRenderedAppearance(shader: Pick<THREE.WebGLProgramParametersWithUniforms, 'vertexShader' | 'fragmentShader'>) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec4 appearanceColor;\nvarying vec4 vAppearanceColor;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAppearanceColor = appearanceColor;')
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec4 vAppearanceColor;')
    .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vAppearanceColor.yzw, vAppearanceColor.x);')
}

/** The tracer reads standard vertex colours, with the same material fallback
 * as the live shader. Geometry is already the trace's private copy. */
export function bakeRenderedAppearance(geometry: THREE.BufferGeometry, material: THREE.MeshStandardMaterial) {
  const paint = geometry.getAttribute(APPEARANCE_COLOR_ATTRIBUTE)
  if (!paint) return
  const colors = new Float32Array(paint.count * 3)
  for (let i = 0; i < paint.count; i++) {
    const mask = paint.getX(i)
    colors.set([
      material.color.r * (1 - mask) + paint.getY(i) * mask,
      material.color.g * (1 - mask) + paint.getZ(i) * mask,
      material.color.b * (1 - mask) + paint.getW(i) * mask,
    ], i * 3)
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  geometry.deleteAttribute(APPEARANCE_COLOR_ATTRIBUTE)
  material.color.set(0xffffff)
  material.vertexColors = true
}
