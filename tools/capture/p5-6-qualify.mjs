// P5-6 evidence adapter. Scores retained production Generate dumps; never
// supplies an alternate planner payload or modifies generated motion.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { withViteCaptureServer, CHROMIUM_CAPTURE_ARGS } from './lib/harness.mjs'
const root = path.resolve(process.env.P56_EVIDENCE || '.test-scratch/p5-6')
await withViteCaptureServer({ port: 5199, repoRoot: process.cwd(), timeoutMs: 300000, watch: false }, async ({ baseUrl }) => {
  const browser = await chromium.launch({ headless: true, args: CHROMIUM_CAPTURE_ARGS })
  try {
    const page = await browser.newPage()
    await page.goto(`${baseUrl}?newui=1&dev=1`, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => !!window.__camStore, null, { timeout: 120000 })
    for (const side of (process.env.P56_SIDES || 'before,after').split(',')) {
      const results = []
      for (const kind of ['pocket', 'contour', 'contour-ramp', 'chamfer']) {
        const dump = JSON.parse(fs.readFileSync(path.join(root, side, `${kind}-moves.json`)))
        const result = await page.evaluate(async ({ dump, kind, side }) => {
          const { captureToolpathQuality } = await import('/src/lib/analysis/toolpathQualityCapture.ts')
          const { measureAcceptance } = await import('/src/lib/analysis/toolpathAcceptance.ts')
          const { transformLoopPoints, isWorldBakedLayer } = await import('/src/store/dispatchGeo.ts')
          const { postProgram, buildPostInput, LINUXCNC_CONFIG } = await import('/src/lib/post/index.ts')
          const { resolveFeedrates } = await import('/src/lib/cam/feedrates.ts')
          const { measureExactFlatGouge } = await import('/src/lib/analysis/toolpathExactGouge.ts')
          const { project, operation, tool } = dump
          if (kind === 'chamfer') {
            const input = buildPostInput({ ...project, toolLibrary: [tool] }, project.setups[0])
            return { post: postProgram(input, LINUXCNC_CONFIG), source: { side, kind,
              postInputStatus: input.setup.operations.map(o => o.op.status) } }
          }
          const geometry = project.geometry[0]
          const targetLoops = geometry.loops.map(l => ({ ...l, points: geometry.layers2d?.some(layer => layer.id === l.layerId && isWorldBakedLayer(layer))
            ? l.points : transformLoopPoints(l.points, geometry) }))
          const { min, max } = project.stocks[0].bounds
          const stockBounds = { minX: min.x, minY: min.y, minZ: min.z, maxX: max.x, maxY: max.y, maxZ: max.z }
          const score = await captureToolpathQuality({ operation, tool, holder: dump.holder, machine: project.machine, stockBounds,
            positions: new Float32Array(), authoredProfile: true, targetLoops, fixture: `LATER-23:${kind}`, family: operation.type,
            cellMm: .25, retainPerMove: false })
          // Import-time IDs vary, but the DXF, world loops, dimensions and full
          // numeric recipe must match. Replace only those entity references.
          score.context.recipe.params.geometryId = '<same imported rectangle>'
          score.context.recipe.params.loopIds = targetLoops.map(l => l.points)
          score.context.recipe.geometrySelections = []
          // Independent protected material from the imported rectangle and the
          // loaded stock: Pocket keeps the surrounding frame; Contour the body.
          const xs = targetLoops[0].points.map(p => p.x), ys = targetLoops[0].points.map(p => p.y)
          const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
          const triangles = []
          const box = (a, b, c, d) => {
            const p = [[a,c,min.z],[b,c,min.z],[b,d,min.z],[a,d,min.z],[a,c,max.z],[b,c,max.z],[b,d,max.z],[a,d,max.z]]
            for (const [i,j,k] of [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]]) triangles.push(...p[i],...p[j],...p[k])
          }
          if (kind === 'pocket') { box(min.x,x0,min.y,max.y);box(x1,max.x,min.y,max.y);box(x0,x1,min.y,y0);box(x0,x1,y1,max.y) }
          else box(x0,x1,y0,y1)
          const part = { positions: new Float32Array(triangles), indices: Uint32Array.from({ length: triangles.length / 3 }, (_, i) => i) }
          const acceptance = await measureAcceptance({ operation, tool, machine: project.machine, stockBounds, part,
            family: operation.type, cellMm: .25 })
          const gouge = measureExactFlatGouge(part, tool.diameter, dump.moves, { stepMm: .05 })
          // Use the normal post input/validator with the captured runtime library.
          const postingProject = { ...project, toolLibrary: [tool] }
          const input = buildPostInput(postingProject, postingProject.setups[0])
          const post = postProgram(input, LINUXCNC_CONFIG)
          return { score, acceptance, gouge, post, source: { side, kind, postInputStatus: input.setup.operations.map(o => o.op.status),
            worldLoops: targetLoops.map(l => l.points), resolvedFeeds: resolveFeedrates(tool, operation.feedrateOverride) } }
        }, { dump, kind, side })
        fs.writeFileSync(path.join(root, side, `${kind}-qualification.json`), JSON.stringify(result))
        assert.ok(result.post.ok, JSON.stringify(result.post.diagnostics))
        fs.writeFileSync(path.join(root, side, `${kind}.ngc`), result.post.gcode)
        if (kind === 'chamfer') {
          console.log(side, kind, 'normal post passed')
          continue
        }
        assert.equal(result.gouge.movesOverThreshold, 0, `${side}/${kind}: I2`)
        assert.equal(result.acceptance.travel.contactMoves, 0, `${side}/${kind}: I4`)
        results.push({ fixture: `LATER-23:${kind}`, type: dump.operation.type, status: 'measured', score: result.score })
        console.log(side, kind, JSON.stringify({ I2: result.gouge.movesOverThreshold, maxGougeMm: result.gouge.maxGougeMm,
          I4: result.acceptance.travel.contactMoves, moves: dump.moves.length, postedArcs: result.post.gcode.split('\n').filter(l => /^G0?[23]\s/.test(l)).length }))
      }
      fs.writeFileSync(path.join(root, side, 'quality.json'), JSON.stringify({ results }))
    }
  } finally { await browser.close() }
})
