// WO-3302: the Browser card, laid out as its M1 picture. The header is the Tools | Holders choice
// with a search button, a new-tool button and the library menu; under it the type chips, then the
// tools grouped by type, each row with its T number, a cutter picture, the name and a flutes and
// material line. The search button opens the find row (search, material, sort). The library
// choice itself is in the window header.
import { useState, type KeyboardEvent } from 'react'
import { Button, Card, Segmented, Select, TextField, Tooltip, fullTextTip } from '../../components/kit'
import { Icon } from '../../components/kit/actions/icon'
import { useText } from '../../i18n'
import { TOOL_TYPE_ORDER } from '../../lib/tool/toolMeta'
import { units } from '../../lib/units'
import type { Tool, ToolHolder, ToolMaterial, ToolType } from '../../types'
import { MenuItem } from './fields'
import { SORT_MODES, TOOL_MATERIALS, toolSubline, type SortMode } from './model'
import { CutterGlyph } from './ToolDrawing'
import type { ToolLibraryVm } from './useToolLibrary'

function holderSummary(h: ToolHolder, own: ReturnType<typeof useText<'ui2-tool-library.wo3302'>>): string {
  const max = h.segments.reduce((m, s) => Math.max(m, s.lowerDiameter, s.upperDiameter), 0)
  return own('holderSummary', { count: h.segments.length, max: units.formatLength(max, { trim: true }) })
}

/** A header icon button: its label is its name and its tooltip. */
function IconButton({ testId, label, glyph, pressed, onPress }: { testId: string; label: string; glyph: 'search' | 'add'; pressed?: boolean; onPress(): void }) {
  return (
    <Tooltip text={label}>
      <button type="button" className="tl-iconbtn" data-testid={testId} aria-label={label} aria-pressed={pressed} onClick={onPress}>
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          {glyph === 'search'
            ? <><circle cx="7" cy="7" r="4.5" /><path d="M10.4 10.4L14 14" /></>
            : <path d="M8 2.5V13.5M2.5 8H13.5" />}
        </svg>
      </button>
    </Tooltip>
  )
}

/** Up and Down move between the rows of one list. */
function rowKeys(e: KeyboardEvent<HTMLElement>) {
  const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
  if (!step) return
  e.preventDefault()
  const rows = [...(e.currentTarget.closest('.tl-rows')?.querySelectorAll<HTMLElement>('.tl-row') ?? [])]
  const next = rows[rows.indexOf(e.currentTarget) + step]
  next?.focus()
}

function ToolRow({ tool, vm }: { tool: Tool; vm: ToolLibraryVm }) {
  const own = useText('ui2-tool-library.wo3302')
  const w = useText('setup-stock-tools-machine-post')
  const selected = vm.selectedId === tool.id
  return (
    <button
      type="button" role="treeitem" className="tl-row" data-testid={`tl-tool-${tool.id}`} aria-selected={selected}
      tabIndex={selected || vm.selectedId === null ? 0 : -1} onClick={() => vm.selectTool(tool)} onKeyDown={rowKeys}
    >
      <span className="tl-row-n">{tool.toolNumber !== undefined ? `T${tool.toolNumber}` : ''}</span>
      <CutterGlyph tool={tool} />
      <span className="tl-row-text">
        <span className="tl-row-name" onPointerEnter={fullTextTip}>{tool.name || w('ToolLibraryModal.unnamed')}</span>
        <span className="tl-row-sub">{toolSubline(tool, own, w)}</span>
      </span>
      {tool.declaredTypeRaw !== undefined && (
        <Tooltip text={own('typeUnknown', { type: tool.declaredTypeRaw })}>
          <span className="tl-row-warn" data-testid={`tl-tool-${tool.id}-type-warning`} aria-label={own('typeUnknown', { type: tool.declaredTypeRaw })}><Icon id="warn" /></span>
        </Tooltip>
      )}
    </button>
  )
}

export function BrowserCard({ vm, importClick }: { vm: ToolLibraryVm; importClick(): void }) {
  const own = useText('ui2-tool-library.wo3302')
  const w = useText('setup-stock-tools-machine-post')
  const [findOpen, setFindOpen] = useState(false)
  const inTools = vm.view === 'tools'
  const menu = inTools ? (
    <>
      <MenuItem id="new-library" label={own('menuNewLibrary')} onPress={vm.openCreateLibrary} />
      {vm.scope !== 'all' && <MenuItem id="rename-library" label={own('menuRenameLibrary')} onPress={vm.openRenameLibrary} />}
      {vm.scope !== 'all' && <MenuItem id="delete-library" label={own('menuDeleteLibrary')} onPress={() => vm.setDeleteLibraryOpen(true)} />}
      <MenuItem id="export-library" label={own('menuExportLibrary')} onPress={vm.exportLibrary} />
      <MenuItem id="export-all" label={own('menuExportAll')} onPress={vm.exportAll} />
      <MenuItem id="import" label={own('menuImport')} onPress={importClick} />
    </>
  ) : undefined
  // the chips name the types the library holds (in the shipped type order)
  const typesHeld = TOOL_TYPE_ORDER.filter(t => vm.inScope.some(tool => tool.type === t))
  // a search or material filter keeps the find row up, so what narrows the list stays in view
  const findShown = findOpen || vm.search.trim() !== '' || vm.material !== 'all'

  return (
    <Card
      testId="tl-browser" title={own('browser')} menu={menu} menuLabel={own('libraryActions')}
      headerContent={(
        <Segmented
          testId="tl-view" ariaLabel={own('viewLabel')} value={vm.view}
          options={[{ value: 'tools', label: w('ToolLibraryModal.tools') }, { value: 'holders', label: w('ToolLibraryModal.holders') }]}
          onChange={vm.setView}
        />
      )}
      headerTools={inTools ? (
        <>
          <IconButton testId="tl-search-toggle" label={own('searchToggle')} glyph="search" pressed={findShown} onPress={() => setFindOpen(!findShown)} />
          <IconButton testId="tl-new-tool" label={own('menuNewTool')} glyph="add" onPress={vm.newTool} />
        </>
      ) : undefined}
    >
      <div className="tl-browser-body">
        {inTools ? (
          <>
            {typesHeld.length > 0 && (
              <div className="tl-chips" role="group" aria-label={own('typesLabel')}>
                {(['all', ...typesHeld] as const).map(t => (
                  <button
                    key={t} type="button" className="tl-chip" data-testid={`tl-chip-${t}`} aria-pressed={vm.typeFocus === t}
                    onClick={() => vm.focusType(t)}
                  >
                    {t === 'all' ? own('chipAll') : vm.typeLabel(t as ToolType)}
                  </button>
                ))}
              </div>
            )}
            {findShown && (
              <div className="tl-find" data-testid="tl-find">
                <TextField testId="tl-search" ariaLabel={own('searchLabel')} value={vm.search} placeholder={w('ToolLibraryModal.search_name_type_t')} onChange={vm.setSearch} />
                <div className="tl-pair">
                  <Select
                    testId="tl-material" ariaLabel={own('materialLabel')} value={vm.material}
                    options={[{ value: 'all', label: w('ToolLibraryModal.all_materials') }, ...TOOL_MATERIALS.map(m => ({ value: m, label: w(`ToolLibraryModal.${m}`) }))]}
                    onChange={(v: ToolMaterial | 'all') => vm.setMaterial(v)}
                  />
                  <Select
                    testId="tl-sort" ariaLabel={own('sortLabel')} value={vm.sort}
                    options={SORT_MODES.map(m => ({ value: m, label: w(`ToolLibraryModal.sort_${m === 'tnumber' ? 'tool' : m}`) }))}
                    onChange={(v: SortMode) => vm.setSort(v)}
                  />
                </div>
                <div className="tl-pair">
                  <p className="tl-count" data-testid="tl-count">{own('count', { shown: vm.visible.length, total: vm.inScope.length })}</p>
                  {vm.filtersActive && <Button kind="momentary" form="small" label={w('ToolLibraryModal.clear')} onPress={vm.clearFilters} />}
                </div>
              </div>
            )}
            <div className="tl-rows" role="tree" aria-label={own('browser')}>
              {vm.sort === 'type'
                ? vm.groups.map(g => {
                    const open = vm.search.trim() !== '' || !vm.collapsed.has(g.type)
                    return (
                      <div key={g.type} role="group" aria-label={vm.typeLabel(g.type)}>
                        <button
                          type="button" className="tl-grph" data-testid={`tl-group-${g.type}`} aria-expanded={open}
                          onClick={() => vm.toggleGroup(g.type)}
                        >
                          <span>{vm.typeLabel(g.type)}</span>
                          <span className="tl-grph-n">{g.tools.length}</span>
                        </button>
                        {open && g.tools.map(t => <ToolRow key={t.id} tool={t} vm={vm} />)}
                      </div>
                    )
                  })
                : vm.visible.map(t => <ToolRow key={t.id} tool={t} vm={vm} />)}
              {vm.visible.length === 0 && <p className="tl-hint">{vm.inScope.length === 0 ? own('noTools') : own('noMatch')}</p>}
            </div>
            {vm.feedback && <p className="tl-feedback" role="status" data-testid="tl-feedback" data-tone={vm.feedback.tone}>{vm.feedback.text}</p>}
          </>
        ) : (
          <>
            <div className="tl-pair tl-pad">
              <Button kind="momentary" form="small" testId="tl-h-new" label={own('holderNew')} onPress={vm.newHolder} />
              <Button kind="momentary" form="small" testId="tl-h-delete" label={own('holderDelete')} emphasis="danger" onPress={() => vm.selectedHolder && vm.setDeleteHolderOpen(true)} />
            </div>
            <div className="tl-rows" role="tree" aria-label={own('browser')}>
              {vm.holders.map(h => {
                const selected = vm.selectedHolderId === h.id
                return (
                  <button
                    key={h.id} type="button" role="treeitem" className="tl-row" data-testid={`tl-holder-${h.id}`} aria-selected={selected}
                    tabIndex={selected || vm.selectedHolderId === null ? 0 : -1} onClick={() => vm.setSelectedHolderId(h.id)} onKeyDown={rowKeys}
                  >
                    <span className="tl-row-text">
                      <span className="tl-row-name">{h.name}</span>
                      <span className="tl-row-sub">{holderSummary(h, own)}</span>
                    </span>
                  </button>
                )
              })}
              {vm.holders.length === 0 && <p className="tl-hint">{own('noHolders')}</p>}
            </div>
          </>
        )}
      </div>
    </Card>
  )
}
