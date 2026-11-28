// @vitest-environment jsdom
// Part-open speed (11-03): the view cube's WebGL probe ran on every part open, and handing its
// context back (loseContext) blocks until the GPU process tears it down: ~2 s of the editor mount
// in a software-GL browser. A yes is kept for the page; a no is asked again.
import { afterEach, describe, expect, it, vi } from 'vitest'

type Probe = { kinds: string[]; lost: number }

function stubWebgl(answer: () => boolean): { probe: Probe; restore: () => void } {
  const previous = HTMLCanvasElement.prototype.getContext
  const probe: Probe = { kinds: [], lost: 0 }
  const fakeGl = { getExtension: (name: string) => (name === 'WEBGL_lose_context' ? { loseContext: () => { probe.lost++ } } : null) }
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string) {
    if (kind === 'webgl' || kind === 'webgl2') { probe.kinds.push(kind); return answer() ? fakeGl : null }
    return null
  } as unknown as typeof HTMLCanvasElement.prototype.getContext
  return { probe, restore: () => { HTMLCanvasElement.prototype.getContext = previous } }
}

async function freshProbe(): Promise<() => boolean> {
  vi.resetModules()
  return (await import('../../components/model3d/workbench/WorkbenchViewCube')).webglAvailable
}

let restore = () => {}
afterEach(() => restore())

describe('view cube WebGL probe: once per page', () => {
  it('a yes is kept: the second part open neither asks for a context nor loses one', async () => {
    const s = stubWebgl(() => true); restore = s.restore
    const webglAvailable = await freshProbe()
    expect(webglAvailable()).toBe(true)
    expect(webglAvailable()).toBe(true)
    expect(webglAvailable()).toBe(true)
    expect(s.probe.kinds).toEqual(['webgl2'])
    expect(s.probe.lost).toBe(1)
  })

  it('a no is asked again, and a later yes is then kept', async () => {
    let gl = false
    const s = stubWebgl(() => gl); restore = s.restore
    const webglAvailable = await freshProbe()
    expect(webglAvailable()).toBe(false)
    gl = true
    expect(webglAvailable()).toBe(true)
    expect(webglAvailable()).toBe(true)
    expect(s.probe.kinds).toEqual(['webgl2', 'webgl', 'webgl2'])
    expect(s.probe.lost).toBe(1)
  })
})
