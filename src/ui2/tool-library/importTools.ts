// WO-3302: reading a tool file into the library. The same rules as the shipped Tool library: a
// `.tools` archive or a JSON file decodes first (a bad file fails loudly, before any library is
// made), every record runs through the shared validators (one bad record never blanks the batch),
// a single exported tool joins the selected library, and a library file makes (or reuses) a library
// of its own. The result is one line for the window and one console summary.
import { textFor, useText } from '../../i18n'
import { decodeToolLibraryFile, importFusionTools, parseFusionHolder, type FusionHolder } from '../../lib/fusionImporter'
import { validateToolGeometry, validateToolRecordShape, type RecordDiagnostic } from '../../lib/tool/toolValidation'
import { identicalImportedLibrary, importedToolKey, nextImportedToolNumber } from '../../lib/tools/toolImportIdentity'
import { DEFAULT_TOOL_LIBRARY_ID, MIGRATION_DEFAULT_TOOL_LIBRARY } from '../../store/migrations/projectMigrations'
import type { useCamStore } from '../../store'
import type { Tool, ToolHolder, ToolLibrary } from '../../types'
import { blankTool } from './model'

type CamStore = ReturnType<typeof useCamStore.getState>
type Store = Pick<CamStore, 'addTool' | 'addHolder' | 'addToolLibrary' | 'addConsoleEvent'>
  & { readonly state: () => Pick<CamStore, 'toolLibrary' | 'toolLibraries' | 'project'> }

export interface ImportOutcome {
  readonly tone: 'success' | 'warning' | 'error'
  readonly text: string
  /** The library the tools went to, for the Browser to show. */
  readonly libraryId?: string
}

type OldWords = ReturnType<typeof textFor<'setup-stock-tools-machine-post'>>
type OwnWords = ReturnType<typeof useText<'ui2-tool-library.wo3302'>>

const describe = (words: OldWords, d: RecordDiagnostic) => words('ToolLibraryModal.diagnostic', { label: d.label, reason: d.reason })

/** Read the bytes of a tool file into `store`. `scope` is the selected library id or 'all'. */
export function importToolBytes(bytes: Uint8Array, fileName: string, scope: string, store: Store, own: OwnWords): ImportOutcome {
  const words = textFor('setup-stock-tools-machine-post')
  let libName = fileName.replace(/\.[^.]+$/, '').trim() || words('ToolLibraryModal.imported_library')
  try {
    const parsed = decodeToolLibraryFile(bytes)
    const dataArray = Array.isArray(parsed) ? parsed
      : (parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).data))
        ? (parsed as Record<string, unknown>).data as unknown[]
        : null
    const firstItem = dataArray?.[0]
    const isFusion = dataArray !== null && firstItem != null && typeof firstItem === 'object' && 'geometry' in (firstItem as object)
    const isSingleTool = dataArray === null && !Array.isArray(parsed)
    const pending: Tool[] = []
    const diagnostics: RecordDiagnostic[] = []

    if (isFusion) {
      const imported = importFusionTools(parsed)
      diagnostics.push(...imported.diagnostics)
      const holderIds = new Map(imported.holders.map(h => [h.id, store.addHolder(h)]))
      imported.tools.forEach(t => pending.push({
        ...t, id: crypto.randomUUID(), holderId: t.holderId ? holderIds.get(t.holderId) ?? t.holderId : undefined,
      }))
    } else {
      const rawList: unknown[] = Array.isArray(parsed) ? parsed : [parsed]
      rawList.forEach((raw, i) => {
        const label = raw && typeof raw === 'object' && typeof (raw as Record<string, unknown>).name === 'string'
          ? String((raw as Record<string, unknown>).name)
          : words('ToolLibraryModal.recordNumber', { number: i + 1 })
        const shape = validateToolRecordShape(raw)
        if (!shape.ok) { diagnostics.push({ label, reason: shape.reason }); return }
        const { tool: normalized, nameGenerated } = shape.record
        if (nameGenerated) {
          store.addConsoleEvent({
            severity: 'info', source: 'tool',
            message: words('ToolLibraryModal.tool_library_import_record_had_no_name', { value1: i + 1, value2: String(normalized.name) }),
          })
        }
        const t = normalized as unknown as Tool & { holder?: FusionHolder }
        const feedsAndSpeeds = t.feedsAndSpeeds ?? { default: blankTool('', undefined, store.state().project?.machine).feedsAndSpeeds.default }
        const { holder: embeddedHolder, ...toolFields } = t
        const geometry = validateToolGeometry(toolFields)
        if (!geometry.ok) { diagnostics.push({ label, reason: geometry.reason }); return }
        const holderParse = embeddedHolder ? parseFusionHolder(embeddedHolder, 'millimeters') : undefined
        holderParse?.rejectedSegments.forEach(r => diagnostics.push({ label: words('ToolLibraryModal.holder', { value1: label, value2: r.label }), reason: r.reason }))
        const holderId = holderParse?.holder ? store.addHolder(holderParse.holder as ToolHolder) : t.holderId
        pending.push({ ...toolFields, type: t.type ?? 'flat_end_mill', feedsAndSpeeds, holderId, id: crypto.randomUUID() })
      })
    }

    if (pending.length === 0) {
      const msg = diagnostics.length > 0
        ? words('ToolLibraryModal.0_tools_imported', { value1: diagnostics.map(d => describe(words, d)).join('; ') })
        : words('ToolLibraryModal.no_tools_were_found_in_that_file')
      store.addConsoleEvent({ severity: 'warning', source: 'tool', message: words('ToolLibraryModal.tool_library_import', { value1: msg }) })
      return { tone: 'warning', text: diagnostics.length > 0 ? words('ToolLibraryModal.no_valid_tools_were_found_see_console') : msg }
    }

    // Live state: another import may have completed since the file was chosen. Never replace or
    // delete existing tools, including pre-existing duplicates.
    const current = store.state()
    let target: ToolLibrary | undefined = isSingleTool
      ? current.toolLibraries.find(l => l.id === scope)
        ?? current.toolLibraries.find(l => l.id === DEFAULT_TOOL_LIBRARY_ID)
        ?? current.toolLibraries.find(l => l.name === MIGRATION_DEFAULT_TOOL_LIBRARY.name)
      : current.toolLibraries.find(l => l.name === libName
        && identicalImportedLibrary(current.toolLibrary.filter(t => t.libraryId === l.id), pending))
    if (isSingleTool) libName = target?.name ?? MIGRATION_DEFAULT_TOOL_LIBRARY.name
    const reusedLibrary = !isSingleTool && target !== undefined
    if (!target) target = { id: store.addToolLibrary(libName), name: libName }
    const members = current.toolLibrary.filter(t => t.libraryId === target.id)
    let count = 0
    if (!reusedLibrary) {
      for (const tool of pending) {
        if (isSingleTool && members.some(t => importedToolKey(t) === importedToolKey(tool))) continue
        const incoming = { ...tool, libraryId: target.id, ...(isSingleTool ? { toolNumber: nextImportedToolNumber(members) } : {}) }
        if (store.addTool(incoming)) { members.push(incoming); count++ }
      }
    }
    const summary = count === 0
      ? own('alreadyThere', { name: isSingleTool ? pending[0].name : libName, library: libName })
      : words('ToolLibraryModal.imported_tool_into_library', { value1: count, value2: count === 1 ? '' : 's', value3: libName })
    const flagged = diagnostics.length > 0
    const message = flagged
      ? words('ToolLibraryModal.flaggedDiagnostics', { base: summary, count: diagnostics.length, diagnostics: diagnostics.map(d => describe(words, d)).join('; ') })
      : summary
    store.addConsoleEvent({ severity: flagged ? 'warning' : 'success', source: 'tool', message })
    return {
      tone: flagged ? 'warning' : 'success',
      text: flagged ? words('ToolLibraryModal.flagged_see_console', { value1: summary, value2: diagnostics.length }) : summary,
      libraryId: target.id,
    }
  } catch (err) {
    console.error(words('ToolLibraryModal.tool_library_import_failed'), err)
    const msg = words('ToolLibraryModal.tool_library_import_failed_2', {
      value1: err instanceof Error ? err.message : words('ToolLibraryModal.unrecognizedFormat'),
    })
    store.addConsoleEvent({ severity: 'error', source: 'tool', message: msg })
    return { tone: 'error', text: msg }
  }
}
