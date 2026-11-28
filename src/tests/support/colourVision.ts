// WO-3374: the measurement behind the colour-blind safe palette. Full-strength simulations of
// protanopia, deuteranopia and tritanopia (Machado, Oliveira and Fernandes 2009, severity 1.0,
// applied in linear sRGB), the CIEDE2000 colour difference, and WCAG contrast.
export type Vision = 'normal' | 'protanopia' | 'deuteranopia' | 'tritanopia'
export const VISIONS: readonly Vision[] = ['normal', 'protanopia', 'deuteranopia', 'tritanopia']

const MATRIX: Readonly<Record<Exclude<Vision, 'normal'>, readonly (readonly number[])[]>> = {
  protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
  tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.303900]],
}

const toLinear = (c: number) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
const toGamma = (c: number) => c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055
const clamp = (v: number) => Math.min(1, Math.max(0, v))
const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
const hex = (c: readonly number[]) => '#' + c.map(v => Math.round(clamp(v) * 255).toString(16).padStart(2, '0')).join('')

/** The colour as a viewer with the given vision sees it. */
export function simulate(colour: string, vision: Vision): string {
  if (vision === 'normal') return colour.toLowerCase()
  const l = rgb(colour).map(toLinear)
  return hex(MATRIX[vision].map(r => toGamma(clamp(r[0] * l[0] + r[1] * l[1] + r[2] * l[2]))))
}

function lab(colour: string): [number, number, number] {
  const [r, g, b] = rgb(colour).map(toLinear)
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047
  const y = 0.2126729 * r + 0.7151522 * g + 0.0721750 * b
  const z = (0.0193339 * r + 0.1191920 * g + 0.9503041 * b) / 1.08883
  const f = (t: number) => t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))]
}

/** CIEDE2000 colour difference (Sharma, Wu and Dalal 2005). */
export function deltaE2000(c1: string, c2: string): number {
  const [L1, a1, b1] = lab(c1), [L2, a2, b2] = lab(c2), rad = Math.PI / 180
  const Cbar = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2
  const G = 0.5 * (1 - Math.sqrt(Cbar ** 7 / (Cbar ** 7 + 25 ** 7)))
  const a1p = (1 + G) * a1, a2p = (1 + G) * a2
  const C1p = Math.hypot(a1p, b1), C2p = Math.hypot(a2p, b2)
  const hue = (b: number, a: number) => { if (a === 0 && b === 0) return 0; const h = Math.atan2(b, a) / rad; return h < 0 ? h + 360 : h }
  const h1p = hue(b1, a1p), h2p = hue(b2, a2p)
  let dh = 0
  if (C1p * C2p !== 0) { dh = h2p - h1p; if (dh > 180) dh -= 360; else if (dh < -180) dh += 360 }
  const dL = L2 - L1, dC = C2p - C1p, dH = 2 * Math.sqrt(C1p * C2p) * Math.sin(dh * rad / 2)
  const Lb = (L1 + L2) / 2, Cbp = (C1p + C2p) / 2
  let hb = h1p + h2p
  if (C1p * C2p !== 0) hb = Math.abs(h1p - h2p) > 180 ? (h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2) : (h1p + h2p) / 2
  const T = 1 - 0.17 * Math.cos((hb - 30) * rad) + 0.24 * Math.cos(2 * hb * rad) + 0.32 * Math.cos((3 * hb + 6) * rad) - 0.20 * Math.cos((4 * hb - 63) * rad)
  const dT = 30 * Math.exp(-(((hb - 275) / 25) ** 2))
  const Rc = 2 * Math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7))
  const SL = 1 + 0.015 * (Lb - 50) ** 2 / Math.sqrt(20 + (Lb - 50) ** 2), SC = 1 + 0.045 * Cbp, SH = 1 + 0.015 * Cbp * T
  const RT = -Math.sin(2 * dT * rad) * Rc
  return Math.sqrt((dL / SL) ** 2 + (dC / SC) ** 2 + (dH / SH) ** 2 + RT * (dC / SC) * (dH / SH))
}

/** WCAG 2 contrast ratio. */
export function contrast(c1: string, c2: string): number {
  const lum = (c: string) => { const [r, g, b] = rgb(c).map(toLinear); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
  const [x, y] = [lum(c1), lum(c2)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

export interface ClosestPair { readonly deltaE: number; readonly vision: Vision; readonly a: string; readonly b: string }

/** The closest two meanings of a group, over every vision. */
export function closestPair(group: Readonly<Record<string, string>>, extra: Readonly<Record<string, string>> = {}): ClosestPair {
  const names = Object.keys(group), others = Object.keys(extra)
  let best: ClosestPair = { deltaE: Infinity, vision: 'normal', a: '', b: '' }
  for (const vision of VISIONS) {
    const see = (c: string) => simulate(c, vision)
    const pairs: [string, string, string, string][] = []
    for (let i = 0; i < names.length; i++) {
      for (let j = i + 1; j < names.length; j++) pairs.push([names[i], names[j], group[names[i]], group[names[j]]])
      for (const o of others) pairs.push([names[i], o, group[names[i]], extra[o]])
    }
    for (const [a, b, ca, cb] of pairs) {
      const deltaE = deltaE2000(see(ca), see(cb))
      if (deltaE < best.deltaE) best = { deltaE, vision, a, b }
    }
  }
  return best
}
