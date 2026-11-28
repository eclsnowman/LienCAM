import { readFileSync } from 'node:fs'
import { beforeAll, expect, it } from 'vitest'
import { allowanceWallContour, preserveAllowanceChords } from '../../../lib/cam/adaptiveClearing2d/engine/allowancePath'
import { ensureEngineClipperReady, offsetClosed, loopArea } from '../../../lib/cam/adaptiveClearing2d/engine/clipperEngine'
import { cleanPath, closePath } from '../../../lib/cam/adaptiveClearing2d/engine/geom'
import { cutterRouteCutsWall } from '../../../lib/cam/adaptiveClearing2d/engine/cutterRouteCutsWall'
import type { Project } from '../../../types'

beforeAll(ensureEngineClipperReady)

it('retains the authored Kidney skin through round offset and cleanup', () => {
  const project = JSON.parse(readFileSync('Example Projects/Adaptive Clearing Shapes.camproject', 'utf8')) as Project
  const geometry = project.geometry.find(g => g.name === 'Kidney')!
  const walls = geometry.loops!.filter(l => l.closed).map(l => {
    const points = l.points.map(p => ({ x: p.x + geometry.position.x, y: p.y + geometry.position.y }))
    return loopArea(points) < 0 ? points.reverse() : points
  })
  const radius = 2, leave = 0.5, tolerance = 0.1, arcTol = tolerance / 4
  const rough = offsetClosed(walls, -(radius + leave + tolerance / 2), arcTol)
  const finish = allowanceWallContour(walls, radius + leave, arcTol)
  for (const path of [...rough, ...finish]) {
    const raw = closePath(path)
    const cleaned = preserveAllowanceChords(raw, cleanPath(raw, tolerance / 4), walls, radius + leave, tolerance / 4)
    expect(cleaned.length, 'cleanup still removes redundant samples').toBeLessThan(raw.length)
    expect(cutterRouteCutsWall(cleaned, walls, radius + leave), 'full cutter plus requested 0.5 mm skin').toBe(false)
  }
})
