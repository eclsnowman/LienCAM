// P1-42: one sin/cos/atan2/... for every JavaScript engine.
//
// The ECMAScript spec lets each engine pick its own Math.sin, Math.atan2, Math.exp and friends
// ("implementation-approximated"). Node 22 and Chrome 153 differ in the last bit on about 1 input
// in 20 to 1 in 4 (measured: docs/planning/evidence/p1-42-node-vs-app/README.md), and the toolpath
// engines turn those last-bit differences into different programs: Full Suite Adaptive Clearing 1
// was 50,555 moves under vitest and 50,472 in the app from the same worker request. Electron,
// Safari and the next Chrome can each differ again.
//
// These are plain-JavaScript ports of fdlibm 5.3 (the same code V8's own src/base/ieee754.cc
// carries), using only + - * / and Math.sqrt, which IEEE 754 makes exact on every engine.
// So the same request gives the same moves in vitest, in the browser and in the desktop app.
//
// Arguments beyond 2^19 * pi/2 (about 823,550) for sin/cos/tan fall back to the engine's own
// Math functions: no CAM angle gets there.

/* eslint-disable no-loss-of-precision */

const f64 = new Float64Array(1)
const u32 = new Uint32Array(f64.buffer)
// Every platform LienCAM runs on is little-endian: u32[0] is the low word, u32[1] the high word.
const highWord = (x: number): number => { f64[0] = x; return u32[1] | 0 }
const lowWord = (x: number): number => { f64[0] = x; return u32[0] }
const fromWords = (hi: number, lo: number): number => { u32[1] = hi; u32[0] = lo; return f64[0] }
const withLowZero = (x: number): number => { f64[0] = x; u32[0] = 0; return f64[0] }
const withHigh = (x: number, hi: number): number => { f64[0] = x; u32[1] = hi; return f64[0] }

const nativeSin = Math.sin
const nativeCos = Math.cos
const nativeTan = Math.tan
const nativeSqrt = Math.sqrt

// ---- argument reduction for sin/cos/tan (e_rem_pio2.c, medium range only) -------------------

const invpio2 = 6.36619772367581382433e-01
const pio2_1 = 1.57079632673412561417e+00
const pio2_1t = 6.07710050650619224932e-11
const pio2_2 = 6.07710050630396597660e-11
const pio2_2t = 2.02226624879595063154e-21
const pio2_3 = 2.02226624871116645580e-21
const pio2_3t = 8.47842766036889956997e-32
// High words of n * pi/2, n = 1..32 (fdlibm's npio2_hw table).
const npio2_hw = [
  0x3FF921FB, 0x400921FB, 0x4012D97C, 0x401921FB, 0x401F6A7A, 0x4022D97C,
  0x4025FDBB, 0x402921FB, 0x402C463A, 0x402F6A7A, 0x4031475C, 0x4032D97C,
  0x40346B9C, 0x4035FDBB, 0x40378FDB, 0x403921FB, 0x403AB41B, 0x403C463A,
  0x403DD85A, 0x403F6A7A, 0x40407E4C, 0x4041475C, 0x4042106C, 0x4042D97C,
  0x4043A28C, 0x40446B9C, 0x404534AC, 0x4045FDBB, 0x4046C6CB, 0x40478FDB,
  0x404858EB, 0x404921FB,
]

// |x| thresholds equal to fdlibm's high-word tests (ix < H  <=>  |x| < the double with high word H),
// so the hot paths compare doubles instead of reading bits.
const HW_3E400000 = 2 ** -27
const HW_3FD33333 = fromWords(0x3FD33333, 0)
const HW_3FE90001 = fromWords(0x3fe90001, 0)
const HW_3FE921FC = fromWords(0x3fe921fc, 0)
const HW_4002D97C = fromWords(0x4002d97c, 0)
const HW_413921FC = fromWords(0x413921fc, 0)

// [lo, hi) of the doubles whose high word is npio2_hw[n - 1]: |x| in that range <=> ix === npio2_hw[n - 1].
const npio2Lo = new Float64Array(npio2_hw.map(h => fromWords(h, 0)))
const npio2Hi = new Float64Array(npio2_hw.map(h => fromWords(h + 1, 0)))

let y0 = 0
let y1 = 0

/** x reduced to y0 + y1 in [-pi/4, pi/4]; returns the quadrant n, or NaN when x is out of range. */
function remPio2(x: number): number {
  const ax = Math.abs(x)
  if (ax < HW_4002D97C) { // |x| < 3pi/4
    const notNearPio2 = ax < npio2Lo[0] || ax >= npio2Hi[0] // ix !== 0x3ff921fb
    if (x > 0) {
      let z = x - pio2_1
      if (notNearPio2) { y0 = z - pio2_1t; y1 = (z - y0) - pio2_1t }
      else { z -= pio2_2; y0 = z - pio2_2t; y1 = (z - y0) - pio2_2t }
      return 1
    }
    let z = x + pio2_1
    if (notNearPio2) { y0 = z + pio2_1t; y1 = (z - y0) + pio2_1t }
    else { z += pio2_2; y0 = z + pio2_2t; y1 = (z - y0) + pio2_2t }
    return -1
  }
  if (ax < HW_413921FC) { // |x| <= 2^19 * pi/2
    let t = ax
    const n = Math.trunc(t * invpio2 + 0.5)
    const fn = n
    let r = t - fn * pio2_1
    let w = fn * pio2_1t
    if (n < 32 && (ax < npio2Lo[n - 1] || ax >= npio2Hi[n - 1])) {
      y0 = r - w
    } else {
      const j = (highWord(x) & 0x7fffffff) >> 20
      y0 = r - w
      let i = j - ((highWord(y0) >> 20) & 0x7ff)
      if (i > 16) {
        t = r; w = fn * pio2_2; r = t - w; w = fn * pio2_2t - ((t - r) - w); y0 = r - w
        i = j - ((highWord(y0) >> 20) & 0x7ff)
        if (i > 49) { t = r; w = fn * pio2_3; r = t - w; w = fn * pio2_3t - ((t - r) - w); y0 = r - w }
      }
    }
    y1 = (r - y0) - w
    if (x < 0) { y0 = -y0; y1 = -y1; return -n }
    return n
  }
  return NaN
}

// ---- kernels (k_sin.c, k_cos.c, k_tan.c) ----------------------------------------------------

const S1 = -1.66666666666666324348e-01
const S2 = 8.33333333332248946124e-03
const S3 = -1.98412698298579493134e-04
const S4 = 2.75573137070700676789e-06
const S5 = -2.50507602534068634195e-08
const S6 = 1.58969099521155010221e-10

function kernelSin(x: number, y: number, iy: number): number {
  if (Math.abs(x) < HW_3E400000) return x
  const z = x * x
  const v = z * x
  const r = S2 + z * (S3 + z * (S4 + z * (S5 + z * S6)))
  if (iy === 0) return x + v * (S1 + z * r)
  return x - ((z * (0.5 * y - v * r) - y) - v * S1)
}

const C1 = 4.16666666666666019037e-02
const C2 = -1.38888888888741095749e-03
const C3 = 2.48015872894767294178e-05
const C4 = -2.75573143513906633035e-07
const C5 = 2.08757232129817482790e-09
const C6 = -1.13596475577881948265e-11

function kernelCos(x: number, y: number): number {
  const ax = Math.abs(x)
  if (ax < HW_3E400000) return 1
  const z = x * x
  const r = z * (C1 + z * (C2 + z * (C3 + z * (C4 + z * (C5 + z * C6)))))
  if (ax < HW_3FD33333) return 1 - (0.5 * z - (z * r - x * y))
  // fdlibm: the high word of |x| less 2 in the exponent, low word 0, i.e. |x| truncated, over 4.
  const qx = ax >= HW_3FE90001 ? 0.28125 : withLowZero(ax) * 0.25
  const hz = 0.5 * z - qx
  const a = 1 - qx
  return a - (hz - (z * r - x * y))
}

const T = [
  3.33333333333334091986e-01, 1.33333333333201242699e-01, 5.39682539762260521377e-02,
  2.18694882948595424599e-02, 8.86323982359930005737e-03, 3.59207910759131235356e-03,
  1.45620945432529025516e-03, 5.88041240820264096874e-04, 2.46463134818469906812e-04,
  7.81794442939557092300e-05, 7.14072491382608190305e-05, -1.85586374855275456654e-05,
  2.59073051863633712884e-05,
]
const pio4 = 7.85398163397448278999e-01
const pio4lo = 3.06161699786838301793e-17

function kernelTan(xIn: number, yIn: number, iy: number): number {
  let x = xIn
  let y = yIn
  const hx = highWord(x)
  const ix = hx & 0x7fffffff
  if (ix < 0x3e300000 && Math.trunc(x) === 0) {
    if (((ix | lowWord(x)) | (iy + 1)) === 0) return 1 / Math.abs(x)
    if (iy === 1) return x
    const w = x + y
    const z = withLowZero(w)
    const v = y - (z - x)
    const a = -1 / w
    const t = withLowZero(a)
    const s = 1 + t * z
    return t + a * (s + t * v)
  }
  if (ix >= 0x3FE59428) {
    if (hx < 0) { x = -x; y = -y }
    const z = pio4 - x
    const w = pio4lo - y
    x = z + w
    y = 0
  }
  let z = x * x
  let w = z * z
  let r = T[1] + w * (T[3] + w * (T[5] + w * (T[7] + w * (T[9] + w * T[11]))))
  let v = z * (T[2] + w * (T[4] + w * (T[6] + w * (T[8] + w * (T[10] + w * T[12])))))
  const s = z * x
  r = y + z * (s * (r + v) + y)
  r += T[0] * s
  w = x + r
  if (ix >= 0x3FE59428) {
    v = iy
    return (1 - ((hx >> 30) & 2)) * (v - 2 * (x - (w * w / (w + v) - r)))
  }
  if (iy === 1) return w
  z = withLowZero(w)
  v = r - (z - x)
  const a = -1 / w
  const t = withLowZero(a)
  const s2 = 1 + t * z
  return t + a * (s2 + t * v)
}

// ---- sin, cos, tan ---------------------------------------------------------------------------

// sin and cos reduce |x| < 32 * pi/2 inline (remPio2's own arithmetic, minus the call and the
// shared y0/y1): the engagement measure calls them about 22 million times per Generate of AC1.
// Within 3pi/4 this is the same arithmetic as remPio2's first branch (fn * pio2_1 is exact for n = 1).
// Arguments whose high word equals that of n * pi/2 take remPio2's careful path.

export function sin(x: number): number {
  const ax = Math.abs(x)
  if (ax < HW_3FE921FC) return kernelSin(x, 0, 0)
  if (ax < HW_413921FC) {
    const n = Math.trunc(ax * invpio2 + 0.5)
    if (n < 32 && (ax < npio2Lo[n - 1] || ax >= npio2Hi[n - 1])) {
      const r = ax - n * pio2_1
      const w = n * pio2_1t
      let a0 = r - w
      let a1 = (r - a0) - w
      let q = n
      if (x < 0) { a0 = -a0; a1 = -a1; q = -n }
      switch (q & 3) {
        case 0: return kernelSin(a0, a1, 1)
        case 1: return kernelCos(a0, a1)
        case 2: return -kernelSin(a0, a1, 1)
        default: return -kernelCos(a0, a1)
      }
    }
  }
  if (!(ax < Infinity)) return NaN
  const n = remPio2(x)
  if (n !== n) return nativeSin(x)
  switch (n & 3) {
    case 0: return kernelSin(y0, y1, 1)
    case 1: return kernelCos(y0, y1)
    case 2: return -kernelSin(y0, y1, 1)
    default: return -kernelCos(y0, y1)
  }
}

export function cos(x: number): number {
  const ax = Math.abs(x)
  if (ax < HW_3FE921FC) return kernelCos(x, 0)
  if (ax < HW_413921FC) {
    const n = Math.trunc(ax * invpio2 + 0.5)
    if (n < 32 && (ax < npio2Lo[n - 1] || ax >= npio2Hi[n - 1])) {
      const r = ax - n * pio2_1
      const w = n * pio2_1t
      let a0 = r - w
      let a1 = (r - a0) - w
      let q = n
      if (x < 0) { a0 = -a0; a1 = -a1; q = -n }
      switch (q & 3) {
        case 0: return kernelCos(a0, a1)
        case 1: return -kernelSin(a0, a1, 1)
        case 2: return -kernelCos(a0, a1)
        default: return kernelSin(a0, a1, 1)
      }
    }
  }
  if (!(ax < Infinity)) return NaN
  const n = remPio2(x)
  if (n !== n) return nativeCos(x)
  switch (n & 3) {
    case 0: return kernelCos(y0, y1)
    case 1: return -kernelSin(y0, y1, 1)
    case 2: return -kernelCos(y0, y1)
    default: return kernelSin(y0, y1, 1)
  }
}

/**
 * cosOut[k] = cos(x) and sinOut[k] = sin(x), bit for bit the same as cos() and sin() above, with one
 * argument reduction for the pair.
 */
export function sinCosInto(x: number, cosOut: Float64Array, sinOut: Float64Array, k: number): void {
  const ax = Math.abs(x)
  if (ax < HW_3FE921FC) { cosOut[k] = kernelCos(x, 0); sinOut[k] = kernelSin(x, 0, 0); return }
  if (ax < HW_413921FC) {
    const n = Math.trunc(ax * invpio2 + 0.5)
    if (n < 32 && (ax < npio2Lo[n - 1] || ax >= npio2Hi[n - 1])) {
      const r = ax - n * pio2_1
      const w = n * pio2_1t
      let a0 = r - w
      let a1 = (r - a0) - w
      let q = n
      if (x < 0) { a0 = -a0; a1 = -a1; q = -n }
      const ks = kernelSin(a0, a1, 1)
      const kc = kernelCos(a0, a1)
      switch (q & 3) {
        case 0: sinOut[k] = ks; cosOut[k] = kc; return
        case 1: sinOut[k] = kc; cosOut[k] = -ks; return
        case 2: sinOut[k] = -ks; cosOut[k] = -kc; return
        default: sinOut[k] = -kc; cosOut[k] = ks; return
      }
    }
  }
  cosOut[k] = cos(x)
  sinOut[k] = sin(x)
}

export function tan(x: number): number {
  const ix = highWord(x) & 0x7fffffff
  if (ix <= 0x3fe921fb) return kernelTan(x, 0, 1)
  if (ix >= 0x7ff00000) return NaN
  const n = remPio2(x)
  if (n !== n) return nativeTan(x)
  return kernelTan(y0, y1, 1 - ((n & 1) << 1))
}

// ---- atan, atan2 (s_atan.c, e_atan2.c) -------------------------------------------------------

const atanhi = [4.63647609000806093515e-01, 7.85398163397448278999e-01, 9.82793723247329054082e-01, 1.57079632679489655800e+00]
const atanlo = [2.26987774529616870924e-17, 3.06161699786838301793e-17, 1.39033110312309984516e-17, 6.12323399573676603587e-17]
const aT0 = 3.33333333333329318027e-01
const aT1 = -1.99999999998764832476e-01
const aT2 = 1.42857142725034663711e-01
const aT3 = -1.11111104054623557880e-01
const aT4 = 9.09088713343650656196e-02
const aT5 = -7.69187620504482999495e-02
const aT6 = 6.66107313738753120669e-02
const aT7 = -5.83357013379057348645e-02
const aT8 = 4.97687799461593236017e-02
const aT9 = -3.65315727442169155270e-02
const aT10 = 1.62858201153657823623e-02

export function atan(xIn: number): number {
  let x = xIn
  const ax = Math.abs(x)
  let id: number
  if (!(ax < 7.378697629483821e19)) { // |x| >= 2^66, or NaN
    if (x !== x) return x + x
    return x > 0 ? atanhi[3] + atanlo[3] : -atanhi[3] - atanlo[3]
  }
  if (ax < 0.4375) {
    if (ax < HW_3E400000) return x
    id = -1
  } else {
    x = ax
    if (ax < 1.1875) {
      if (ax < 0.6875) { id = 0; x = (2 * x - 1) / (2 + x) }
      else { id = 1; x = (x - 1) / (x + 1) }
    } else if (ax < 2.4375) { id = 2; x = (x - 1.5) / (1 + 1.5 * x) }
    else { id = 3; x = -1 / x }
  }
  const z = x * x
  const w = z * z
  const s1 = z * (aT0 + w * (aT2 + w * (aT4 + w * (aT6 + w * (aT8 + w * aT10)))))
  const s2 = w * (aT1 + w * (aT3 + w * (aT5 + w * (aT7 + w * aT9))))
  if (id < 0) return x - x * (s1 + s2)
  const r = atanhi[id] - ((x * (s1 + s2) - atanlo[id]) - x)
  return xIn < 0 ? -r : r
}

const pi_o_4 = 7.8539816339744827900E-01
const pi_o_2 = 1.5707963267948965580E+00
const pi = 3.1415926535897931160E+00
const pi_lo = 1.2246467991473531772E-16

export function atan2(y: number, x: number): number {
  if (x !== x || y !== y) return x + y
  if (x === 1) return atan(y)
  // Sign bits, -0 included: fdlibm's m = (sign of y) | 2 * (sign of x).
  const ySign = y < 0 || (y === 0 && 1 / y < 0) ? 1 : 0
  const xSign = x < 0 || (x === 0 && 1 / x < 0) ? 2 : 0
  let m = ySign | xSign
  if (y === 0) {
    switch (m) {
      case 0: case 1: return y
      case 2: return pi
      default: return -pi
    }
  }
  if (x === 0) return ySign ? -pi_o_2 : pi_o_2
  const xInf = x === Infinity || x === -Infinity
  const yInf = y === Infinity || y === -Infinity
  if (xInf) {
    if (yInf) {
      switch (m) {
        case 0: return pi_o_4
        case 1: return -pi_o_4
        case 2: return 3 * pi_o_4
        default: return -3 * pi_o_4
      }
    }
    switch (m) {
      case 0: return 0
      case 1: return -0
      case 2: return pi
      default: return -pi
    }
  }
  if (yInf) return ySign ? -pi_o_2 : pi_o_2
  const k = ((highWord(y) & 0x7fffffff) - (highWord(x) & 0x7fffffff)) >> 20
  let z: number
  if (k > 60) { z = pi_o_2 + 0.5 * pi_lo; m &= 1 }
  else if (xSign && k < -60) z = 0
  else z = atan(Math.abs(y / x))
  switch (m) {
    case 0: return z
    case 1: return -z
    case 2: return pi - (z - pi_lo)
    default: return (z - pi_lo) - pi
  }
}

// ---- asin, acos (e_asin.c, e_acos.c) ---------------------------------------------------------

const pio2_hi = 1.57079632679489655800e+00
const pio2_lo = 6.12323399573676603587e-17
const pio4_hi = 7.85398163397448278999e-01
const pS0 = 1.66666666666666657415e-01
const pS1 = -3.25565818622400915405e-01
const pS2 = 2.01212532134862925881e-01
const pS3 = -4.00555345006794114027e-02
const pS4 = 7.91534994289814532176e-04
const pS5 = 3.47933107596021167570e-05
const qS1 = -2.40339491173441421878e+00
const qS2 = 2.02094576023350569471e+00
const qS3 = -6.88283971605453293030e-01
const qS4 = 7.70381505559019352791e-02

const asinP = (t: number) => t * (pS0 + t * (pS1 + t * (pS2 + t * (pS3 + t * (pS4 + t * pS5)))))
const asinQ = (t: number) => 1 + t * (qS1 + t * (qS2 + t * (qS3 + t * qS4)))

export function asin(x: number): number {
  const hx = highWord(x)
  const ix = hx & 0x7fffffff
  if (ix >= 0x3ff00000) {
    if (((ix - 0x3ff00000) | lowWord(x)) === 0) return x * pio2_hi + x * pio2_lo
    return NaN
  }
  if (ix < 0x3fe00000) {
    if (ix < 0x3e400000) return x
    const t = x * x
    return x + x * (asinP(t) / asinQ(t))
  }
  const w0 = 1 - Math.abs(x)
  const t0 = w0 * 0.5
  let p = asinP(t0)
  let q = asinQ(t0)
  const s = nativeSqrt(t0)
  let t: number
  if (ix >= 0x3FEF3333) {
    const w = p / q
    t = pio2_hi - (2 * (s + s * w) - pio2_lo)
  } else {
    const w = withLowZero(s)
    const c = (t0 - w * w) / (s + w)
    const r = p / q
    p = 2 * s * r - (pio2_lo - 2 * c)
    q = pio4_hi - 2 * w
    t = pio4_hi - (p - q)
  }
  return hx > 0 ? t : -t
}

export function acos(x: number): number {
  const hx = highWord(x)
  const ix = hx & 0x7fffffff
  if (ix >= 0x3ff00000) {
    if (((ix - 0x3ff00000) | lowWord(x)) === 0) return hx > 0 ? 0 : pi + 2 * pio2_lo
    return NaN
  }
  if (ix < 0x3fe00000) {
    if (ix <= 0x3c600000) return pio2_hi + pio2_lo
    const z = x * x
    const r = asinP(z) / asinQ(z)
    return pio2_hi - (x - (pio2_lo - x * r))
  }
  if (hx < 0) {
    const z = (1 + x) * 0.5
    const s = nativeSqrt(z)
    const r = asinP(z) / asinQ(z)
    const w = r * s - pio2_lo
    return pi - 2 * (s + w)
  }
  const z = (1 - x) * 0.5
  const s = nativeSqrt(z)
  const df = withLowZero(s)
  const c = (z - df * df) / (s + df)
  const r = asinP(z) / asinQ(z)
  const w = r * s + c
  return 2 * (df + w)
}

// ---- exp, log (e_exp.c, e_log.c) -------------------------------------------------------------

const o_threshold = 7.09782712893383973096e+02
const u_threshold = -7.45133219101941108420e+02
const ln2HI0 = 6.93147180369123816490e-01
const ln2LO0 = 1.90821492927058770002e-10
const invln2 = 1.44269504088896338700e+00
const P1 = 1.66666666666666019037e-01
const P2 = -2.77777777770155933842e-03
const P3 = 6.61375632143793436117e-05
const P4 = -1.65339022054652515390e-06
const P5 = 4.13813679705723846039e-08
const twom1000 = 9.33263618503218878990e-302

export function exp(xIn: number): number {
  let x = xIn
  let hx = highWord(x)
  const xsb = (hx >> 31) & 1
  hx &= 0x7fffffff
  let hi = 0
  let lo = 0
  let k = 0
  if (hx >= 0x40862E42) { // |x| >= 709.78
    if (hx >= 0x7ff00000) {
      if (((hx & 0xfffff) | lowWord(x)) !== 0) return x + x
      return xsb === 0 ? x : 0
    }
    if (x > o_threshold) return Infinity
    if (x < u_threshold) return 0
  }
  if (hx > 0x3fd62e42) { // |x| > 0.5 ln2
    if (hx < 0x3FF0A2B2) { // |x| < 1.5 ln2
      if (x === 1) return Math.E
      hi = xsb === 0 ? x - ln2HI0 : x + ln2HI0
      lo = xsb === 0 ? ln2LO0 : -ln2LO0
      k = 1 - xsb - xsb
    } else {
      k = Math.trunc(invln2 * x + (xsb === 0 ? 0.5 : -0.5))
      const t = k
      hi = x - t * ln2HI0
      lo = t * ln2LO0
    }
    x = hi - lo
  } else if (hx < 0x3e300000) { // |x| < 2^-28
    return 1 + x
  }
  const t = x * x
  const twopk = k >= -1021 ? fromWords((0x3ff00000 + (k << 20)) | 0, 0) : fromWords((0x3ff00000 + ((k + 1000) << 20)) | 0, 0)
  const c = x - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))))
  if (k === 0) return 1 - ((x * c) / (c - 2) - x)
  const y = 1 - ((lo - (x * c) / (2 - c)) - hi)
  if (k >= -1021) {
    if (k === 1024) return y * 2 * 8.98846567431157953865e+307
    return y * twopk
  }
  return y * twopk * twom1000
}

const ln2_hi = 6.93147180369123816490e-01
const ln2_lo = 1.90821492927058770002e-10
const two54 = 1.80143985094819840000e+16
const Lg1 = 6.666666666666735130e-01
const Lg2 = 3.999999999940941908e-01
const Lg3 = 2.857142874366239149e-01
const Lg4 = 2.222219843214978396e-01
const Lg5 = 1.818357216161805012e-01
const Lg6 = 1.531383769920937332e-01
const Lg7 = 1.479819860511658591e-01

export function log(xIn: number): number {
  let x = xIn
  let hx = highWord(x)
  const lx = lowWord(x)
  let k = 0
  if (hx < 0x00100000) {
    if (((hx & 0x7fffffff) | lx) === 0) return -Infinity
    if (hx < 0) return NaN
    k -= 54
    x *= two54
    hx = highWord(x)
  }
  if (hx >= 0x7ff00000) return x + x
  k += (hx >> 20) - 1023
  hx &= 0x000fffff
  let i = (hx + 0x95f64) & 0x100000
  x = withHigh(x, hx | (i ^ 0x3ff00000))
  k += i >> 20
  const f = x - 1
  if ((0x000fffff & (2 + hx)) < 3) {
    if (f === 0) {
      if (k === 0) return 0
      return k * ln2_hi + k * ln2_lo
    }
    const R = f * f * (0.5 - 0.33333333333333333 * f)
    if (k === 0) return f - R
    return k * ln2_hi - ((R - k * ln2_lo) - f)
  }
  const s = f / (2 + f)
  const dk = k
  const z = s * s
  i = hx - 0x6147a
  const w = z * z
  const j = 0x6b851 - hx
  const t1 = w * (Lg2 + w * (Lg4 + w * Lg6))
  const t2 = z * (Lg1 + w * (Lg3 + w * (Lg5 + w * Lg7)))
  i |= j
  const R = t2 + t1
  if (i > 0) {
    const hfsq = 0.5 * f * f
    if (k === 0) return f - (hfsq - s * (hfsq + R))
    return dk * ln2_hi - ((hfsq - (s * (hfsq + R) + dk * ln2_lo)) - f)
  }
  if (k === 0) return f - s * (f - R)
  return dk * ln2_hi - ((s * (f - R) - dk * ln2_lo) - f)
}

// ---- cbrt (FreeBSD s_cbrt.c, as V8 carries it) -----------------------------------------------

const B1 = 715094163
const B2 = 696219795
const CP0 = 1.87595182427177009643
const CP1 = -1.88497979543377169875
const CP2 = 1.621429720105354466140
const CP3 = -0.758397934778766047437
const CP4 = 0.145996192886612446982

export function cbrt(x: number): number {
  let hx = highWord(x)
  const low = lowWord(x)
  const sign = hx & 0x80000000
  hx &= 0x7fffffff
  if (hx >= 0x7ff00000) return x + x
  let t: number
  if (hx < 0x00100000) {
    if ((hx | low) === 0) return x
    t = fromWords(0x43500000, 0) * x // 2^54 * x
    t = fromWords((sign | (Math.trunc((highWord(t) & 0x7fffffff) / 3) + B2)) >>> 0, 0)
  } else {
    t = fromWords((sign | (Math.trunc(hx / 3) + B1)) >>> 0, 0)
  }
  let r = (t * t) * (t / x)
  t = t * ((CP0 + r * (CP1 + r * CP2)) + ((r * r) * r) * (CP3 + r * CP4))
  // Round t away from zero to 23 bits: add 2^31 to the 64-bit pattern, clear the low 30 bits.
  f64[0] = t
  const lo = u32[0] + 0x80000000
  u32[1] = u32[1] + (lo > 0xffffffff ? 1 : 0)
  u32[0] = (lo >>> 0) & 0xc0000000
  t = f64[0]
  const s = t * t
  r = x / s
  const w = t + t
  r = (r - t) / (w + r)
  return t + t * r
}

let installed = false

/**
 * Point Math.sin/cos/tan/atan/atan2/asin/acos/exp/log/cbrt at the ports above. Call it before any
 * engine module evaluates (the toolpath worker's first import, and the vitest setup).
 */
export function installDeterministicMath(): void {
  if (installed) return
  installed = true
  const target = Math as unknown as Record<string, unknown>
  const own = { sin, cos, tan, atan, atan2, asin, acos, exp, log, cbrt }
  for (const [name, fn] of Object.entries(own)) {
    Object.defineProperty(target, name, { value: fn, writable: true, configurable: true, enumerable: false })
  }
}
