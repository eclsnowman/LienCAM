// WO-3302: the Tool library's view-model. Every state and action the window's parts share lives
// here, so the parts are plain props-in views. Tool edits stay in a draft until Save (the same
// rule as the shipped library); holder edits write through at once. Anything that would drop an
// unsaved draft first asks through `pendingLeave`, which the window shows as a kit Confirm.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { textFor, useText } from '../../i18n'
import { saveFile } from '../../lib/saveFile'
import { useCamStore } from '../../store'
import { DEFAULT_TOOL_LIBRARY_ID } from '../../store/migrations/projectMigrations'
import type { FeedsAndSpeeds, Tool, ToolHolder, ToolMaterial, ToolType } from '../../types'
import { buildToolsFromCsv, detectCsvUnits, guessMapping, parseCsv, type CsvUnits, type ToolCsvField, type ToolCsvMapping } from './toolCsvImport'
import { importedToolKey, nextImportedToolNumber } from '../../lib/tools/toolImportIdentity'
import { fitToolToProject, sayReachShort } from './fitToJob'
import { importToolBytes, type ImportOutcome } from './importTools'
import {
  blankTool, fileStem, withToolType, groupByType, serializeToolForExport, visibleTools, type SortMode,
} from './model'
import { takeToolToSelect } from '../commands/searchSources'

export type LibraryView = 'tools' | 'holders'

const inScopeHas = (tools: readonly Tool[], scope: string, type: ToolType) => tools.some(t => t.type === type && (scope === 'all' || t.libraryId === scope))
export interface CsvPending {
  readonly fileName: string
  readonly headers: readonly string[]
  readonly rows: readonly (readonly string[])[]
  readonly mapping: ToolCsvMapping
  readonly units: CsvUnits
}
export type NameDialog = { mode: 'create' | 'rename'; value: string } | null

export function useToolLibrary() {
  const own = useText('ui2-tool-library.wo3302')
  const activeModal = useCamStore(s => s.activeModal)
  const closeModal = useCamStore(s => s.closeModal)
  const toolLibrary = useCamStore(s => s.toolLibrary)
  const toolLibraries = useCamStore(s => s.toolLibraries)
  const holders = useCamStore(s => s.holders)
  const setups = useCamStore(s => s.project?.setups)
  const isOpen = activeModal === 'tool-library'

  const [view, setView] = useState<LibraryView>('tools')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Tool | null>(null)
  const [dirty, setDirty] = useState(false)
  const [selectedHolderId, setSelectedHolderId] = useState<string | null>(null)
  const [scope, setScope] = useState('all')
  const [search, setSearch] = useState('')
  const [material, setMaterial] = useState<ToolMaterial | 'all'>('all')
  const [typeFocus, setTypeFocus] = useState<ToolType | 'all'>('all')
  const [sort, setSort] = useState<SortMode>('type')
  const [collapsed, setCollapsed] = useState<ReadonlySet<ToolType>>(new Set())
  const [feedback, setFeedback] = useState<ImportOutcome | null>(null)
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null)
  const [csvPending, setCsvPending] = useState<CsvPending | null>(null)
  const [nameDialog, setNameDialog] = useState<NameDialog>(null)
  const [deleteLibraryOpen, setDeleteLibraryOpen] = useState(false)
  const [deleteHolderOpen, setDeleteHolderOpen] = useState(false)

  useEffect(() => {
    if (!isOpen) return
    // WO-3373: a tool chosen in the command search opens selected
    const wanted = takeToolToSelect()
    const library = useCamStore.getState().toolLibrary
    const first = (wanted === null ? undefined : library.find(t => t.id === wanted)) ?? library[0] ?? null
    setSelectedId(first?.id ?? null)
    setDraft(first ? { ...first } : null)
    setDirty(false)
    setView('tools')
    setSelectedHolderId(useCamStore.getState().holders[0]?.id ?? null)
    setFeedback(null)
    setPendingLeave(null)
    setNameDialog(null)
    setCsvPending(null)
  }, [isOpen])

  const state = () => useCamStore.getState()
  const oldWords = () => textFor('setup-stock-tools-machine-post')
  const typeLabel = useCallback((type: ToolType) => textFor('setup-stock-tools-machine-post')(`ToolLibraryModal.toolTypes.${type}`), [])

  /** Run `action` now, or after the operator agrees to drop the unsaved draft. */
  const guard = (action: () => void) => {
    if (!dirty) action()
    else setPendingLeave(() => action)
  }
  const confirmLeave = () => {
    const run = pendingLeave
    setPendingLeave(null)
    if (!run) return
    // Discard puts the stored tool back (or empties a never-saved draft), so what the window shows is what the store holds
    setDraft(selectedTool ? { ...selectedTool } : null)
    setDirty(false)
    run()
  }
  const keepEditing = () => setPendingLeave(null)

  const filtered = useMemo(() => visibleTools(toolLibrary, { scope, search, material, sort }, typeLabel), [toolLibrary, scope, search, material, sort, typeLabel])
  const inScope = useMemo(() => toolLibrary.filter(t => scope === 'all' || t.libraryId === scope), [toolLibrary, scope])
  // a chip for a type the scope no longer holds filters nothing: the list falls back to all types
  const focus: ToolType | 'all' = typeFocus !== 'all' && inScopeHas(toolLibrary, scope, typeFocus) ? typeFocus : 'all'
  const filtersActive = search.trim() !== '' || material !== 'all' || focus !== 'all'
  // the chosen type chip filters the list in every sort order
  const scoped = useMemo(() => (focus === 'all' ? filtered : filtered.filter(t => t.type === focus)), [filtered, focus])
  const groups = useMemo(() => (sort === 'type' ? groupByType(scoped) : []), [scoped, sort])
  const selectedTool = selectedId === null ? null : toolLibrary.find(t => t.id === selectedId) ?? null
  const usedBy = useMemo(() => (selectedId === null ? 0 : (setups ?? []).flatMap(s => s.operations).filter(o => o.toolId === selectedId).length), [setups, selectedId])
  const targetLibraryId = () => (scope === 'all' ? (toolLibraries[0]?.id ?? DEFAULT_TOOL_LIBRARY_ID) : scope)
  const selectedHolder = holders.find(h => h.id === selectedHolderId) ?? null
  const selectedLibrary = toolLibraries.find(l => l.id === scope) ?? null

  const selectTool = (t: Tool) => guard(() => { setSelectedId(t.id); setDraft({ ...t }); setDirty(false) })
  const newTool = () => guard(() => {
    setSelectedId(null)
    // audit round 2 (A10): the next tool number, and long enough for the active stock
    const fit = fitToolToProject(blankTool(oldWords()('ToolLibraryModal.new_tool'), targetLibraryId(), state().project?.machine))
    sayReachShort(fit)
    setDraft(fit.tool)
    setDirty(false)
  })
  const duplicateTool = () => {
    if (selectedId === null) return
    guard(() => {
      const id = state().duplicateTool(selectedId)
      if (!id) return
      const copy = state().toolLibrary.find(t => t.id === id)
      if (copy) { setSelectedId(id); setDraft({ ...copy }) }
      setDirty(false)
    })
  }
  const deleteTool = () => {
    if (selectedId === null) return
    state().removeTool(selectedId)
    const next = state().toolLibrary[0] ?? null
    setSelectedId(next?.id ?? null)
    setDraft(next ? { ...next } : null)
    setDirty(false)
  }
  const patch = (updates: Partial<Tool>) => { setDraft(d => (d ? { ...d, ...updates } : d)); setDirty(true) }
  /** M3 B11 (audit round 3, O5): a type change into or out of Drill takes that type's cutting data. */
  const patchType = (type: ToolType) => { setDraft(d => (d ? withToolType(d, type, state().project?.machine) : d)); setDirty(true) }
  const patchFeeds = (updates: Partial<FeedsAndSpeeds>) => {
    setDraft(d => (d ? { ...d, feedsAndSpeeds: { ...d.feedsAndSpeeds, default: { ...(d.feedsAndSpeeds?.default ?? {}), ...updates } as FeedsAndSpeeds } } : d))
    setDirty(true)
  }
  /** Commit the draft through the store's own validator; a rejection logs its reason and keeps the draft. */
  const save = () => {
    // nothing changed: Save tool has nothing to write (it says nothing either; rule 11)
    if (!draft || (!dirty && selectedId !== null)) return
    const ok = selectedId !== null ? state().updateTool(selectedId, draft) : state().addTool(draft)
    if (!ok) return
    if (selectedId === null) setSelectedId(draft.id)
    setDirty(false)
  }
  const requestClose = () => guard(closeModal)
  const setViewGuarded = (next: LibraryView) => { if (next !== view) guard(() => setView(next)) }

  // ---- libraries
  const setScopeGuarded = (next: string) => guard(() => setScope(next))
  const openCreateLibrary = () => setNameDialog({ mode: 'create', value: oldWords()('ToolLibraryModal.new_library') })
  const openRenameLibrary = () => { if (selectedLibrary) setNameDialog({ mode: 'rename', value: selectedLibrary.name }) }
  const commitName = () => {
    if (!nameDialog) return
    const typed = nameDialog.value.trim()
    if (nameDialog.mode === 'create') {
      const name = typed || oldWords()('ToolLibraryModal.new_library')
      guard(() => { setScope(state().addToolLibrary(name)); setSelectedId(null); setDraft(null) })
    } else if (typed !== '' && scope !== 'all') state().renameToolLibrary(scope, typed)
    setNameDialog(null)
  }
  const deleteLibrary = () => {
    if (scope === 'all') return
    state().removeToolLibrary(scope)
    setScope('all')
    setSelectedId(null)
    setDraft(null)
    setDirty(false)
    setDeleteLibraryOpen(false)
  }

  // ---- files
  const exportTool = () => { if (draft) void saveFile(`${fileStem(draft.name)}.tool.json`, JSON.stringify(serializeToolForExport(draft, holders), null, 2), 'application/json') }
  const exportAll = () => void saveFile('tool_library.json', JSON.stringify(toolLibrary.map(t => serializeToolForExport(t, holders)), null, 2), 'application/json')
  const exportLibrary = () => {
    const tools = scope === 'all' ? toolLibrary : toolLibrary.filter(t => t.libraryId === scope)
    const name = scope === 'all' ? 'tool_library' : fileStem(selectedLibrary?.name ?? 'library')
    void saveFile(`${name}.json`, JSON.stringify(tools.map(t => serializeToolForExport(t, holders)), null, 2), 'application/json')
  }
  // ---- tool CSV (P10-11): read it, match its columns, then add the tools; existing tools are never replaced
  const readCsv = (file: File) => {
    const show = (outcome: ImportOutcome) => setFeedback(outcome)
    const reader = new FileReader()
    reader.onerror = () => show({ tone: 'error', text: oldWords()('ToolLibraryModal.could_not_read_the_selected_file') })
    reader.onload = () => {
      const [headers, ...rows] = parseCsv(String(reader.result ?? ''))
      if (!headers || rows.length === 0) { show({ tone: 'warning', text: oldWords()('ToolLibraryModal.no_tools_were_found_in_that_file') }); return }
      const mapping = guessMapping(headers)
      setCsvPending({ fileName: file.name, headers, rows, mapping, units: detectCsvUnits(headers, mapping) ?? 'mm' })
    }
    reader.readAsText(file)
  }
  const csvBuild = (c: CsvPending) => buildToolsFromCsv(c.rows, c.mapping, c.units, undefined, state().project?.machine)
  const csvView = csvPending === null ? null : (() => {
    const built = csvPending.mapping.includes('diameter') ? csvBuild(csvPending) : null
    const skipped = built ? built.diagnostics.length : 0
    const SHOWN = 4
    const list = built ? [
      ...built.diagnostics.slice(0, SHOWN).map(d => own('csvSkippedRow', { row: d.row, name: d.label, reason: d.reason })),
      ...(skipped > SHOWN ? [own('csvSkippedMore', { count: skipped - SHOWN })] : []),
    ].join('; ') : ''
    const problem = built === null ? { key: 'csvNeedDiameter' as const, count: 0, list: '' }
      : built.tools.length === 0 ? { key: 'csvNoneUsable' as const, count: 0, list }
        : skipped > 0 ? { key: 'csvSkipped' as const, count: skipped, list } : null
    const unknownCount = built ? built.tools.filter(t => t.declaredTypeRaw !== undefined).length : 0
    const unknownTypes = unknownCount > 0 && built ? { count: unknownCount, list: built.unknownTypes.slice(0, SHOWN).join(', ') } : null
    return { ...csvPending, sample: csvPending.rows[0] ?? [], ready: built?.tools.length ?? 0, problem, unknownTypes }
  })()
  const csvSetField = (column: number, field: ToolCsvField | null) => setCsvPending(c => c && ({
    ...c, mapping: c.mapping.map((f, i) => (i === column ? field : f === field && field !== null ? null : f)),
  }))
  const csvSetUnits = (units: CsvUnits) => setCsvPending(c => c && ({ ...c, units }))
  const csvCancel = () => setCsvPending(null)
  const csvCommit = () => {
    const c = csvPending
    if (!c || !c.mapping.includes('diameter')) return
    const current = state()
    const stem = c.fileName.replace(/\.[^.]+$/, '').trim() || oldWords()('ToolLibraryModal.imported_library')
    const existing = scope === 'all' ? undefined : current.toolLibraries.find(l => l.id === scope)
    const built = buildToolsFromCsv(c.rows, c.mapping, c.units, undefined, current.project?.machine)
    if (built.tools.length === 0) return
    const target = existing ?? { id: current.addToolLibrary(stem), name: stem }
    const members = state().toolLibrary.filter(t => t.libraryId === target.id)
    const holderByName = (name: string) => state().holders.find(h => h.name.toLowerCase() === name.toLowerCase())?.id
    let added = 0
    let duplicates = 0
    for (const tool of built.tools) {
      const holderName = built.holderNames.get(tool.id)
      const incoming: Tool = {
        ...tool, libraryId: target.id, holderId: holderName ? holderByName(holderName) : undefined,
        toolNumber: tool.toolNumber !== undefined && !members.some(t => t.toolNumber === tool.toolNumber) ? tool.toolNumber : nextImportedToolNumber(members),
      }
      if (members.some(t => importedToolKey(t) === importedToolKey(incoming))) { duplicates++; continue }
      if (state().addTool(incoming)) { members.push(incoming); added++ }
    }
    // the result says everything it did not add: rows skipped as unreadable are in the warning, copies already there are counted here
    const unknown = built.tools.filter(t => t.declaredTypeRaw !== undefined).length
    const text = [
      own('csvDone', { count: added, library: target.name }),
      duplicates > 0 ? own('csvDuplicates', { count: duplicates }) : '',
      unknown > 0 ? own('csvUnknownTypes', { count: unknown, list: built.unknownTypes.join(', ') }) : '',
    ].filter(Boolean).join(' ')
    const flagged = built.diagnostics.length > 0 || unknown > 0
    state().addConsoleEvent({ severity: flagged ? 'warning' : 'success', source: 'tool', message: text })
    setFeedback({ tone: flagged ? 'warning' : 'success', text, libraryId: target.id })
    setScope(target.id)
    setCsvPending(null)
  }

  const importFile = (file: File) => {
    setFeedback(null)
    if (/\.(csv|tsv)$/i.test(file.name)) { readCsv(file); return }
    const reader = new FileReader()
    const show = (outcome: ImportOutcome) => { setFeedback(outcome); if (outcome.libraryId) setScope(outcome.libraryId) }
    reader.onerror = () => {
      const text = oldWords()('ToolLibraryModal.could_not_read_the_selected_file')
      state().addConsoleEvent({ severity: 'error', source: 'tool', message: oldWords()('ToolLibraryModal.tool_library_import_could_not_read_the') })
      show({ tone: 'error', text })
    }
    reader.onload = () => {
      const s = state()
      show(importToolBytes(new Uint8Array(reader.result as ArrayBuffer), file.name, scope, {
        addTool: s.addTool, addHolder: s.addHolder, addToolLibrary: s.addToolLibrary, addConsoleEvent: s.addConsoleEvent, state,
      }, own))
    }
    reader.readAsArrayBuffer(file)
  }

  // ---- Browser focus on one type: the list shows that type only (in any sort order); "all" shows every type
  const focusType = (type: ToolType | 'all') => {
    setTypeFocus(type)
    setCollapsed(new Set())
  }
  const toggleGroup = (type: ToolType) => setCollapsed(prev => { const next = new Set(prev); if (next.has(type)) next.delete(type); else next.add(type); return next })
  const clearFilters = () => { setSearch(''); setMaterial('all'); setTypeFocus('all'); setCollapsed(new Set()) }

  // ---- holders (write through at once)
  const newHolder = () => setSelectedHolderId(state().addHolder({
    id: '', name: oldWords()('ToolLibraryModal.new_holder'), segments: [{ height: 20, lowerDiameter: 10, upperDiameter: 30 }],
  }))
  const deleteHolder = () => {
    if (selectedHolderId === null) return
    state().removeHolder(selectedHolderId)
    setSelectedHolderId(state().holders[0]?.id ?? null)
    setDeleteHolderOpen(false)
  }
  const patchHolder = (updates: Partial<ToolHolder>) => { if (selectedHolderId !== null) state().updateHolder(selectedHolderId, updates) }

  return {
    isOpen, view, setView: setViewGuarded, selectedId, draft, dirty, isNew: draft !== null && selectedId === null,
    tools: toolLibrary, libraries: toolLibraries, holders, scope, setScope: setScopeGuarded, selectedLibrary,
    search, setSearch, material, setMaterial, typeFocus: focus, focusType, sort, setSort, collapsed, toggleGroup, clearFilters, filtersActive,
    visible: scoped, inScope, groups, selectedTool, usedBy, typeLabel,
    selectTool, newTool, duplicateTool, deleteTool, patch, patchType, patchFeeds, save, requestClose,
    pendingLeave: pendingLeave !== null, confirmLeave, keepEditing,
    nameDialog, setNameDialog, openCreateLibrary, openRenameLibrary, commitName,
    deleteLibraryOpen, setDeleteLibraryOpen, deleteLibrary,
    exportTool, exportAll, exportLibrary, importFile, feedback,
    csv: csvView, csvSetField, csvSetUnits, csvCancel, csvCommit,
    selectedHolderId, setSelectedHolderId, selectedHolder, newHolder, deleteHolder, patchHolder, deleteHolderOpen, setDeleteHolderOpen,
  }
}

export type ToolLibraryVm = ReturnType<typeof useToolLibrary>
