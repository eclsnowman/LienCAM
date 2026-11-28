import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
// @vitest-environment node
//
// Board #32 (seam debt from #1425): the finish ride's continuous part proof keeps its exact
// prism tests in Linking, but the part's triangle broad phase is the Surface seam's
// (src/cam3d/kernel/partTriangleIndex.ts), reached through the LinkRuntime `partTriangles` port.
// Moves must not change: every proof answer below was recorded on main before the move.
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { installLinkRuntime, linkRuntime } from '../../lib/cam/operationManifest'
import { partSweepClear } from '../../kernel/linking/partSweep'
import { parseStl } from '../../cam3d/input/stl'
import type { CutterSpec, FinishedPartMesh, LinearSweep } from '../../kernel/linking/runtime'

const load = (file: string): FinishedPartMesh => {
  const bytes = readFileSync(fixturePath(file))
  const { positions, indices } = parseStl(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
  return { positions, indices }
}

/** Deterministic sweeps that start near the part surface, so both answers occur often. */
function answers(part: FinishedPartMesh, count: number): string {
  let seed = 0x2545f491
  const rand = () => ((seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5 >>> 0) / 4294967296)
  const cutters: CutterSpec[] = [{ kind: 'flat', diameter: 3 }, { kind: 'ball', diameter: 1 }, { kind: 'ball', diameter: 6 }, { kind: 'flat', diameter: 6.35 }]
  const triangles = part.indices.length / 3
  let bits = '', h = 0x811c9dc5
  for (let n = 0; n < count; n++) {
    const t = Math.floor(rand() * triangles), v = part.indices[3 * t + Math.floor(rand() * 3)]
    const x = part.positions[3 * v], y = part.positions[3 * v + 1], z = part.positions[3 * v + 2]
    const cutter = cutters[n % cutters.length], len = rand() * 10, a = rand() * 2 * Math.PI
    const move: LinearSweep = { x0: x + rand() - 0.5, y0: y + rand() - 0.5, z0: z + rand() * 2.5 - 0.5, x1: 0, y1: 0, z1: 0 }
    move.x1 = move.x0 + len * Math.cos(a); move.y1 = move.y0 + len * Math.sin(a); move.z1 = move.z0 + rand() * 2 - 1
    const clear = partSweepClear(part, move, cutter)
    bits += clear ? '1' : '0'
    h = Math.imul(h ^ (clear ? 1 : 0) ^ (n << 1), 16777619) >>> 0
  }
  return `${bits.split('1').length - 1}/${count}:${h.toString(16)}`
}

describe('board #32: the part sweep reads the Surface seam\'s triangle index', () => {
  // Recorded on main 126162ade (partSweep.ts with its own bins) and unchanged after the move.
  it('gives main\'s answer on every recorded sweep of two real parts', () => {
    expect(answers(load('src/tests/fixtures/WO-2935/attempt3/Plate-NEMA17.stl'), 4000)).toBe(PARITY.plate)
    expect(answers(load('src/tests/fixtures/WO-2757/dome_on_plate.stl'), 4000)).toBe(PARITY.dome)
  })

  it('cannot certify a ride on a malformed part or without the Surface port', () => {
    const move = { x0: 0, y0: 0, z0: 10, x1: 1, y1: 0, z1: 10 }, flat = { kind: 'flat' as const, diameter: 3 }
    const floor = { positions: Float32Array.of(-5, -5, 0, 5, -5, 0, 0, 5, 0), indices: Uint32Array.of(0, 1, 2) }
    expect(partSweepClear(floor, move, flat)).toBe(true)
    expect(partSweepClear({ ...floor, indices: Uint32Array.of(0, 1, 7) }, move, flat)).toBe(false)
    const original = linkRuntime()
    installLinkRuntime({ ...original, partTriangles: () => undefined })
    try { expect(partSweepClear(floor, move, flat)).toBe(false) } finally { installLinkRuntime(original) }
  })

  it('import guard: one triangle index, in the Surface seam, which imports nothing', () => {
    const root = process.cwd()
    const walk = (dir: string): string[] => readdirSync(fixturePath(dir), { withFileTypes: true }).flatMap(e =>
      e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : [])
    const rel = (p: string) => relative(root, p).split(sep).join('/')
    const found = walk(join(root, 'src')).filter(f => !rel(f).startsWith('src/tests/'))
      .filter(f => /class\s+PartBins\b|function\s+partTriangleIndex\b/.test(readFileSync(fixturePath(f), 'utf8'))).map(rel)
    expect(found).toEqual(['src/cam3d/kernel/partTriangleIndex.ts'])
    expect(readFileSync(fixturePath(join(root, 'src/cam3d/kernel/partTriangleIndex.ts')), 'utf8')).not.toMatch(/^import /m)
    // Architect 11-20: Linking keeps no triangle-bin code of its own; it reads the Surface index only through the port.
    const linking = walk(join(root, 'src/kernel/linking')).filter(f => /class\s+\w*Bins\b|WeakMap<Float32Array|\.bins\b|\bbins\s*[=:]|partTriangleIndex|cam3d\/kernel/.test(readFileSync(fixturePath(f), 'utf8'))).map(rel)
    expect(linking).toEqual([])
    const sweep = readFileSync(fixturePath(join(root, 'src/kernel/linking/partSweep.ts')), 'utf8')
    expect(sweep).not.toMatch(/bins|WeakMap|cam3d/)
    expect(sweep).toMatch(/linkRuntime\(\)\.partTriangles\(/)
  })
})

const PARITY = {
  plate: '1364/4000:44acc02f',
  dome: '1094/4000:6c310feb',
}
