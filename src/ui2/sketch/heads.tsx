// WO-3299: the hooks the Sketch workspace's cards and tab read: the open sketch's name, the Browser
// header (search and New sketch), the Sketch card's frame (the armed tool's name and badge, close,
// Construction, Cancel and Done) and the words today's prompt bar would show now.
import { useMemo, useSyncExternalStore } from 'react'
import { resolveMessage } from '../../notices'
import type { MessageKey } from '../../notices/types'
import { useCamStore } from '../../store'
import { useSketchEntryCandidates } from '../../components/modals/SketchEntryModal'
import { sketcherTools, useSketcherTool } from '../../lib/sketch/sketcher'
import { promptBarModel } from '../../lib/sketch/promptBar'
import type { SketchToolId } from '../../lib/sketch/tools/toolMachine'
import type { CardProps } from '../../components/kit'
import { toggleGlyphs } from './session'
import { ARRANGE_TOOLS, CREATE_FAMILIES, DIMENSION_TOOL, MODIFY_TOOLS, familyOf } from './tools'

const own = (key: string, params?: Record<string, string>) => resolveMessage(`ui2-sketch.wo3299:${key}` as MessageKey, params)
const wb = (key: string, params?: Record<string, string>) => resolveMessage(`sketch-and-model-workbench:SketchToolbox.${key}` as MessageKey, params)

const DRAWING_TOOLS = new Set<SketchToolId>(CREATE_FAMILIES.flatMap(f => f.tools.map(t => t.id)))

/** The armed tool's name and icon, from the ribbon's own table. */
function toolInfo(tool: SketchToolId): { label: string; icon?: string } | null {
  const family = familyOf(tool)
  const member = family?.tools.find(t => t.id === tool)
  if (family && member) return { label: resolveMessage(member.labelKey), icon: member.icon ?? family.icon }
  const other = [...MODIFY_TOOLS, ...ARRANGE_TOOLS, DIMENSION_TOOL].find(t => t.id === tool)
  return other ? { label: resolveMessage(other.labelKey), icon: other.icon } : null
}

/** The Browser's search: the header button opens it, the tree filters by it. */
let search: { readonly open: boolean; readonly text: string } = { open: false, text: '' }
const searchListeners = new Set<() => void>()
export function setSearch(open: boolean, text: string): void {
  search = { open, text }
  for (const l of [...searchListeners]) l()
}
function subscribeSearch(listener: () => void): () => void {
  searchListeners.add(listener)
  return () => { searchListeners.delete(listener) }
}
export const useSearch = () => useSyncExternalStore(subscribeSearch, () => search)

/** The open CAM sketch's name: its layer's name in the sketch list, else "Sketch". */
export function useOpenSketchName(): string | null {
  const rows = useSketchEntryCandidates()
  const active = useCamStore(s => s.activeSketch)
  if (active === null) return null
  const row = rows.find(r => r.layerId === active.currentLayerId && (active.ownerGeometryId ?? r.geoId) === r.geoId)
  return row?.layerName ?? own('sketch')
}

/** The Browser card's title: the open sketch's name, else "Sketches". */
export function useSketchBrowserTitle(): string {
  return useOpenSketchName() ?? own('sketches')
}

/** What the prompt bar would say now: the step, its instruction, and whether Enter completes it. */
export function usePrompt() {
  const tool = useSketcherTool(s => s.tool)
  const chain = useSketcherTool(s => s.chain)
  const sketch = useCamStore(s => s.activeSketch)
  const selectedIds = useCamStore(s => s.sketchSelectedIds)
  return useMemo(() => promptBarModel({ tool, chain }, { entities: sketch?.entities ?? [], selectedIds }), [tool, chain, sketch, selectedIds])
}

/** The card frame: the armed tool's name and badge, close, and the footer. */
export type SketchCardHead = Pick<CardProps, 'title' | 'tag' | 'menu' | 'menuLabel' | 'footer'> & {
  readonly onClose?: () => void
  readonly closeLabel?: string
}

export function useSketchCardHead(): SketchCardHead {
  const tool = useSketcherTool(s => s.tool)
  const construction = useSketcherTool(s => s.constructionMode)
  const measureOpen = useSketcherTool(s => s.measureOpen)
  const glyphs = useCamStore(s => s.sketchGlyphsVisible)
  const prompt = usePrompt()
  const info = tool === 'select' ? null : toolInfo(tool)
  const armed = tool !== 'select'
  return {
    title: info?.label ?? own('sketch'),
    tag: armed && DRAWING_TOOLS.has(tool) ? { label: own('drawing'), tone: 'accent' } : undefined,
    menuLabel: own('more'),
    menu: (
      <>
        <button type="button" role="menuitemcheckbox" className="kit-menuitem" aria-checked={measureOpen} data-testid="sketch-card-menu-measure" onClick={() => sketcherTools.toggleMeasure()}>
          {wb('measure')}
        </button>
        <button type="button" role="menuitemcheckbox" className="kit-menuitem" aria-checked={glyphs} data-testid="sketch-card-menu-glyphs" onClick={() => toggleGlyphs('cam')}>
          {own('glyphs')}
        </button>
      </>
    ),
    ...(armed ? { onClose: () => sketcherTools.armTool('select'), closeLabel: own('close') } : {}),
    footer: {
      ghost: { label: construction ? own('constructionOn') : wb('construction'), onPress: () => sketcherTools.toggleConstruction() },
      ...(armed
        ? {
          cancel: { label: resolveMessage('sketch-and-model-workbench:SketchChrome.cancel' as MessageKey), onPress: () => { if (!sketcherTools.escape()) sketcherTools.armTool('select') } },
          primary: { label: own('done'), onPress: () => { if (prompt.kind === 'armed' && prompt.canConfirm) sketcherTools.end(); else sketcherTools.armTool('select') } },
        }
        : {}),
    },
  }
}

