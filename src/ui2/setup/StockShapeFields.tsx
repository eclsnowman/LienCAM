import { isClosedStockMesh } from '../../lib/geometry/stockShape'
import { useEffect, useRef, useState } from 'react'
import { NumberField, PropRow, Select } from '../../components/kit'
import { useText } from '../../i18n'
import { engraveSolidMesh, useCamStore } from '../../store'
import type { FixedStockItem } from '../../types'

/** Shape belongs to the shared blank, so every setup using it sees the same material. */
export function StockShapeFields({ stock, onChange }: { stock: FixedStockItem; onChange?(): void }) {
  const t = useText('ui2-setup.m3b8')
  const project = useCamStore(s => s.project)
  const ticket = useRef(0)
  useEffect(() => () => { ticket.current++ }, [])
  const [pendingModel, setPendingModel] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const kind = pendingModel ? 'mesh' : stock.shape?.kind === 'mesh' ? 'mesh' : stock.shape?.kind === 'cylinder'
    ? (stock.shape.innerDiameter ?? 0) > 0 ? 'tube' : 'cylinder' : 'box'
  const update = (patch: Partial<FixedStockItem>) => {
    const moved = patch.position && (['x', 'y', 'z'] as const).some(axis => patch.position![axis] !== stock.position[axis])
    useCamStore.getState().updateFixedStock(stock.id, patch, { rideFixture: !moved })
    onChange?.()
  }
  const choose = (next: string) => {
    ticket.current++; setLoading(false)
    setError(''); setPendingModel(next === 'mesh')
    if (next === 'mesh') return
    update({ shape: next === 'box' ? undefined : { kind: 'cylinder', innerDiameter: next === 'tube' ? stock.width / 2 : 0 },
      ...(next !== 'box' ? { height: stock.width } : {}) })
  }
  const capture = async (id: string) => {
    const source = project.geometry.find(g => g.id === id)
    if (!source) return
    const request = ++ticket.current
    setLoading(true); setError('')
    const mesh = await engraveSolidMesh(source, project.modelItemPlacements ?? [], 0.02)
    if (ticket.current !== request) return
    setLoading(false)
    if (!mesh || !isClosedStockMesh(mesh.positions, mesh.indices)) { setError(t('stockShapeUnread')); return }
    // A captured blank is independent of later edits to the part being machined.
    const p = Array.from(mesh.positions), min = { x: Infinity, y: Infinity, z: Infinity }, max = { x: -Infinity, y: -Infinity, z: -Infinity }
    for (let k = 0; k < p.length; k += 3) for (const [axis, offset] of [['x', 0], ['y', 1], ['z', 2]] as const) {
      min[axis] = Math.min(min[axis], p[k + offset]); max[axis] = Math.max(max[axis], p[k + offset])
    }
    if (max.x <= min.x || max.y <= min.y || max.z <= min.z) { setError(t('stockShapeUnread')); return }
    for (let k = 0; k < p.length; k += 3) { p[k] -= min.x; p[k + 1] -= min.y; p[k + 2] -= min.z }
    const live = useCamStore.getState().project
    if (live.id !== project.id || !live.sceneStock.fixedStocks.some(s => s.id === stock.id)) return
    setPendingModel(false)
    update({ shape: { kind: 'mesh', positions: p, indices: Array.from(mesh.indices), sourceName: source.name },
      width: max.x - min.x, height: max.y - min.y, depth: max.z - min.z, position: min })
  }
  return <>
    <PropRow label={t('stockShape')}>
      <Select testId="setup-stock-shape" ariaLabel={t('stockShape')} value={kind}
        options={(['box', 'cylinder', 'tube', 'mesh'] as const).map(value => ({ value, label: t(({ box: 'stockShapeBox', cylinder: 'stockShapeRound', tube: 'stockShapeTube', mesh: 'stockShapeModel' } as const)[value]) }))}
        onChange={choose} />
    </PropRow>
    {kind === 'mesh' && <PropRow label={t('stockShapeSource')}>
      <Select testId="setup-stock-model" ariaLabel={t('stockShapeSource')} value=""
        options={[{ value: '', label: loading ? t('stockShapeLoading') : t('stockShapePick') }, ...project.geometry.filter(g => !g.workholding && ['model', 'stl', 'step'].includes(g.format)).map(g => ({ value: g.id, label: g.name }))]}
        onChange={id => { if (id) void capture(id) }} />
    </PropRow>}
    {stock.shape?.kind === 'cylinder' && <>
      <PropRow label={t('stockShapeDiameter')}><NumberField testId="setup-stock-diameter" ariaLabel={t('stockShapeDiameter')} quantity="length" min={0.1} value={stock.width}
        onChange={v => { if (v !== null && v > (stock.shape?.kind === 'cylinder' ? stock.shape.innerDiameter ?? 0 : 0)) update({ width: v, height: v }) }} /></PropRow>
      {kind === 'tube' && <PropRow label={t('stockShapeBore')}><NumberField testId="setup-stock-bore" ariaLabel={t('stockShapeBore')} quantity="length" min={0.01} max={stock.width - 0.01} value={stock.shape.innerDiameter ?? 0}
        onChange={v => { if (v !== null && v > 0 && v < stock.width) update({ shape: { kind: 'cylinder', innerDiameter: v } }) }} /></PropRow>}
    </>}
    {stock.shape?.kind === 'mesh' && <p className="ui2-hint" data-tooltip={t('stockShapeCaptured', { name: stock.shape.sourceName })}>{stock.shape.sourceName}</p>}
    {stock.shape && <p className="ui2-hint" data-tooltip={t('stockShapeEnvelope')}>{t(stock.shape.kind === 'cylinder' ? 'stockShapeAxisEnvelope' : 'stockShapeEnvelopeLabel')}</p>}
    {error && <p className="ui2-hint" role="status">{error}</p>}
  </>
}
