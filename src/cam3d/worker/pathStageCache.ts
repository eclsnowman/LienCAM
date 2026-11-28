// BETA-PLAN S8a: a feed edit does not redo a finish's path. A raster finish's path stage (for Scallop:
// field, contours, protection, thinning) reads no feed, machine or stock; only its links do, because
// they are priced at the feeds. This keeps that stage in worker memory, one per operation, keyed by
// every input it reads. Any change to one of them is a new key, and the operation's old stage is
// dropped on the spot; the next Generate then makes it again, exactly as a cold Generate would.
// Nothing here is saved, and the operation still goes Outdated on a feed edit (Post refuses it
// until it is generated again).

/** At most this many operations keep a stage; the least recently used goes first. */
export const PATH_STAGE_SLOTS = 4
/** And at most this many bytes of kept path data across them. */
export const PATH_STAGE_MAX_BYTES = 256 * 1024 * 1024

type Entry<T> = { key: string; stage: T; bytes: number }

export class PathStageCache<T> {
  private readonly slots = new Map<string, Entry<T>>()
  private readonly sizeOf: (stage: T) => number
  private readonly maxSlots: number
  private readonly maxBytes: number

  constructor(sizeOf: (stage: T) => number, maxSlots = PATH_STAGE_SLOTS, maxBytes = PATH_STAGE_MAX_BYTES) {
    this.sizeOf = sizeOf
    this.maxSlots = maxSlots
    this.maxBytes = maxBytes
  }

  /** The kept stage for this operation when its inputs are unchanged; otherwise the operation's
   *  old stage is dropped (its path inputs changed) and there is nothing to reuse. */
  take(slot: string, key: string): T | undefined {
    const entry = this.slots.get(slot)
    if (entry === undefined) return undefined
    this.slots.delete(slot)
    if (entry.key !== key) return undefined
    this.slots.set(slot, entry) // most recently used
    return entry.stage
  }

  keep(slot: string, key: string, stage: T): void {
    this.slots.delete(slot)
    const bytes = this.sizeOf(stage)
    if (bytes > this.maxBytes) return
    this.slots.set(slot, { key, stage, bytes })
    let total = 0
    for (const entry of this.slots.values()) total += entry.bytes
    for (const [oldest, entry] of this.slots) {
      if (this.slots.size <= this.maxSlots && total <= this.maxBytes) break
      this.slots.delete(oldest)
      total -= entry.bytes
    }
  }

  clear(): void { this.slots.clear() }

  get size(): number { return this.slots.size }
}

/** A content key over plain values and typed arrays (two 32-bit FNV-style lanes over the bytes). */
export function pathStageKey(value: unknown): string {
  let a = 0x811c9dc5, b = 0x9e3779b9
  const word = (w: number): void => {
    a = Math.imul(a ^ w, 0x01000193) >>> 0
    b = Math.imul(b ^ w, 0x85ebca6b) >>> 0
  }
  const text = (s: string): void => { word(s.length); for (let i = 0; i < s.length; i++) word(s.charCodeAt(i)) }
  const visit = (v: unknown): void => {
    if (v === undefined) { text('u'); return }
    if (v === null) { text('n'); return }
    if (typeof v === 'number') { text('d'); const f = new Float64Array([v]); const u = new Uint32Array(f.buffer); word(u[0]); word(u[1]); return }
    if (typeof v === 'string') { text('s'); text(v); return }
    if (typeof v === 'boolean') { text(v ? 't' : 'f'); return }
    if (ArrayBuffer.isView(v)) {
      text(`a${v.constructor.name}`)
      const bytes = new Uint8Array(v.buffer, v.byteOffset, v.byteLength)
      word(bytes.length)
      const whole = bytes.length >> 2
      const words = v.byteOffset % 4 === 0 ? new Uint32Array(v.buffer, v.byteOffset, whole) : new Uint32Array(bytes.slice(0, whole * 4).buffer)
      for (let i = 0; i < words.length; i++) word(words[i])
      for (let i = whole * 4; i < bytes.length; i++) word(bytes[i])
      return
    }
    if (Array.isArray(v)) { text('['); word(v.length); for (const item of v) visit(item); return }
    if (typeof v === 'object') {
      text('{')
      for (const k of Object.keys(v as object).sort()) {
        const item = (v as Record<string, unknown>)[k]
        if (item === undefined) continue
        text(k); visit(item)
      }
      return
    }
    throw new Error(`pathStageKey: cannot key a ${typeof v}`)
  }
  visit(value)
  return `${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}`
}
