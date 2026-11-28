// ICON-AUDIT-2 #1: the sketch prompt bar draws the ribbon's own kit icons in the New UI (the armed
// tool's ribbon icon; the chrome close glyph on Cancel/Back, and the check glyph on Confirm once the kit
// has one), so the bar and the ribbon under it are one look. Classic keeps the stock icons: the
// renderer answers them whenever the New UI is off.
import type { ReactNode } from 'react'
import { Icon } from '../../components/kit/actions/icon'
import { Glyph } from '../../components/kit/actions/Glyph'
import { CHROME_GLYPHS } from '../../components/kit/actions/chromeGlyphs'
import { setPromptBarIconRenderer, type PromptBarIconSlot } from '../../lib/sketch/sketcher/overlays/promptBarIcons'
import { useNewUi } from '../newUiSwitch'
import { ribbonToolIcon } from './tools'

function PromptIcon({ slot, stock }: { slot: PromptBarIconSlot; stock: ReactNode }) {
  const ui2 = useNewUi()
  if (!ui2) return <>{stock}</>
  if (slot.kind === 'tool') {
    const id = ribbonToolIcon(slot.tool)
    // a tool the ribbon has no icon for keeps its name alone (never a stock icon beside kit ones)
    return id === undefined ? null : <span className="sketch-prompt-icon" data-prompt-icon={id}><Icon id={id} /></span>
  }
  // the idle bar ("Select a tool"): text only, as the ribbon has no pointer tool
  if (slot.kind === 'idle') return null
  if (slot.kind === 'cancel') return <Glyph id="close" size={12} />
  return Object.hasOwn(CHROME_GLYPHS, 'check') ? <Glyph id="check" size={12} /> : null
}

setPromptBarIconRenderer((slot, stock) => <PromptIcon slot={slot} stock={stock} />)
