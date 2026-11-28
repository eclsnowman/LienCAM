// M3 B1: a setup's "Stock · n parts" row in the Toolpath Operations tree, opening to the parts the
// stock holds, so the parts a setup cuts are readable from Toolpath as the Setup tree shows them.
import { BrowserRow } from '../../components/kit'
import { useText } from '../../i18n'
import { useCamStore } from '../../store'
import { selectPart, stockOfSetup } from '../../store/slices/setup'
import { geometryDisplayName } from '../../lib/operatorLabels'
import type { Setup } from '../../types'
import { browserFrame, isOpen, useBrowserFrame } from '../browser/frameState'
import { stockMembersOf } from './stockMembers'

export function SetupStockRow({ setup, depth }: { setup: Setup; depth: number }) {
  const tt = useText('ui2-setup-tree.m3b1')
  const tp = useText('ui2-toolpath-post.wo3296')
  const project = useCamStore(s => s.project)
  const selectedGeometryId = useCamStore(s => s.viewer.selectedGeometryId)
  const selectedStockId = useCamStore(s => s.viewer.selectedStockId)
  const frame = useBrowserFrame()
  const stock = stockOfSetup(project, setup)
  if (stock === null || stock.name === undefined) return null
  const members = stockMembersOf(project, stock.id)
  const rowId = `ops-stock-${setup.id}`
  const open = isOpen(frame, rowId, false)
  const parts = members.length === 1 ? tt('stockPartCountOne') : tt('stockPartCount', { n: members.length })
  return (
    <>
      <BrowserRow
        depth={depth}
        name={tt('stockRowName', { stock: stock.name, parts })}
        icon="stock-auto"
        selected={selectedStockId === stock.id}
        onSelect={() => useCamStore.getState().setSelectedStock(stock.id)}
        expanded={members.length === 0 ? undefined : open}
        onToggle={() => browserFrame.toggle(rowId, false)}
        toggleLabel={open ? tp('collapse') : tp('expand')}
        testId={`ui2-setup-stock-${setup.id}`}
      />
      {open && members.map(g => (
        <BrowserRow
          key={g.id}
          depth={depth + 1}
          name={geometryDisplayName(g, project.modelItems, project.geometry)}
          icon="step-file"
          selected={selectedGeometryId === g.id}
          onSelect={() => selectPart(g.id)}
          testId={`ui2-setup-stock-part-${setup.id}-${g.id}`}
        />
      ))}
    </>
  )
}
