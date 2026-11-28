// WO-3310: the Model Browser's header, as the approved M1 picture draws it: the model's name as the
// card title, then search and add. The name opens the model menu (open another model, rename, New
// model); add makes a New model. The model opens on the last one and there is no Finish (M01).
// M3-B6 round 5 (option A of the Design active-part plan): the header always says which part is
// being edited ("Editing Bracket"). Its menu lists every part of the project, models and imported
// solids with the setups that use them, then Rename, New part and Import part. Picking an imported
// solid opens it as the active part the way Edit in Design does (Edit as model).
// M3-D2: one Parts menu for 2D and 3D parts, in both of Design's views (the model view and the
// sketch editor a 2D drawing opens in). Each row carries a 2D or 3D badge; New part asks for the
// sketch plane first; Import takes any part file.
// Design redo step 3: the switch lists every part by bed and setup (each part once, under the first
// setup that uses it, then the parts in no setup), with a Find field at the top, and offers the
// Design home after New part and Import.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Glyph } from '../../components/kit/actions/Glyph'
import { useText } from '../../i18n'
import { TextField } from '../../components/kit'
import { useCamStore } from '../../store'
import { setBrowserFilter, setBrowserSearching, useBrowserFilter, useBrowserSearching } from './browserFilter'
import { IconButton, MenuButton, type MenuItem } from './parts'
import { partsLibrary, type LibraryPart } from './partsLibraryModel'
import { canOpenPart, importPart, newPart, openPart } from './newPart'
import { shownPartIdOf, useOpenPartId } from './openPart'
import { useModelSnapshot } from './modelPort'
import { switcherGroups } from './designHomeModel'
import { goDesignHome } from './designHomeActions'

/** Every part of the project, as the parts library lists them. */
function useParts(): readonly LibraryPart[] {
  const geometry = useCamStore(s => s.project.geometry)
  const workholding = useCamStore(s => s.project.workholding)
  const setups = useCamStore(s => s.project.setups)
  const modelItems = useCamStore(s => s.project.modelItems)
  const stocks = useCamStore(s => s.project.stocks)
  return useMemo(() => partsLibrary({ geometry, workholding, setups, modelItems, stocks }), [geometry, workholding, setups, modelItems, stocks])
}

function useModels() {
  const items = useCamStore(s => s.project.modelItems) ?? []
  const activeId = useCamStore(s => s.activeModelItemId)
  return { items, active: items.find(i => i.id === activeId) }
}

/** Is Design showing the sketch editor (a 2D drawing or an older sketch, or nothing open yet)? */
function useInSketchEditor(): boolean {
  return useCamStore(s => s.workspace === 'cam' && s.viewer.mode === 'sketch')
}

/** The part Design is editing (Design redo step 2: the one open part, which stays open while its
 *  sketches open and close). Null when none is open. */
export function useActivePartId(): string | null {
  return useOpenPartId()
}

/** The part rows of the menu, 2D and 3D together, each with its badge and setup names, grouped by
 *  bed and setup (Design redo step 3) and kept to the ones whose name holds `find`. */
function usePartRows(activeId: string | null, find: string): MenuItem[] {
  const d = useText('ui2-design.m3b6')
  const h = useText('ui2-design.s3')
  const parts = useParts()
  const project = useCamStore(s => s.project)
  const where = (p: LibraryPart) => [
    ...(p.kind === 'geometry' && p.source === 'geometry' ? [d('imported')] : []),
    ...(p.usedIn.length > 0 ? [p.usedIn.map(c => c.name).join(', ')] : []),
  ]
  const groups = useMemo(() => switcherGroups(project, parts.filter(canOpenPart), find), [project, parts, find])
  return groups.flatMap(g => g.parts.map(p => {
    const tags = where(p)
    return {
      id: `open-${p.id}`,
      label: tags.length === 0 ? p.name : d('partRow', { name: p.name, where: tags.join(' · ') }),
      badge: p.definition === '2d' ? d('badge2d') : d('badge3d'),
      badgeKind: p.definition,
      badgeTip: p.definition === '2d' ? d('tip2d') : d('tip3d'),
      current: p.id === activeId,
      group: g.setup === null ? h('notInSetup') : g.bed === null ? g.setup : `${g.bed} › ${g.setup}`,
      run: () => { if (p.id !== shownPartIdOf(useCamStore.getState())) openPart(p) },
    }
  }))
}

/** The card title: "Editing <part>", a button that opens the Parts menu (every part, 2D and 3D,
 *  then Rename, New part and Import part). With no part open it reads "Parts".
 *  Option C (11-05): `tree` draws it as the Browser title, without the "Editing" word or the badge. */
export function ModelTitle({ tree = false }: { tree?: boolean } = {}) {
  const t = useText('ui2-model.wo3310')
  const { active } = useModels()
  const d = useText('ui2-design.m3b6')
  const activeId = useActivePartId()
  const h = useText('ui2-design.s3')
  const parts = useParts()
  const [find, setFind] = useState('')
  const rows = usePartRows(activeId, find)
  const renameModelItem = useCamStore(s => s.renameModelItem)
  const inEditor = useInSketchEditor()
  const [draft, setDraft] = useState<string | null>(null)
  const renaming = useRef<HTMLSpanElement>(null)
  // the name field takes the focus when Rename opens it, so typing, Enter and Escape reach it
  const isRenaming = draft !== null
  useEffect(() => {
    const input = isRenaming ? renaming.current?.querySelector('input') : null
    input?.focus()
    input?.select()
  }, [isRenaming])
  // a part made in Design is renamed here; other parts keep their row's Rename in Setup
  const model = inEditor || active?.id !== activeId ? undefined : active
  if (draft !== null && model !== undefined) {
    const commit = () => {
      const name = draft.trim()
      if (name !== '' && name !== model.name) renameModelItem(model.id, name)
      setDraft(null)
    }
    return (
      <span
        ref={renaming}
        className="ui2-model-rename"
        data-testid="model-switcher"
        onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) commit() }}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); commit() }
          else if (e.key === 'Escape') { e.stopPropagation(); setDraft(null) }
        }}
      >
        <TextField testId="model-switcher-name" ariaLabel={t('renameModel')} value={draft} onChange={setDraft} />
      </span>
    )
  }
  const current = parts.find(p => p.id === activeId)
  const menu: MenuItem[] = [
    ...rows,
    ...(model !== undefined ? [{ id: 'rename', label: t('renameModel'), run: () => setDraft(model.name) }] : []),
    { id: 'new', label: d('newPart'), divider: rows.length > 0, run: () => { newPart() } },
    { id: 'import', label: d('importPart'), run: importPart },
    ...(activeId !== null ? [{ id: 'home', label: h('designHome'), run: () => { void goDesignHome() } }] : []),
  ]
  const top = (
    <span className="ui2-switcher-search" data-tooltip={h('tipFind')}>
      <TextField testId="model-switcher-find" ariaLabel={h('findPart')} placeholder={h('findPart')} value={find} onChange={setFind} />
    </span>
  )
  const name = current?.name ?? model?.name
  return (
    <span data-testid="model-switcher" className="ui2-design-editing" data-tree={tree || undefined}>
      {name !== undefined && !tree && <span className="ui2-design-editing-word" aria-hidden="true">{d('editing')}</span>}
      <MenuButton
        label={t('modelMenu')}
        testId="model-switcher-switch"
        items={menu}
        top={top}
        trigger={(open, toggle) => (
          <button type="button" className="ui2-model-title" aria-haspopup="menu" aria-expanded={open}
            aria-label={name !== undefined ? `${d('editing')} ${name}: ${t('switchModel')}` : d('parts')}
            data-testid="model-switcher-title" data-tooltip={name !== undefined ? d('switchPart') : d('openPart')} onClick={toggle}>
            <span className="ui2-design-editing-name">{name ?? d('noPartOpen')}</span>
            <span className="ui2-design-editing-chevron"><Glyph id="down" size={12} /></span>
          </button>
        )}
      />
      {current !== undefined && !tree && <ShownBadge part={current} />}
    </span>
  )
}

/** The badge of the part named in the title. A model whose rows hold no body yet (its bodies are
 *  written to the project when it is kept) is decided by the model view once it has loaded: 3D when
 *  it has bodies. No badge is drawn until then. */
function ShownBadge({ part }: { part: LibraryPart }) {
  const snap = useModelSnapshot()
  const shown = useCamStore(s => s.workspace === 'part' && s.activeModelItemId === part.id)
  if (!shown || part.kind !== 'model-item' || part.definition === '3d') return <PartBadge definition={part.definition} />
  if (snap.loading === true) return null
  return <PartBadge definition={snap.bodies.length > 0 ? '3d' : part.definition} />
}

/** The small 2D or 3D badge after a part's name. */
export function PartBadge({ definition }: { definition: '2d' | '3d' }) {
  const d = useText('ui2-design.m3b6')
  return (
    <span className="ui2-part-badge" data-definition={definition} data-testid="part-badge" data-tooltip={definition === '2d' ? d('tip2d') : d('tip3d')}>
      {definition === '2d' ? d('badge2d') : d('badge3d')}
    </span>
  )
}

/** The header's icon button: search this model (the sketch editor has its own search). New part is
 *  in the title's parts menu, with every other part. */
export function ModelHeaderActions() {
  const t = useText('ui2-model.wo3310')
  const searching = useBrowserSearching()
  const inModel = !useInSketchEditor()
  if (!inModel) return null
  return (
    <IconButton label={t('searchBrowser')} testId="model-switcher-search" pressed={searching} onPress={() => setBrowserSearching(!searching)}>
      <Glyph id="search" size={14} aria-hidden="true" />
    </IconButton>
  )
}

/** Option C (the owner 11-05): the Browser card's title is the open part's name, and a click opens
 *  the parts menu (every part, New part, Import, the Design home), as the part bar's switch did. */
export function PartPicker() {
  return <ModelTitle tree />
}

/** The search field under the header while search is on; Escape closes it. */
export function ModelSearch() {
  const t = useText('ui2-model.wo3310')
  const searching = useBrowserSearching()
  const filter = useBrowserFilter()
  if (!searching) return null
  return (
    <div className="ui2-model-search" onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setBrowserSearching(false) } }}>
      <TextField testId="model-switcher-filter" ariaLabel={t('searchBrowser')} placeholder={t('searchPlaceholder')} value={filter} onChange={setBrowserFilter} />
    </div>
  )
}
