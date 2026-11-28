import * as THREE from 'three'
import { injectRenderedAppearance } from './renderedAppearance'

/** Private Z-up studio: broad, restrained panels separated by dark space.
 * Bake before first use; never replace the default scene's environment.
 * The room the Rendered PMREM is made from is also baked, unchanged,
 * into the ray-traced stage's environment (renderedTraceLighting.ts). The
 * caller disposes it with disposeRenderedRoom. */
export function createRenderedRoom() {
  const room = new THREE.Scene()
  room.background = new THREE.Color().setRGB(0.14, 0.14, 0.14)
  // A continuous upper hemisphere lights every top normal, including views
  // whose reflection falls between the cards. The lower hemisphere stays dim.
  const domeGeometry = new THREE.SphereGeometry(20, 32, 16)
  const positions = domeGeometry.getAttribute('position')
  const colors = new Float32Array(positions.count * 3)
  for (let i = 0; i < positions.count; i++) {
    const radiance = 0.08 + 0.25 * THREE.MathUtils.smoothstep(positions.getZ(i) / 20, -0.1, 0.8)
    colors.set([radiance, radiance, radiance], i * 3)
  }
  domeGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  const domeMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })
  room.add(new THREE.Mesh(domeGeometry, domeMaterial))
  const geometry = new THREE.PlaneGeometry(1, 1)
  const material = new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(1, 1, 1), side: THREE.DoubleSide })
  // Separated softboxes give curved walls a highlight and a dark transition;
  // a bright continuous dome erased that response on coated surfaces.
  for (const [x, y, z, w, h, radiance] of [[-3, 4, 6, 4, 8, 5], [-6, -2, 3, 3, 7, 2], [5, 2, 3, 2, 7, 3]]) {
    const panelMaterial = material.clone()
    panelMaterial.color.setRGB(radiance, radiance, radiance)
    const panel = new THREE.Mesh(geometry, panelMaterial)
    panel.position.set(x, y, z); panel.scale.set(w, h, 1); panel.lookAt(0, 0, 0)
    room.add(panel)
  }
  return room
}

export function disposeRenderedRoom(room: THREE.Scene) {
  const geometries = new Set<THREE.BufferGeometry>()
  room.traverse(o => { if (o instanceof THREE.Mesh) { geometries.add(o.geometry); o.material.dispose() } })
  for (const g of geometries) g.dispose()
}

export function createRenderedEnvironment(renderer: THREE.WebGLRenderer) {
  const room = createRenderedRoom()
  const pmrem = new THREE.PMREMGenerator(renderer)
  const target = pmrem.fromScene(room, 0.025)
  pmrem.dispose(); disposeRenderedRoom(room)
  return target
}

export const RENDERED_METALS = {
  aluminium: { color: 0xb9bdc4, metalness: 1, roughness: 0.35 },
  steel: { color: 0x9da3ab, metalness: 1, roughness: 0.32 },
  stainless: { color: 0xc1c4c8, metalness: 1, roughness: 0.3 },
  brass: { color: 0xc9a45e, metalness: 1, roughness: 0.34 },
  copper: { color: 0xc58263, metalness: 1, roughness: 0.34 },
  titanium: { color: 0x94969d, metalness: 1, roughness: 0.38 },
  plastic: { color: 0xcccccc, metalness: 0, roughness: 0.48 },
  glass: { color: 0xf4f8f8, metalness: 0, roughness: 0.05 },
  // Looks the material list uses (LATER-46): dielectrics, so none is a metal.
  acrylic: { color: 0x9fbfcc, metalness: 0, roughness: 0.08 },
  polycarbonate: { color: 0xa9bfc8, metalness: 0, roughness: 0.12 },
  whitePlastic: { color: 0xe8e8e2, metalness: 0, roughness: 0.5 },
  greyPlastic: { color: 0xb3b6b6, metalness: 0, roughness: 0.45 },
  mdf: { color: 0xa88a66, metalness: 0, roughness: 0.8 },
  birch: { color: 0xdcc093, metalness: 0, roughness: 0.8 },
  pine: { color: 0xd8b274, metalness: 0, roughness: 0.8 },
  oak: { color: 0xc29a62, metalness: 0, roughness: 0.8 },
  maple: { color: 0xe0c79c, metalness: 0, roughness: 0.8 },
  walnut: { color: 0x3f2a1b, metalness: 0, roughness: 0.8 },
  cherry: { color: 0xa4603c, metalness: 0, roughness: 0.8 },
  g10: { color: 0x6f8a5e, metalness: 0, roughness: 0.5 },
  carbonSheet: { color: 0x1d1e20, metalness: 0, roughness: 0.4 },
  foam: { color: 0xb99b6c, metalness: 0, roughness: 0.85 },
} as const
export type RenderedMetal = keyof typeof RENDERED_METALS
export const RENDERED_FINISHES = ['smooth', 'machined', 'brushed', 'fine', 'coarse', 'cast', 'anodized', 'painted', 'powderCoat', 'wood', 'carbon', 'molded'] as const
export type RenderedFinish = typeof RENDERED_FINISHES[number]
/** One row per finish: the pattern numbers the raster shader (uniforms) and the
 * ray-trace bake (renderedTraceFinish.ts) both read. Families: none, lay (marks
 * along one direction; wave 'cos' = machined ridges, 'noise' = brushed fibres),
 * grain (isotropic noise). A new finish in a family is one row.
 * pitch = world mm per cycle / noise cell at size 1; tilt = normal tilt at
 * strength 1; rough = roughness wobble at strength 1. */
/** Shader index (uFamily). 'planar' patterns (wood grain, weave) are laid out
 * on the plane a surface faces most, so every face of a part shows the pattern. */
export const FINISH_FAMILIES = ['none', 'lay', 'grain', 'planar'] as const
export type FinishFamily = typeof FINISH_FAMILIES[number]
/** Shader index (uWave). */
export const FINISH_WAVES = ['cos', 'noise', 'wood', 'weave'] as const
export type FinishWave = typeof FINISH_WAVES[number]
export interface FinishPattern { family: FinishFamily; wave: FinishWave; pitch: number; tilt: number; rough: number }
const NO_PATTERN: FinishPattern = { family: 'none', wave: 'cos', pitch: 1, tilt: 0, rough: 0 }
const GRAIN = { family: 'grain', wave: 'noise', tilt: 0.12, rough: 0.1 } as const
export const FINISH_PATTERNS: Readonly<Record<RenderedFinish, FinishPattern>> = {
  smooth: NO_PATTERN,
  machined: { family: 'lay', wave: 'cos', pitch: 0.35, tilt: 0.18, rough: 0 },
  brushed: { family: 'lay', wave: 'noise', pitch: 0.04, tilt: 0.025, rough: 0.08 },
  fine: { ...GRAIN, pitch: 0.25 },
  coarse: { ...GRAIN, pitch: 1 },
  cast: { ...GRAIN, pitch: 2.5 },
  anodized: NO_PATTERN,
  painted: NO_PATTERN,
  powderCoat: NO_PATTERN,
  // Growth rings and fibres: pitch = mm per ring at size 1.
  wood: { family: 'planar', wave: 'wood', pitch: 2.2, tilt: 0.07, rough: 0.12 },
  // 2x2 twill: pitch = mm per tow at size 1.
  carbon: { family: 'planar', wave: 'weave', pitch: 1.5, tilt: 0.1, rough: 0.12 },
  // Faint flow lines in a smooth glossy skin: pitch = mm per noise cell.
  molded: { family: 'lay', wave: 'noise', pitch: 8, tilt: 0.012, rough: 0.03 },
}

/** Which way wood grain runs. 'auto' = the longest side of the part. */
export const GRAIN_DIRECTIONS = ['auto', 'x', 'y', 'z'] as const
export type GrainDirection = typeof GRAIN_DIRECTIONS[number]
/** Axis index (0 = X, 1 = Y, 2 = Z) the grain runs along; ties go to the lower axis. */
export function resolveGrainAxis(grain: GrainDirection | undefined, size?: { x: number; y: number; z: number }): 0 | 1 | 2 {
  if (grain === 'x') return 0
  if (grain === 'y') return 1
  if (grain === 'z') return 2
  if (!size) return 0
  return size.x >= size.y && size.x >= size.z ? 0 : size.y >= size.z ? 1 : 2
}

export interface RenderedSurface {
  metal: RenderedMetal
  finish: RenderedFinish
  size: number
  strength: number
  angle: number
  /** Wood finish only: grain direction. Absent = auto. */
  grain?: GrainDirection
  /** Explicit whole-part paint (sRGB); face/body overrides live on the mesh. */
  color?: string
}
export const DEFAULT_RENDERED_SURFACE: Readonly<RenderedSurface> = {
  metal: 'aluminium', finish: 'machined', size: 1, strength: 1, angle: 0,
}

/** The scalar material a surface resolves to. The raster finish shader and
 * the ray-trace bake both read this, so the two looks cannot drift apart. */
export function renderedSurfaceScalars(surface: Readonly<RenderedSurface>) {
  const preset = RENDERED_METALS[surface.metal]
  const coatings = {
    none: { metalness: preset.metalness, roughness: preset.roughness, clearcoat: 0, clearcoatRoughness: 0 },
    anodized: { metalness: preset.metalness, roughness: 0.32, clearcoat: 0.5, clearcoatRoughness: 0.12 },
    paint: { metalness: 0, roughness: 0.48, clearcoat: 1, clearcoatRoughness: 0.18 },
    powderCoat: { metalness: 0, roughness: 0.68, clearcoat: 0.25, clearcoatRoughness: 0.6 },
    // Weave under gloss, and a molded glossy skin: dielectrics with a clear coat.
    carbon: { metalness: 0, roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.04 },
    molded: { metalness: 0, roughness: 0.22, clearcoat: 0.5, clearcoatRoughness: 0.1 },
  } as const
  const coating = surface.finish === 'anodized' ? 'anodized' : surface.finish === 'painted' ? 'paint'
    : surface.finish === 'powderCoat' ? 'powderCoat' : surface.finish === 'carbon' ? 'carbon'
      : surface.finish === 'molded' ? 'molded' : 'none'
  const layer = coatings[coating]
  // Glass is a dielectric whatever the finish; a cast finish frosts it.
  const glass = surface.metal === 'glass'
  const metalness = glass ? 0 : layer.metalness
  return {
    color: surface.color ?? preset.color,
    metalness,
    coating,
    clearcoat: glass ? 0 : layer.clearcoat,
    clearcoatRoughness: layer.clearcoatRoughness,
    roughness: glass ? (surface.finish === 'cast' ? 0.35 : preset.roughness)
      : surface.finish === 'cast' ? 0.65 : layer.roughness,
    envMapIntensity: glass ? 1 : metalness > 0 ? 0.50 : 0.4,
    /** Pattern scale (uFinishSize). */
    size: Math.max(0.01, surface.size),
    /** Pattern depth (uFinishStrength). */
    strength: THREE.MathUtils.clamp(surface.strength, 0, 4),
    /** Lay direction in radians (uFinishAngle). */
    angle: surface.angle * Math.PI / 180,
  }
}

// One program for every finish. Derivatives attenuate sub-pixel marks in both
// normal and roughness so fitting a whole bed cannot introduce moire.
const finishShader = /* glsl */ `
varying vec3 vFinishWorld;
uniform int uFamily, uWave, uGrain;
uniform float uFinishSize, uFinishStrength, uFinishAngle, uPitch, uTilt, uRough;
float fh(float n) { return fract(sin(n) * 43758.5453); }
float fn1(float x) {
  float i = floor(x), f = fract(x); f = f*f*(3.0-2.0*f);
  return mix(fh(i), fh(i+1.0), f);
}
float fh3(vec3 p) { return fract(sin(dot(p, vec3(127.1,311.7,74.7))) * 43758.5453); }
float fn3(vec3 p) {
  vec3 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(mix(fh3(i),fh3(i+vec3(1,0,0)),f.x),mix(fh3(i+vec3(0,1,0)),fh3(i+vec3(1,1,0)),f.x),f.y),
    mix(mix(fh3(i+vec3(0,0,1)),fh3(i+vec3(1,0,1)),f.x),mix(fh3(i+vec3(0,1,1)),fh3(i+vec3(1,1,1)),f.x),f.y),f.z);
}
float fn2p(vec2 p, vec2 per) {
  vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  float a=fh3(vec3(mod(i,per),0.0)), b=fh3(vec3(mod(i+vec2(1,0),per),0.0));
  float c=fh3(vec3(mod(i+vec2(0,1),per),0.0)), d=fh3(vec3(mod(i+vec2(1,1),per),0.0));
  return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);
}
// Planar patterns repeat every 16 cells (wood) / 4 cells (weave), so the trace bake tiles identically.
float woodPhase(vec2 c) { c=mod(c,16.0); return c.y+0.9*(fn2p(c/4.0,vec2(4.0))-0.5); }
float woodRings(vec2 c) { float r=woodPhase(c); return 0.5*sin(6.2831853*r)+0.25*sin(12.566371*r+1.3); }
float woodFibre(vec2 c) { c=mod(c,16.0); return 0.35*(fn2p(vec2(c.x*0.5,c.y*6.0),vec2(8.0,96.0))-0.5); }
void weave(vec2 c, out float dHdu, out float dHdv, out float over) {
  c=mod(c,4.0);
  vec2 i=floor(c), f=fract(c);
  float warp=mod(i.x-i.y+4.0,4.0)<2.0?1.0:0.0;
  float su=sin(3.14159265*f.x), cu=cos(3.14159265*f.x), sv=sin(3.14159265*f.y), cv=cos(3.14159265*f.y);
  // The tow on top arches across its width and dips where it goes under.
  if(warp>0.5) { dHdu=sv*0.25*3.14159265*cu; dHdv=3.14159265*cv*(0.75+0.25*su); }
  else { dHdu=3.14159265*cu*(0.75+0.25*sv); dHdv=su*0.25*3.14159265*cv; }
  over=warp;
}
vec3 finishTilt(vec3 p, out float dr) {
  dr=0.0;
  if(uFamily==1) {
    vec3 perp=vec3(-sin(uFinishAngle),cos(uFinishAngle),0.0);
    if(uWave==0) {
      float a=6.2831853*dot(p,perp)/(uPitch*uFinishSize);
      // Unchanged from 8 px per pitch up, none by 4 px: closer to Nyquist the
      // cosine aliases into hard stripes under a small bright sun (P2-21).
      float fade=clamp(1.0-fwidth(a)/3.14159,0.0,1.0)*(1.0-smoothstep(0.785398,1.570796,fwidth(a)));
      return perp*(uTilt*uFinishStrength*fade*cos(a));
    }
    float s=dot(p,perp)/(uPitch*uFinishSize), e=0.01;
    float g=(fn1(s+e)-fn1(s-e))/(2.0*e)+0.5*(fn1(s*3.7+e)-fn1(s*3.7-e))/(2.0*e);
    float fade=clamp(1.5-fwidth(s)*0.5,0.0,1.0);
    dr=uRough*uFinishStrength*fade*(fn1(s*0.37)-0.5);
    return perp*(uTilt*uFinishStrength*fade*g);
  }
  if(uFamily==2) {
    vec3 q=p/(uPitch*uFinishSize); float e=0.15, c=fn3(q);
    float fade=clamp(1.5-length(fwidth(q))*0.5,0.0,1.0);
    vec3 g=vec3(fn3(q+vec3(e,0,0))-c,fn3(q+vec3(0,e,0))-c,fn3(q+vec3(0,0,e))-c)/e;
    dr=uRough*uFinishStrength*fade*(c-0.5);
    return g*(uTilt*uFinishStrength*fade);
  }
  if(uFamily==3) {
    vec3 fnv=abs(cross(dFdx(p),dFdy(p)));
    int ax=(fnv.z>=fnv.x&&fnv.z>=fnv.y)?2:(fnv.x>=fnv.y?0:1);
    int i1=ax==2?0:(ax==0?1:0), i2=ax==2?1:2;
    vec3 a1=vec3(0.0), a2=vec3(0.0); a1[i1]=1.0; a2[i2]=1.0;
    vec3 eu=a1, ev=a2;
    if(uWave==2) { if(uGrain==i2) { eu=a2; ev=a1; } }
    else { eu=cos(uFinishAngle)*a1+sin(uFinishAngle)*a2; ev=-sin(uFinishAngle)*a1+cos(uFinishAngle)*a2; }
    vec2 c=vec2(dot(p,eu),dot(p,ev))/(uPitch*uFinishSize);
    float fw=max(fwidth(c.x),fwidth(c.y));
    vec2 g; float fade;
    if(uWave==2) {
      float e=0.02;
      vec2 gr=vec2(woodRings(c+vec2(e,0.0))-woodRings(c),woodRings(c+vec2(0.0,e))-woodRings(c))/e;
      vec2 gf=vec2(woodFibre(c+vec2(e,0.0))-woodFibre(c),woodFibre(c+vec2(0.0,e))-woodFibre(c))/e;
      float fr=1.0-smoothstep(0.25,0.5,fw), ff=1.0-smoothstep(0.25,0.5,fw*6.0);
      g=gr*fr+gf*ff; fade=1.0;
      dr=uRough*uFinishStrength*fr*(0.5*sin(6.2831853*woodPhase(c)));
    } else {
      float dHdu, dHdv, over;
      weave(c,dHdu,dHdv,over);
      fade=1.0-smoothstep(0.15,0.4,fw);
      g=vec2(dHdu,dHdv);
      dr=uRough*uFinishStrength*fade*(over-0.5);
    }
    return (eu*g.x+ev*g.y)*(uTilt*uFinishStrength*fade);
  }
  return vec3(0.0);
}
`

/** Which shading model a surface needs. Standard stays the default; the physical
 * lobes are reserved for the materials whose look depends on them. */
export type RenderedMaterialKind = 'standard' | 'glass' | 'coated' | 'brushed'
export const RENDERED_MATERIAL_KINDS: readonly RenderedMaterialKind[] = ['standard', 'glass', 'coated', 'brushed']

export function renderedMaterialKind(surface: Readonly<Pick<RenderedSurface, 'metal' | 'finish'>>): RenderedMaterialKind {
  if (surface.metal === 'glass') return 'glass'
  if (surface.finish === 'anodized' || surface.finish === 'painted' || surface.finish === 'powderCoat'
    || surface.finish === 'carbon' || surface.finish === 'molded') return 'coated'
  if (surface.finish === 'brushed' && RENDERED_METALS[surface.metal].metalness > 0) return 'brushed'
  return 'standard'
}

// Each physical variant keeps its feature lobes permanently on. Three bumps a
// material's version (a program recompile) only when clearcoat, anisotropy or
// transmission crosses zero, so a variant never crosses it after creation and
// every finish switch is a uniform update or a swap to an already warm program.
const PHYSICAL_LOBES: Record<Exclude<RenderedMaterialKind, 'standard'>, Partial<THREE.MeshPhysicalMaterialParameters>> = {
  glass: { transmission: 1, ior: 1.5, thickness: 4, attenuationColor: new THREE.Color(0xe6f2ef), attenuationDistance: 120, specularIntensity: 1 },
  coated: { clearcoat: 1, clearcoatRoughness: 0.08 },
  brushed: { anisotropy: 0.75 },
}

// Brushed grain follows the finish angle in world space. Bodies have no UVs, so
// Three's UV tangent frame is degenerate; replace it with the projected grain.
const anisotropyFrame = /* glsl */ `
#ifdef USE_ANISOTROPY
  {
    vec3 acrossWorld=vec3(-sin(uFinishAngle),cos(uFinishAngle),0.0);
    vec3 across=(viewMatrix*vec4(acrossWorld,0.0)).xyz;
    across-=dot(across,normal)*normal;
    if(dot(across,across)<1e-6) { across=(viewMatrix*vec4(0.0,0.0,1.0,0.0)).xyz; across-=dot(across,normal)*normal; }
    if(dot(across,across)<1e-6) across=cross(normal,vec3(1.0,0.0,0.0));
    material.anisotropyT=normalize(across);
    material.anisotropyB=cross(normal,material.anisotropyT);
  }
#endif
`

function injectFinish(material: THREE.MeshStandardMaterial, source: THREE.MeshStandardMaterial, uniforms: Record<string, THREE.IUniform>, kind: RenderedMaterialKind) {
  const previous = source.onBeforeCompile
  const sourceKey = source.customProgramCacheKey()
  material.onBeforeCompile = (shader, renderer) => {
    // The default studio lift must not attenuate this private metal environment.
    shader.defines = { ...shader.defines, RENDERED_PRIVATE_ENV: 1 }
    previous.call(source, shader, renderer)
    injectRenderedAppearance(shader)
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFinishWorld;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvFinishWorld=(modelMatrix*vec4(transformed,1.0)).xyz;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uOperatorExposure;\n' + finishShader)
      .replace('#include <tonemapping_fragment>', 'gl_FragColor.rgb *= uOperatorExposure;\n#include <tonemapping_fragment>')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        float finishDR; vec3 tiltWorld=finishTilt(vFinishWorld,finishDR);
        vec3 tiltView=(viewMatrix*vec4(tiltWorld,0.0)).xyz;
        normal=normalize(normal+tiltView-dot(tiltView,normal)*normal);
        roughnessFactor=clamp(roughnessFactor+finishDR,0.04,1.0);`)
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n' + anisotropyFrame)
  }
  material.customProgramCacheKey = () => `rendered-finish-v5:${kind}:` + sourceKey
  material.userData.renderedAppearance = true
}

function createVariant(source: THREE.MeshStandardMaterial, kind: RenderedMaterialKind) {
  if (kind === 'standard') return source.clone()
  const material = new THREE.MeshPhysicalMaterial(PHYSICAL_LOBES[kind])
  // Shared pipeline state from the body's own material, never its physical lobes.
  material.side = source.side
  material.flatShading = source.flatShading
  material.polygonOffset = source.polygonOffset
  material.polygonOffsetFactor = source.polygonOffsetFactor
  material.polygonOffsetUnits = source.polygonOffsetUnits
  material.alphaToCoverage = source.alphaToCoverage
  return material
}

/** A private display material; the original stays owned by selection/AO/theme.
 * `material` is the variant for the current surface. Every variant is created up
 * front and listed in `materials`, so a warm pass compiles them all and no later
 * metal or finish change compiles a program.
 * `exposure` is the operator's Exposure (linear, 1 = unchanged), shared by every
 * rendered material; it scales the body's radiance just before tone mapping,
 * which equals tone-mapping exposure for the body without changing toolpaths,
 * overlays or the default look that share the renderer's exposure. */
export function createRenderedMaterial(source: THREE.MeshStandardMaterial, exposure: { value: number } = { value: 1 }) {
  const uniforms = {
    uFinishSize: { value: 1 },
    uFinishStrength: { value: 1 }, uFinishAngle: { value: 0 },
    uFamily: { value: 0 }, uWave: { value: 0 }, uGrain: { value: 0 }, uPitch: { value: 1 }, uTilt: { value: 0 }, uRough: { value: 0 },
    uOperatorExposure: exposure,
  }
  const variants = {} as Record<RenderedMaterialKind, THREE.MeshStandardMaterial>
  for (const kind of RENDERED_MATERIAL_KINDS) {
    const material = createVariant(source, kind)
    material.vertexColors = false
    injectFinish(material, source, uniforms, kind)
    variants[kind] = material
  }
  let kind: RenderedMaterialKind = 'standard'
  /** `size` = the body's extent in world mm; only 'auto' wood grain reads it. */
  function update(surface: Readonly<RenderedSurface>, size?: { x: number; y: number; z: number }) {
    kind = renderedMaterialKind(surface)
    const scalars = renderedSurfaceScalars(surface)
    const material = variants[kind]
    material.color.set(scalars.color)
    material.metalness = scalars.metalness
    material.roughness = scalars.roughness
    // An explicit per-material environment bypasses the scene intensity.
    material.envMapIntensity = scalars.envMapIntensity
    if (material instanceof THREE.MeshPhysicalMaterial && kind === 'coated') {
      material.clearcoat = scalars.clearcoat
      material.clearcoatRoughness = scalars.clearcoatRoughness
    }
    uniforms.uFinishSize.value = scalars.size
    uniforms.uFinishStrength.value = scalars.strength
    uniforms.uFinishAngle.value = scalars.angle
    const pattern = FINISH_PATTERNS[surface.finish]
    uniforms.uFamily.value = FINISH_FAMILIES.indexOf(pattern.family)
    uniforms.uWave.value = FINISH_WAVES.indexOf(pattern.wave)
    uniforms.uGrain.value = resolveGrainAxis(surface.grain, size)
    uniforms.uPitch.value = pattern.pitch; uniforms.uTilt.value = pattern.tilt; uniforms.uRough.value = pattern.rough
    for (const variant of Object.values(variants)) {
      variant.opacity = source.opacity
      variant.transparent = source.transparent
      variant.depthWrite = source.depthWrite
      variant.wireframe = false
      variant.emissive.copy(source.emissive)
      variant.emissiveIntensity = source.emissiveIntensity
      variant.clippingPlanes = source.clippingPlanes
      variant.clipIntersection = source.clipIntersection
      variant.clipShadows = source.clipShadows
    }
    // Three's transmission pass sees only opaque things. See-through overlays
    // (Design's floor grid, ghosts) draw after the glass; a glass that wrote
    // depth would hide them, so glass leaves depth to the solid scene.
    variants.glass.depthWrite = false
  }
  // Bodies are closed solids. A double-sided glass draws its inner back faces
  // into the transmission backdrop first, and those mirror the bright studio
  // dome, so the glass read smoky. Glass shows front faces; thickness gives it body.
  variants.glass.side = THREE.FrontSide
  update(DEFAULT_RENDERED_SURFACE)
  return {
    get material() { return variants[kind] },
    get kind() { return kind },
    materials: Object.values(variants) as readonly THREE.MeshStandardMaterial[],
    variants: variants as Readonly<Record<RenderedMaterialKind, THREE.MeshStandardMaterial>>,
    update,
  }
}
