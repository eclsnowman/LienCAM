import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { unzipSync, strFromU8 } from 'fflate'
import { describe, expect, it } from 'vitest'

// One sketch environment (11-02): a part's sketch holds layers in the part editor exactly as a 2D
// part's does (WO-3357). WO-3363 brought the samples' 2D sketches to that shape; the sketches stored
// inside a part's model document (the base64 archive in `document` / `modelItems[].document`) must
// carry it too, or the part editor opens them with no Layers drop-down.
// The starter kit (examples/) and the in-app Help walkthroughs (public/help/) ship and open in
// the part editor too.
const SAMPLE_DIRS = ['Example Projects', 'Sample Parts', 'examples', join('public', 'help')]
const samples = SAMPLE_DIRS.flatMap(dir =>
  (readdirSync(dir, { recursive: true }) as string[]).filter(name => name.endsWith('.camproject')).map(name => join(dir, name)))

type Sketchish = { layerId?: unknown; layers?: Array<{ id?: unknown }>; currentLayerId?: unknown; entities?: Array<{ layerId?: unknown }> }
type Node = { id: string; payload?: { sketch?: Sketchish } }

function modelSketches(file: string): Array<{ node: string; sketch: Sketchish }> {
  const project = JSON.parse(readFileSync(file, 'utf8')) as { document?: unknown; modelItems?: Array<{ document?: unknown }> }
  const archives = [project.document, ...(project.modelItems ?? []).map(m => m.document)].filter((d): d is string => typeof d === 'string')
  return archives.flatMap(b64 => {
    const doc = JSON.parse(strFromU8(unzipSync(Buffer.from(b64, 'base64'))['document.json'])) as { dag?: { nodes?: Node[] } }
    return (doc.dag?.nodes ?? []).filter(n => n.payload?.sketch).map(n => ({ node: n.id, sketch: n.payload!.sketch! }))
  })
}

describe('every sketch in a shipped sample part has layers', () => {
  it('the Full Suite part holds a sketch to check', () => {
    expect(modelSketches(join('Example Projects', 'Full Suite.camproject')).length).toBeGreaterThan(0)
  })

  it.each(samples)('%s', file => {
    for (const { node, sketch } of modelSketches(file)) {
      expect(sketch.layerId, `${node}: old one-layer field`).toBeUndefined()
      expect(Array.isArray(sketch.layers) && sketch.layers.length > 0, `${node}: layers`).toBe(true)
      expect(sketch.layers!.map(l => l.id), `${node}: current layer`).toContain(sketch.currentLayerId)
      for (const e of sketch.entities ?? []) expect(e.layerId, `${node}: entity layer`).toBe(sketch.currentLayerId)
    }
  })
})
