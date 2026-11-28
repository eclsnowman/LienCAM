// WO-3303, WO-3321: the machine drawn as a shaded square gantry in the icon family's projection
// (M1 picture w3-machine-area): an extrusion rail along each side with a bearing block under
// each gantry leg, both legs at the SAME Y (the slaved pair stays square), raked side plates, a
// beam carrying two rails and a ballscrew, then the X carriage, Z plate and spindle. The bed and
// the dashed travel envelope come from the machine's travel, and X/Y/Z name the travel in mm.
// Colours are theme tokens, never literals.
import { units } from '../../lib/units'

export interface GantryDrawingProps {
  readonly travel: { x: number; y: number; z: number }
  /** The accessible name of the picture (the screen's words). */
  readonly label: string
  /** Draw the X/Y/Z travel labels (the Machine page; the Overview tile is too small). */
  readonly dimensions?: boolean
}

type Pt = readonly [number, number]
const C = Math.sqrt(3) / 2
/** The icon family's projection: machine X runs down-right, Y down-left, Z up. */
const P = (x: number, y: number, z: number): Pt => [(x - y) * C, (x + y) * 0.5 - z]
const N = ['var(--ic-top)', 'var(--ic-front)', 'var(--ic-side)'] as const
const A = ['var(--ic-acc-top)', 'var(--ic-acc-left)', 'var(--ic-acc-right)'] as const
const D = ['var(--tx3)', 'var(--b1)', 'var(--b1)'] as const
const W = ['var(--stock-top)', 'var(--stock-front)', 'var(--stock-side)'] as const
type Faces = readonly [string, string, string]

interface Poly { readonly pts: readonly Pt[]; readonly fill: string; readonly stroke?: string; readonly dash?: boolean }

export function GantryDrawing({ travel, label, dimensions = false }: GantryDrawingProps) {
  const X = Math.max(travel.x, 1)
  const Y = Math.max(travel.y, 1)
  // the frame's own parts keep their size relative to the larger of X and Y (drawn at 600 x 400)
  const k = Math.max(X, Y) / 600
  const Z = Math.max(travel.z, 120 * k)
  const gy = Y * 0.425
  const z0 = Z + 76 * k
  const zTop = z0 + 60 * k
  const polys: Poly[] = []
  const add = (pts: Pt[], fill: string, stroke?: string, dash?: boolean) => { polys.push({ pts, fill, stroke, dash }) }
  const box = (x0: number, x1: number, y0: number, y1: number, za: number, zb: number, f: Faces = N) => {
    add([P(x0, y1, za), P(x1, y1, za), P(x1, y1, zb), P(x0, y1, zb)], f[1])
    add([P(x1, y0, za), P(x1, y1, za), P(x1, y1, zb), P(x1, y0, zb)], f[2])
    add([P(x0, y0, zb), P(x1, y0, zb), P(x1, y1, zb), P(x0, y1, zb)], f[0])
  }
  // a side plate: a [y, z] outline pushed along x; the edges that face the viewer, then the outer face
  const plate = (yz: readonly (readonly [number, number])[], x0: number, x1: number) => {
    yz.forEach((a, i) => {
      const b = yz[(i + 1) % yz.length]
      const n = [b[1] - a[1], -(b[0] - a[0])]
      if (n[0] + n[1] > 0) add([P(x0, a[0], a[1]), P(x1, a[0], a[1]), P(x1, b[0], b[1]), P(x0, b[0], b[1])], n[1] > n[0] ? A[0] : A[1])
    })
    add(yz.map(([y, z]) => P(x1, y, z)), A[2])
  }
  const cyl = (x: number, y: number, r: number, za: number, zb: number) => {
    const ring = (z: number) => Array.from({ length: 33 }, (_, i) => { const t = (135 - i * 180 / 32) * Math.PI / 180; return P(x + r * Math.cos(t), y + r * Math.sin(t), z) })
    add([...ring(za), ...ring(zb).reverse()], N[1])
    add(Array.from({ length: 48 }, (_, i) => { const t = i / 48 * Math.PI * 2; return P(x + r * Math.cos(t), y + r * Math.sin(t), zb) }), N[0])
  }
  const side = (x: number) => {
    box(x, x + 40 * k, -40 * k, Y + 40 * k, 0, 50 * k)
    box(x + 13 * k, x + 27 * k, -40 * k, Y + 40 * k, 50 * k, 56 * k, D)
    box(x + 8 * k, x + 32 * k, gy - 42 * k, gy + 42 * k, 56 * k, 70 * k, D)
  }
  const legOutline = [[gy - 75 * k, 70 * k], [gy + 75 * k, 70 * k], [gy + 30 * k, zTop], [gy - 30 * k, zTop]] as const
  const legs: { x: number; from: number; to: number }[] = []
  const leg = (x: number) => { const from = polys.length; plate(legOutline, x, x + 14 * k); legs.push({ x, from, to: polys.length }) }
  const rails: { from: number; to: number }[] = []
  const sideRail = (x: number) => { const from = polys.length; side(x); rails.push({ from, to: polys.length }) }

  sideRail(-70 * k)
  box(-30 * k, X + 30 * k, -30 * k, Y + 30 * k, 0, 30 * k, W)
  add([P(0, 0, 32 * k), P(X, 0, 32 * k), P(X, Y, 32 * k), P(0, Y, 32 * k)], 'none', 'var(--acc)', true)
  const travelAt = polys.length - 1
  leg(-58 * k)
  const beamFrom = polys.length
  box(-44 * k, X + 44 * k, gy - 28 * k, gy + 18 * k, z0, zTop)
  box(-44 * k, X + 44 * k, gy + 18 * k, gy + 24 * k, zTop - 16 * k, zTop - 10 * k, D)
  box(-44 * k, X + 44 * k, gy + 18 * k, gy + 24 * k, z0 + 8 * k, z0 + 14 * k, D)
  const beamTo = polys.length
  const screw = [P(-44 * k, gy + 22 * k, z0 + 29 * k), P(X + 44 * k, gy + 22 * k, z0 + 29 * k)] as const
  const afterScrew = polys.length
  sideRail(X + 30 * k)
  leg(X + 44 * k)
  const cx = X / 2
  box(cx - 42 * k, cx + 42 * k, gy + 24 * k, gy + 34 * k, z0 - 46 * k, zTop + 6 * k, A)
  box(cx - 34 * k, cx - 24 * k, gy + 34 * k, gy + 39 * k, z0 - 46 * k, zTop + 2 * k, D)
  box(cx + 24 * k, cx + 34 * k, gy + 34 * k, gy + 39 * k, z0 - 46 * k, zTop + 2 * k, D)
  box(cx - 32 * k, cx + 32 * k, gy + 39 * k, gy + 47 * k, z0 - 84 * k, z0 + 18 * k)
  cyl(cx, gy + 78 * k, 30 * k, z0 - 88 * k, z0)
  cyl(cx, gy + 78 * k, 12 * k, z0 - 106 * k, z0 - 88 * k)
  const tool = [P(cx, gy + 78 * k, z0 - 106 * k), P(cx, gy + 78 * k, z0 - 138 * k)] as const

  const labels = dimensions ? [
    { t: `X ${fmt(travel.x)}`, at: P(cx, Y + 30 * k, 0), dx: -40, dy: 22 },
    { t: `Y ${fmt(travel.y)}`, at: P(X + 70 * k, Y / 2, 0), dx: 14, dy: 20 },
    { t: `Z ${fmt(travel.z)}`, at: P(cx, gy - 28 * k, zTop + 6 * k), dx: -14, dy: -8 },
  ] : []

  // the picture's box in model units, then one unit of the 300-wide M1 drawing in those units
  const all = [...polys.flatMap(p => p.pts), ...tool]
  let minX = Math.min(...all.map(p => p[0]))
  let maxX = Math.max(...all.map(p => p[0]))
  const minY = Math.min(...all.map(p => p[1]))
  let maxY = Math.max(...all.map(p => p[1]))
  const u = (maxX - minX) / 260
  if (dimensions) {
    minX = Math.min(minX, labels[0].at[0] + labels[0].dx * u)
    maxX = Math.max(maxX, labels[1].at[0] + (labels[1].dx + 44) * u)
    maxY = Math.max(maxY, labels[0].at[1] + (labels[0].dy + 4) * u, labels[1].at[1] + (labels[1].dy + 4) * u)
  }
  const pad = 6 * u
  const q = (pts: readonly Pt[]) => pts.map(p => `${r1(p[0])},${r1(p[1])}`).join(' ')
  const r1 = (n: number) => Math.round(n * 10) / 10
  const draw = (p: Poly, i: number) => (
    <polygon
      key={i}
      points={q(p.pts)}
      fill={p.fill}
      stroke={p.stroke ?? 'var(--ic-line)'}
      strokeWidth={r1((p.dash ? 1.6 : 1) * u * 100) / 100}
      strokeDasharray={p.dash ? `${r1(5 * u)} ${r1(4 * u)}` : undefined}
      strokeLinejoin="round"
    />
  )
  const span = (from: number, to: number) => polys.slice(from, to).map((p, i) => draw(p, from + i))
  return (
    <svg
      className="ui2-gantry"
      data-testid="machine-gantry"
      data-gantry="square"
      role="img"
      aria-label={label}
      viewBox={`${r1(minX - pad)} ${r1(minY - pad)} ${r1(maxX - minX + 2 * pad)} ${r1(maxY - minY + 2 * pad)}`}
    >
      <g className="ui2-gantry-rail" data-testid="machine-gantry-rail">{span(rails[0].from, rails[0].to)}</g>
      {span(rails[0].to, travelAt)}
      <g data-testid="machine-gantry-travel">{span(travelAt, travelAt + 1)}</g>
      <g data-testid="machine-gantry-leg" data-leg-x={r1(legs[0].x)} data-leg-y={r1(gy)}>
        <g className="ui2-gantry-block">{span(legs[0].from, legs[0].to)}</g>
      </g>
      <g data-testid="machine-gantry-beam">{span(beamFrom, beamTo)}</g>
      <line x1={r1(screw[0][0])} y1={r1(screw[0][1])} x2={r1(screw[1][0])} y2={r1(screw[1][1])} stroke="var(--tx3)" strokeWidth={r1(1.6 * u * 100) / 100} strokeDasharray={`${r1(1.6 * u)} ${r1(1.4 * u)}`} />
      <g className="ui2-gantry-rail">{span(afterScrew, rails[1].to)}</g>
      <g data-testid="machine-gantry-leg" data-leg-x={r1(legs[1].x)} data-leg-y={r1(gy)}>
        <g className="ui2-gantry-block">{span(legs[1].from, legs[1].to)}</g>
      </g>
      <g data-testid="machine-gantry-spindle">{span(legs[1].to, polys.length)}</g>
      <line x1={r1(tool[0][0])} y1={r1(tool[0][1])} x2={r1(tool[1][0])} y2={r1(tool[1][1])} stroke="var(--ic-line)" strokeWidth={r1(2.2 * u * 100) / 100} />
      {dimensions && (
        <g className="ui2-gantry-dims" fontSize={r1(11 * u)} data-testid="machine-gantry-dims">
          {labels.map(l => <text key={l.t} x={r1(l.at[0] + l.dx * u)} y={r1(l.at[1] + l.dy * u)}>{l.t}</text>)}
        </g>
      )}
    </svg>
  )
}

/** The travel in the operator's length unit, without the unit (the label reads "X 600"). */
function fmt(mm: number): string {
  return units.formatLength(mm, { withUnit: false, precision: 1, trim: true })
}
