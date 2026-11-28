// WO-3302: the live tool drawing in M1's flat style. The tool is drawn from its profile, from the
// tip up: the cutting part in the pale accent with its helix, the shank in the neutral face, and
// flat dimension lines (accent arrows, boxed values) for the cutter and shank diameters, the flute
// length and the overall length. A step that changes diameter gets a taper callout. Colours are
// theme tokens (toolLibrary.css), so the drawing follows the theme. The row glyph uses the same
// profile, squeezed into a list-row picture.
import { useId } from 'react'
import { useText } from '../../i18n'
import { buildToolProfile, type ProfileVertex } from '../../lib/tool/toolProfile'
import { units } from '../../lib/units'
import type { Tool } from '../../types'
import { taperStep } from './model'

const W = 520
const H = 560
const EPS = 1e-9
/** An SVG coordinate, to a tenth of a unit. */
const px = (n: number) => String(Math.round(n * 10) / 10)

/** The outline between two heights (z from the tip), cut where the profile crosses them. */
function slice(vertices: readonly ProfileVertex[], z0: number, z1: number): ProfileVertex[] {
  const out: ProfileVertex[] = []
  const at = (a: ProfileVertex, b: ProfileVertex, z: number): ProfileVertex => ({ z, r: a.r + ((b.r - a.r) * (z - a.z)) / (b.z - a.z) })
  for (let i = 0; i < vertices.length; i++) {
    const v = vertices[i]
    const prev = vertices[i - 1]
    if (prev && prev.z < z0 - EPS && v.z > z0 + EPS) out.push(at(prev, v, z0))
    if (v.z >= z0 - EPS && v.z <= z1 + EPS) out.push(v)
    if (prev && prev.z < z1 - EPS && v.z > z1 + EPS) out.push(at(prev, v, z1))
  }
  return out
}

/** A closed outline: the right side up, then the mirrored left side down. */
function outline(points: readonly ProfileVertex[], x: (r: number) => number, y: (z: number) => number): string {
  if (points.length === 0) return ''
  const right = points.map(p => `${px(x(p.r))},${px(y(p.z))}`)
  const left = [...points].reverse().map(p => `${px(x(-p.r))},${px(y(p.z))}`)
  return [...right, ...left].join(' ')
}

function Dim(p: { testId: string; x1: number; y1: number; x2: number; y2: number; label: string; marker: string }) {
  const mx = (p.x1 + p.x2) / 2
  const my = (p.y1 + p.y2) / 2
  const w = Math.max(68, p.label.length * 7.4 + 14)
  return (
    <g data-testid={p.testId}>
      <path className="tl-dw-dim" d={`M${p.x1} ${p.y1} L${p.x2} ${p.y2}`} markerStart={`url(#${p.marker})`} markerEnd={`url(#${p.marker})`} />
      <g transform={`translate(${mx},${my})`}>
        <rect className="tl-dw-box" x={-w / 2} y={-11} width={w} height={22} rx={5} />
        <text className="tl-dw-value" y={4} textAnchor="middle">{p.label}</text>
      </g>
    </g>
  )
}

export function ToolDrawing({ tool }: { tool: Tool }) {
  const own = useText('ui2-tool-library.wo3302')
  const id = useId().replace(/:/g, '')
  const profile = buildToolProfile(tool)
  const v = profile.vertices
  const top = v.length ? v[v.length - 1].z : tool.overallLength
  const length = Math.max(top, EPS)
  const maxR = Math.max(EPS, ...v.map(p => p.r))
  const fluteTop = Math.min(Math.max(profile.fluteTopZ, 0), length)
  const k = Math.min((H - 150) / length, (W - 340) / (2 * maxR))
  const cx = 250
  const tipY = H - 80
  const X = (r: number) => cx + r * k
  const Y = (z: number) => tipY - z * k
  const rTop = v.length ? v[v.length - 1].r : tool.shankDiameter / 2
  const rTip = Math.max(...slice(v, 0, Math.min(fluteTop, length)).map(p => p.r), EPS)
  const fluteOutline = outline(slice(v, 0, fluteTop), X, Y)
  const shankOutline = fluteTop < length - EPS ? outline(slice(v, fluteTop, length), X, Y) : ''
  const edge = X(maxR)
  const xLf = edge + 50
  const xOal = xLf + 84
  const helix = Array.from({ length: Math.max(1, Math.ceil((fluteTop * k) / 38) + 1) }, (_, n) =>
    `M${px(cx - maxR * k - 4)} ${px(tipY + 14 - n * 38)} L${px(cx + maxR * k + 4)} ${px(tipY - 26 - n * 38)}`).join(' ')
  const dia = (d: number) => `Ø ${units.formatLength(d, { withUnit: false, precision: 2 })}`
  const len = (l: number) => units.formatLength(l, { withUnit: false, precision: 1 })
  const taper = taperStep(tool)
  const taperMid = taper ? Y(taper.z + taper.length / 2) : 0
  const taperAngle = taper ? (Math.atan(Math.abs(taper.upper - taper.lower) / 2 / taper.length) * 180) / Math.PI : 0
  const marker = `tl-ar-${id}`
  const clip = `tl-fl-${id}`
  return (
    <svg className="tl-dw" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={tool.name}>
      <defs>
        <marker id={marker} viewBox="0 0 10 10" refX="5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path className="tl-dw-arrow" d="M1 1L9 5L1 9" />
        </marker>
        <clipPath id={clip}><polygon points={fluteOutline} /></clipPath>
      </defs>
      {shankOutline && <polygon className="tl-dw-shank" points={shankOutline} />}
      {fluteOutline && <polygon className="tl-dw-flute" points={fluteOutline} />}
      {fluteOutline && <path className="tl-dw-helix" d={helix} clipPath={`url(#${clip})`} />}
      <path
        className="tl-dw-ext"
        d={`M${X(rTop) + 8} ${Y(length)} H${xOal + 10} M${X(rTip) + 8} ${Y(fluteTop)} H${xLf + 10} M${X(rTip) + 8} ${tipY} H${xOal + 10}`}
      />
      {taper && (
        <g data-testid="tl-dim-taper">
          <path className="tl-dw-leader" d={`M${cx - Math.max(taper.lower, taper.upper) / 2 * k - 6} ${taperMid} H${150}`} />
          <g transform={`translate(${92},${taperMid})`}>
            <rect className="tl-dw-box" x={-62} y={-24} width={124} height={48} rx={5} />
            <text className="tl-dw-caption" y={-5} textAnchor="middle">{`${own('dimTaper')} · ${Math.round(taperAngle)}°`}</text>
            <text className="tl-dw-value" y={13} textAnchor="middle">
              {`Ø${units.formatLength(taper.lower, { withUnit: false, trim: true })} → Ø${units.formatLength(taper.upper, { withUnit: false, trim: true })} · ${len(taper.length)}`}
            </text>
          </g>
        </g>
      )}
      <Dim testId="tl-dim-cutter" x1={X(-tool.diameter / 2)} y1={tipY + 32} x2={X(tool.diameter / 2)} y2={tipY + 32} label={dia(tool.diameter)} marker={marker} />
      <Dim testId="tl-dim-shank" x1={X(-rTop)} y1={Y(length) - 22} x2={X(rTop)} y2={Y(length) - 22} label={dia(tool.shankDiameter)} marker={marker} />
      <Dim testId="tl-dim-lf" x1={xLf} y1={Y(fluteTop)} x2={xLf} y2={tipY} label={own('dimLf', { value: len(tool.fluteLength) })} marker={marker} />
      <Dim testId="tl-dim-oal" x1={xOal} y1={Y(length)} x2={xOal} y2={tipY} label={own('dimOal', { value: len(tool.overallLength) })} marker={marker} />
    </svg>
  )
}

/** The tool's side view for a Browser row: the same profile, fitted to a small picture. */
export function CutterGlyph({ tool }: { tool: Tool }) {
  const profile = buildToolProfile(tool)
  const v = profile.vertices
  const length = Math.max(v.length ? v[v.length - 1].z : tool.overallLength, EPS)
  const maxR = Math.max(EPS, ...v.map(p => p.r))
  const fluteTop = Math.min(Math.max(profile.fluteTopZ, 0), length)
  const X = (r: number) => 9 + (r / maxR) * 7
  const Y = (z: number) => 29 - (z / length) * 28
  const flute = outline(slice(v, 0, fluteTop), X, Y)
  const shank = fluteTop < length - EPS ? outline(slice(v, fluteTop, length), X, Y) : ''
  return (
    <svg className="tl-cutter" width="18" height="30" viewBox="0 0 18 30" aria-hidden="true">
      {shank && <polygon className="tl-dw-shank" points={shank} />}
      {flute && <polygon className="tl-dw-flute" points={flute} />}
    </svg>
  )
}
