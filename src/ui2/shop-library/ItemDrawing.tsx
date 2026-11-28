// UI M3 lane C1: the centre drawing of a Shop library entry, as the Tool library draws a tool
// (M1 w1-tool-library): its top and front views, flat in the icon faces, the moving jaw in the
// accent colour, each piece outlined, with the overall size dimensioned in the accent colour.
import { useMemo } from 'react'
import { units } from '../../lib/units'
import type { ItemBox, ItemPiece } from './shape'

/** Triangles kept per piece; a finer mesh is thinned evenly (the silhouette stays). */
const MAX_TRIANGLES = 6000

type View = 'top' | 'front'

/** A drawing coordinate to a tenth of a millimetre. */
const c = (v: number) => Math.round(v * 10) / 10

interface Projected { readonly d: string; readonly lo: [number, number]; readonly hi: [number, number] }

/** The piece's triangles seen from above (x, -y) or the front (x, -z), every one wound the same
 *  way so overlapping faces fill instead of cancelling; edge-on triangles are dropped. */
function project(piece: ItemPiece, view: View): Projected {
  const p = piece.positions
  const count = p.length / 9
  const stride = Math.max(1, Math.ceil(count / MAX_TRIANGLES))
  const v = view === 'top' ? 1 : 2
  const parts: string[] = []
  const lo: [number, number] = [Infinity, Infinity]
  const hi: [number, number] = [-Infinity, -Infinity]
  for (let t = 0; t < count; t += stride) {
    const o = t * 9
    const pts = [0, 3, 6].map(k => [p[o + k], -p[o + k + v]] as const)
    for (const [x, y] of pts) { lo[0] = Math.min(lo[0], x); lo[1] = Math.min(lo[1], y); hi[0] = Math.max(hi[0], x); hi[1] = Math.max(hi[1], y) }
    const area = (pts[1][0] - pts[0][0]) * (pts[2][1] - pts[0][1]) - (pts[2][0] - pts[0][0]) * (pts[1][1] - pts[0][1])
    if (Math.abs(area) < 1e-6) continue
    const [a, b, d] = area > 0 ? pts : [pts[0], pts[2], pts[1]]
    parts.push(`M${c(a[0])} ${c(a[1])}L${c(b[0])} ${c(b[1])}L${c(d[0])} ${c(d[1])}Z`)
  }
  return { d: parts.join(''), lo, hi }
}

function ViewSvg({ pieces, box, view, caption }: { pieces: readonly ItemPiece[]; box: ItemBox; view: View; caption: string }) {
  const shapes = useMemo(() => pieces.map(piece => ({ id: piece.componentId, moving: piece.moving, ...project(piece, view) })), [pieces, view])
  const lo = view === 'top' ? box.min.y : box.min.z
  const hi = view === 'top' ? box.max.y : box.max.z
  const w = Math.max(box.max.x - box.min.x, 1)
  const h = Math.max(hi - lo, 1)
  // room for the dimensions: under the view and at its right
  const gap = Math.max(w, h) * 0.08
  const text = Math.max(w, h) * 0.045
  const x0 = box.min.x
  const x1 = box.max.x
  const yTop = -hi
  const yBottom = -lo
  const across = units.formatLength(w, { precision: 1, trim: true, withUnit: false })
  const up = units.formatLength(h, { precision: 1, trim: true, withUnit: false })
  return (
    <figure className="sl-view" data-testid={`sl-view-${view}`}>
      <svg viewBox={`${x0 - gap} ${yTop - gap} ${w + 2.6 * gap + text * 5} ${h + 3.2 * gap}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        {shapes.map(s => (
          <g key={s.id} className={s.moving ? 'sl-dw-moving' : 'sl-dw-fixed'} data-component={s.id}>
            <path className="sl-dw-fill" d={s.d} />
            {Number.isFinite(s.lo[0]) && <rect className="sl-dw-edge" x={s.lo[0]} y={s.lo[1]} width={s.hi[0] - s.lo[0]} height={s.hi[1] - s.lo[1]} />}
          </g>
        ))}
        <g className="sl-dw-dims" fontSize={c(text)}>
          <path className="sl-dw-dim" d={`M${c(x0)} ${c(yBottom + gap)}H${c(x1)}M${c(x0)} ${c(yBottom + gap * 0.6)}V${c(yBottom + gap * 1.4)}M${c(x1)} ${c(yBottom + gap * 0.6)}V${c(yBottom + gap * 1.4)}`} />
          <text className="sl-dw-value" x={c((x0 + x1) / 2)} y={c(yBottom + gap + text * 1.3)} textAnchor="middle" data-testid={`sl-dim-${view}-x`}>{across}</text>
          <path className="sl-dw-dim" d={`M${c(x1 + gap)} ${c(yTop)}V${c(yBottom)}M${c(x1 + gap * 0.6)} ${c(yTop)}H${c(x1 + gap * 1.4)}M${c(x1 + gap * 0.6)} ${c(yBottom)}H${c(x1 + gap * 1.4)}`} />
          <text className="sl-dw-value" x={c(x1 + gap * 1.3)} y={c((yTop + yBottom) / 2 + text * 0.35)} textAnchor="start" data-testid={`sl-dim-${view}-${view === 'top' ? 'y' : 'z'}`}>{up}</text>
        </g>
      </svg>
      <figcaption>{caption}</figcaption>
    </figure>
  )
}

export function ItemDrawing({ pieces, box, label, words }: {
  pieces: readonly ItemPiece[]
  box: ItemBox
  label: string
  words: { top: string; front: string }
}) {
  return (
    <div className="sl-drawing" data-testid="sl-drawing" role="img" aria-label={label}>
      <ViewSvg pieces={pieces} box={box} view="top" caption={words.top} />
      <ViewSvg pieces={pieces} box={box} view="front" caption={words.front} />
    </div>
  )
}
