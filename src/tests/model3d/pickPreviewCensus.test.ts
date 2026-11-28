// Pick preview census (owner 11-05): "Every pick shows what a click will pick, and snaps, before the
// click." Lists every pick mode in the app and fails on one whose click is not mirrored by a hover
// preview:
//   - Design and Sketch (the Model workspace canvas): every call in SceneView's canvas onClick that
//     takes the pointer position is a pick; each must be a census row, and that row's hover must be
//     wired in the same canvas's onPointerMove.
//   - The Point, Axis and Plane palettes: the click and the hover use ONE resolver (datumPickHit),
//     so hover and click can never disagree.
//   - Setup, Toolpath and Probing (the CAM viewport): every pick-mode entry point there must arm a
//     pointer-move hover, and the census must name each one.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CAM_PICK_MODE_CENSUS, PICK_MODE_CENSUS, datumPickFilters, datumPickHit } from '../../components/model3d/runtime/pickPreview'
import type { DialogState } from '../../components/model3d/runtime/previewTypes'
import type { PickHit } from '../../viewport3d'

const src = (file: string): string => readFileSync(`src/${file}`, 'utf8')
const SCENE = src('components/model3d/runtime/view/SceneView.tsx')

/** The canvas handler body that starts at `marker` and ends at the next JSX attribute handler. */
function handlerBlock(text: string, marker: string, end: string): string {
  const start = text.indexOf(marker)
  expect(start, marker).toBeGreaterThan(-1)
  const stop = text.indexOf(end, start + marker.length)
  expect(stop, end).toBeGreaterThan(start)
  return text.slice(start, stop)
}
// The canvas click opens with its click-vs-drag gate (be26e6cdf6) since 11-10.
const CLICK = handlerBlock(SCENE, 'onClick={(e) => {\n            // A click consumes its press', 'onPointerMove={(e) => {')
const MOVE = handlerBlock(SCENE, 'onPointerMove={(e) => {', '        />\n')

describe('pick preview census', () => {
  it('every canvas click that picks at the pointer is a census row', () => {
    const picks = new Set<string>()
    for (const m of CLICK.matchAll(/([A-Za-z0-9_.]+)\(\s*(?:\{\s*)?(?:clientX:\s*)?e\.clientX/g)) picks.add(m[1])
    for (const m of CLICK.matchAll(/([A-Za-z_.]+)\(ray\)/g)) picks.add(m[1])
    for (const m of CLICK.matchAll(/([A-Za-z_.]+)\(pickStlBodyAt\(/g)) picks.add(m[1])
    // The STL fallbacks inside an armed kernel tool share that tool's row; they are listed here
    // with the hover that previews them.
    const insideArmedTool: Record<string, string> = {
      pickStlBodyAt: 'stlTools.hover', startStlToolFromPick: 'stlTools.hover',
      startStlFilletAt: 'hoverStlFilletEdgeAt', explainStlFilletPick: 'hoverStlFilletEdgeAt',
      startStlChamferAt: 'hoverStlChamferEdgeAt', startStlShellAt: 'stlTools.hover', startStlDraftAt: 'stlTools.hover',
      computeUi4Ray: 'computeUi4Ray', 'measure.handlePointerClick': 'measure.handlePointerMove', 'appearance.handlePointerClick': 'appearance.handlePointerMove',
    }
    const rows = new Set(PICK_MODE_CENSUS.map((row) => row.click))
    // emptyAt picks nothing: it only decides whether a click on empty space exits an armed tool.
    const notAPick = new Set(['emptyAt'])
    const missing = [...picks].filter((call) => !rows.has(call) && insideArmedTool[call] === undefined && !notAPick.has(call))
    expect(missing, 'a pick with no census row (add it to PICK_MODE_CENSUS with its hover)').toEqual([])
    for (const hover of Object.values(insideArmedTool)) expect(MOVE, hover).toContain(hover)
  })

  it('every census row clicks and previews in its own file', () => {
    for (const row of PICK_MODE_CENSUS) {
      const text = src(row.file)
      expect(text, `${row.id}: click ${row.click}`).toContain(row.click)
      const hoverIn = row.file === 'components/model3d/runtime/view/SceneView.tsx' ? MOVE : text
      expect(hoverIn, `${row.id}: hover ${row.hover}`).toContain(row.hover)
    }
  })

  it('the Point, Axis and Plane palettes hover and click through one resolver', () => {
    const click = src('components/model3d/runtime/useCanvasClick.ts')
    const hover = src('components/model3d/runtime/usePickHandlers.ts')
    expect(click.match(/datumPickHit\(dialog, pickBy\)/g)?.length).toBe(3)
    expect(hover).toContain('datumPickHit(dialog,')
    expect(click).not.toMatch(/const filter: SelectionFilterMode = dialog\./)
  })

  it('the datum filters are the ones each palette type picks', () => {
    const point = (pointType: string) => ({ kind: 'point-datum', mode: 'create', pointType, initialName: 'P' }) as unknown as DialogState
    const axis = (axisType: string) => ({ kind: 'axis', mode: 'create', axisType }) as unknown as DialogState
    const plane = (planeType: string) => ({ kind: 'picked-plane', mode: 'create', planeType, initialName: 'Q' }) as unknown as DialogState
    expect(datumPickFilters(point('vertex'))).toEqual(['vertex'])
    expect(datumPickFilters(point('circle-centre'))).toEqual(['edge', 'face'])
    expect(datumPickFilters(axis('cylinder'))).toEqual(['face'])
    expect(datumPickFilters(axis('edge'))).toEqual(['edge'])
    expect(datumPickFilters(axis('two-points'))).toEqual(['vertex'])
    expect(datumPickFilters(plane('three-points'))).toEqual(['vertex'])
    expect(datumPickFilters(plane('two-edges'))).toEqual(['edge'])
    expect(datumPickFilters(plane('tangent'))).toEqual(['face'])
    expect(datumPickFilters({ kind: 'none' })).toEqual([])
    // first filter that hits wins: an edge outranks the face behind it
    const face = { kind: 'face', id: 'f', bodyId: 'b' } as unknown as PickHit
    const edge = { kind: 'edge', id: 'e', bodyId: 'b' } as unknown as PickHit
    expect(datumPickHit(point('circle-centre'), (f) => (f === 'edge' ? edge : face))).toBe(edge)
    expect(datumPickHit(point('circle-centre'), (f) => (f === 'face' ? face : null))).toBe(face)
  })

  it('every CAM viewport pick mode arms a pointer-move hover', () => {
    const cam = src('lib/viewport/CNCViewport.ts')
    const methodBody = (name: string): string => {
      const start = cam.search(new RegExp(`\\n  ${name}\\(`))
      expect(start, name).toBeGreaterThan(-1)
      const next = cam.slice(start + 1).search(/\n {2}(?:private |public )?[A-Za-z_]+(?:\s*=\s*\(|\()/)
      return cam.slice(start, next === -1 ? undefined : start + 1 + next)
    }
    for (const row of CAM_PICK_MODE_CENSUS) {
      expect(methodBody(row.method), `${row.method} arms a hover`).toContain("addEventListener('mousemove'")
    }
    // A new pick mode (a method that arms a pick callback) must join the census.
    const armers = new Set<string>()
    const lines = cam.split('\n')
    lines.forEach((line, i) => {
      if (!/this\.\w*[Pp]ick\w*Callback = (?!null)(?!this\.\w+ \?)/.test(line) || /HoverCallback/.test(line)) return
      for (let j = i; j > 0; j--) {
        const m = /^ {2}(?:private |public )?([A-Za-z_]+)\(/.exec(lines[j])
        if (m) { armers.add(m[1]); break }
      }
    })
    const named = new Set(CAM_PICK_MODE_CENSUS.map((row) => row.method))
    expect([...armers].filter((m) => !named.has(m))).toEqual([])
  })
})
