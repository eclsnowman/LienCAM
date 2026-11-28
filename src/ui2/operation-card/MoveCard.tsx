// WO-3295: the Move card, the Properties card of a selected toolpath move: which move of how many,
// its role, start and end, length, the feed it runs at with where that feed comes from, its time,
// and the operation it belongs to, one press away (today's move inspector, in the kit).
import { Button, Card, PropRow } from '../../components/kit'
import { resolveMoveFeed } from '../../components/panels/PropertiesPanel'
import { formatDurationHMS } from '../../lib/format'
import { NO_VALUE, units } from '../../lib/units'
import { resolveMessage, type MessageKey } from '../../notices'
import { useCamStore } from '../../store'
import type { Vec3 } from '../../types'

const AREA = 'ui2-operation-card.wo3295'
const word = (key: string, params?: Readonly<Record<string, string | number>>) => resolveMessage(`${AREA}:${key}` as MessageKey, params)
const ROLES = ['rapid', 'cut', 'helix', 'ramp', 'plunge', 'link', 'stepover', 'fast_traverse', 'lead_in', 'lead_out', 'loop_back', 'wall_follow', 'finish']

const point = (p: Vec3) => [p.x, p.y, p.z].map(v => units.formatLength(v, { withUnit: false })).join(', ')

export function MoveCard() {
  const move = useCamStore(s => s.viewer.selectedMove)
  const setups = useCamStore(s => s.project.setups)
  const tools = useCamStore(s => s.toolLibrary)
  const rapidRate = useCamStore(s => s.project.machine.rapidRate)
  if (!move) return null
  const op = setups.flatMap(s => s.operations).find(o => o.id === move.operationId)
  const tool = tools.find(t => t.id === op?.toolId)
  const feed = resolveMoveFeed(move, op, tool, rapidRate)
  const role = ROLES.includes(move.role) ? word(`move.role.${move.role}`) : move.role
  const arc = move.moveType === 'arc_cw' ? word('move.arcCw') : move.moveType === 'arc_ccw' ? word('move.arcCcw') : ''
  const durationMs = feed && feed.rate > 0 ? (move.lengthMm / feed.rate) * 60000 : null
  const unit = units.unitLabel('length')
  return (
    <div className="opcard" data-testid="move-card">
      <Card title={word('move.title', { index: move.moveIndex + 1, count: move.moveCount })} icon="toolpath-move">
        <PropRow label={word('move.type')} testId="move-card-role"><span>{role}{arc}</span></PropRow>
        <PropRow label={word('move.start')} testId="move-card-start"><span>{point(move.from)} {unit}</span></PropRow>
        <PropRow label={word('move.end')} testId="move-card-end"><span>{point(move.to)} {unit}</span></PropRow>
        <PropRow label={word('move.length')} testId="move-card-length"><span>{units.formatLength(move.lengthMm)}</span></PropRow>
        <PropRow label={word('move.feed')} testId="move-card-feed">
          <span>{feed ? word('move.feedFrom', { rate: units.formatFeed(feed.rate), source: feed.source }) : word('move.unresolved')}</span>
        </PropRow>
        <PropRow label={word('move.duration')} testId="move-card-duration">
          <span>{durationMs != null ? formatDurationHMS(durationMs) : NO_VALUE}</span>
        </PropRow>
        <PropRow label={word('move.operation')} testId="move-card-operation"><span>{op?.name ?? word('move.unknownOperation')}</span></PropRow>
        <Button
          kind="momentary" label={word('move.goTo')} testId="move-card-goto"
          availability={op ? undefined : { ready: false, reason: `${AREA}:move.unknownOperation` }}
          onPress={() => { if (op) useCamStore.getState().setActiveOperation(op.id) }}
        />
      </Card>
    </div>
  )
}
