// UI M3 lane C1: the drawing at the top of the "On the table" page, where the Machine page has its
// gantry: the machine's table seen from above (lane A2's table record, read through tableLayoutOf,
// so a machine without one draws its X and Y travel), its hole grid and T-slots, and each kit
// item's footprint where it sits and how it is turned, the picked one in the accent colour.
import { units } from '../../lib/units'
import type { TableLayout } from '../../lib/workholding/tableMates'
import type { MachineKitItem } from '../../types/machineKit'
import type { ShopItem } from '../shop-library/library'
import { kitFootprint } from '../shop-library/shape'

/** A drawing coordinate to a tenth of a millimetre. */
const c = (v: number) => Math.round(v * 10) / 10
/** More holes than this draw as the grid's outline dots only (a large table stays readable). */
const MAX_HOLES = 1200

export function KitTableDrawing({ layout, kit, shopOf, picked, label }: {
  layout: TableLayout
  kit: readonly MachineKitItem[]
  shopOf(item: MachineKitItem): ShopItem | undefined
  picked: string | undefined
  label: string
}) {
  const { min, max, grid, slots } = layout
  const w = Math.max(max.x - min.x, 1)
  const h = Math.max(max.y - min.y, 1)
  const pad = Math.max(w, h) * 0.08
  const size = { ['--kit-text' as string]: `${c(Math.max(w, h) * 0.035)}px` }
  const r = c(Math.min(grid.pitchMm * 0.12, Math.max(w, h) * 0.006))
  const holes: [number, number][] = []
  if (grid.columns * grid.rows <= MAX_HOLES) {
    for (let col = 0; col < grid.columns; col++) {
      for (let row = 0; row < grid.rows; row++) holes.push([grid.first.x + col * grid.pitchMm, grid.first.y + row * grid.pitchMm])
    }
  }
  return (
    <svg
      className="ui2-kit-table" data-testid="machine-kit-drawing" role="img" aria-label={label}
      viewBox={`${c(min.x - pad)} ${c(-max.y - pad)} ${c(w + 2.5 * pad)} ${c(h + 2 * pad)}`}
    >
      <rect className="ui2-kit-bed" x={c(min.x)} y={c(-max.y)} width={c(w)} height={c(h)} />
      {slots.map(s => (
        <line key={s.index} className="ui2-kit-slot" data-testid={`machine-kit-slot-${s.index}`} x1={c(min.x)} x2={c(max.x)} y1={c(-s.y)} y2={c(-s.y)} />
      ))}
      <g className="ui2-kit-holes" data-testid="machine-kit-holes" data-count={holes.length}>
        {holes.map(([x, y]) => <circle key={`${x},${y}`} cx={c(x)} cy={c(-y)} r={r} />)}
      </g>
      {kit.map(k => {
        const corners = kitFootprint(k, shopOf(k))
        if (!corners) return null
        return (
          <polygon
            key={k.id} className="ui2-kit-gear" data-testid={`machine-kit-footprint-${k.id}`} data-picked={k.id === picked ? '' : undefined}
            points={corners.map(([px, py]) => `${c(px)},${c(-py)}`).join(' ')}
          />
        )
      })}
      <text className="ui2-kit-dim" x={c(min.x + w / 2)} y={c(-min.y + pad * 0.75)} textAnchor="middle" style={size}>
        {`X ${units.formatLength(w, { precision: 0, withUnit: false })}`}
      </text>
      <text className="ui2-kit-dim" x={c(max.x + pad * 0.2)} y={c(-min.y - h / 2)} textAnchor="start" style={size}>
        {`Y ${units.formatLength(h, { precision: 0, withUnit: false })}`}
      </text>
    </svg>
  )
}
