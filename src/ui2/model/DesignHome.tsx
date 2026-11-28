// Design redo step 3 (picture 7, the approved plan): the Design home, what Design shows with no part
// open. A header in the ribbon card's top row (Find a part, Import, New part, Main Home), then the
// parts opened lately, then every part grouped by bed with that bed's setups side by side, then the
// parts no setup links. Each bed starts with New part and Import part (the owner's pick V3, 11-02): a
// leading cell the size of a part card, ahead of the bed's setups, so a new part goes straight onto
// that bed, in its active setup; while the project has no parts, a large pair sits in the middle
// too. The top New part asks which bed (or none) and stays as a second way in. A press on a card opens
// the part (the opening bar shows at once). The home takes the whole workspace: the ribbon's tools,
// the Browser and Properties step aside while it shows, since they are about an open part.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactElement } from 'react'
import { Button, SlotFill, TextField } from '../../components/kit'
import { Icon } from '../../components/kit/actions/icon'
import { useText } from '../../i18n'
import { useCamStore } from '../../store'
import { showStartPage } from '../home/homeModel'
import { HomeCrumb } from '../home/HomeCrumb'
import { TABROW_SLOT_ID } from '../shell/RibbonBand'
import { designHomeGroups, partOutline, type HomeBed } from './designHomeModel'
import { importPartIn, newPartIn, useRecentPartIds } from './designHomeActions'
import { canOpenPart, openPart } from './newPart'
import { usePartThumbnail } from './partThumbnail'
import { useDesignHomeShown } from './designHomeShown'
import { partsLibrary, type LibraryPart } from './partsLibraryModel'
import { MenuButton, type MenuItem } from './parts'
import { openMenuAt, useRowMenu } from '../context-menu/useRowMenu'
import { useRenameRequest } from '../context-menu/renameRequests'
import { designPartRenameKey, designPartTarget, renameDesignPart } from './designHomeMenu'
import './designHomeLook.css'

type Words = ReturnType<typeof useText<'ui2-design.s3'>>

function useParts(): readonly LibraryPart[] {
  const geometry = useCamStore(s => s.project.geometry)
  const workholding = useCamStore(s => s.project.workholding)
  const setups = useCamStore(s => s.project.setups)
  const modelItems = useCamStore(s => s.project.modelItems)
  const stocks = useCamStore(s => s.project.stocks)
  return useMemo(() => partsLibrary({ geometry, workholding, setups, modelItems, stocks }).filter(canOpenPart), [geometry, workholding, setups, modelItems, stocks])
}

/** The card's picture: a 3D part's shaded view; else the part's outline in its layer colours when
 *  it has loops; else the 2D or 3D icon. */
function CardPicture({ part }: { part: LibraryPart }) {
  const geometry = useCamStore(s => s.project.geometry)
  const outline = useMemo(() => partOutline(geometry, part), [geometry, part])
  const view = usePartThumbnail(part, geometry)
  return (
    <span className="ui2-dhome-pic" data-definition={part.definition} data-view={view === null ? undefined : '3d'} aria-hidden="true">
      {view !== null
        ? <img src={view} alt="" draggable={false} />
        : outline === null
        ? <Icon id={part.definition === '3d' ? 'extrude' : 'new-sketch'} />
        : (
          <svg viewBox="0 0 100 64" preserveAspectRatio="xMidYMid meet">
            {outline.lines.map((l, i) => l.closed
              ? <polygon key={i} points={l.points} data-hole={l.hole || undefined} style={l.color === undefined ? undefined : { color: l.color }} />
              : <polyline key={i} points={l.points} style={l.color === undefined ? undefined : { color: l.color }} />)}
          </svg>
        )}
    </span>
  )
}

/** One part: its picture, name and 2D / 3D badge. A press (or Enter) opens it. Review B-15: a
 *  right-click (or the Menu key) opens its menu at the pointer, and the ⋯ button opens the same menu
 *  under itself; Rename turns the name into a field (Enter keeps it, Escape leaves it). */
function PartCard({ part, t, where }: { part: LibraryPart; t: Words; where: string }): ReactElement {
  const target = designPartTarget(part)
  const menu = useRowMenu(target)
  const [draft, setDraft] = useState<string | null>(null)
  const field = useRef<HTMLSpanElement>(null)
  const renaming = draft !== null
  useRenameRequest(designPartRenameKey(part.id), () => setDraft(part.name))
  useEffect(() => {
    const input = renaming ? field.current?.querySelector('input') : null
    input?.focus()
    input?.select()
  }, [renaming])
  const open = () => { if (!renaming) openPart(part) }
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    menu.onKeyDown(e)
    if (e.defaultPrevented || renaming) return
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open() }
  }
  const commit = () => { if (draft !== null) renameDesignPart(part, draft); setDraft(null) }
  return (
    <div className="ui2-dhome-card" role="button" tabIndex={0} data-testid={`design-home-part-${where}-${part.id}`}
      data-tooltip={t('tipOpen', { name: part.name })} aria-label={t('tipOpen', { name: part.name })} onClick={open} onKeyDown={onKey}
      onContextMenu={menu.onContextMenu} aria-haspopup="menu" data-menu-open={menu['data-menu-open']}>
      <CardPicture part={part} />
      {renaming ? (
        <span ref={field} className="ui2-dhome-rename" onClick={e => e.stopPropagation()}
          onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) commit() }}
          onKeyDown={e => {
            e.stopPropagation()
            if (e.key === 'Enter') { e.preventDefault(); commit() }
            else if (e.key === 'Escape') setDraft(null)
          }}>
          <TextField testId={`design-home-rename-${part.id}`} ariaLabel={t('menuRename')} value={draft} onChange={setDraft} />
        </span>
      ) : <span className="ui2-dhome-name">{part.name}</span>}
      <span className="ui2-dhome-cardfoot">
        <span className="ui2-part-badge" data-definition={part.definition}>{part.definition === '2d' ? t('badge2d') : t('badge3d')}</span>
        <span className="ui2-dhome-more" onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
          <Button kind="momentary" form="icon" icon="more" emphasis="ghost" testId={`design-home-more-${where}-${part.id}`}
            label={t('menuMore', { name: part.name })} hint={t('menuMore', { name: part.name })}
            onPress={() => {
              const box = document.querySelector(`[data-testid="design-home-more-${where}-${part.id}"]`)?.getBoundingClientRect()
              openMenuAt(target, { x: box?.left ?? 0, y: box?.bottom ?? 0 })
            }} />
        </span>
      </span>
    </div>
  )
}

/** New part over Import part: a part card's size at the start of each bed (the owner 11-02: the one
 *  place for them; an empty home no longer repeats them as a large centred pair). `target` is the
 *  setup the part joins (null: none yet). */
function StartCell({ target, t, testSuffix, bedName }: { target: string | null; t: Words; testSuffix: string; bedName?: string }) {
  const newTip = bedName !== undefined && target !== null ? t('tipNewOnBed', { bed: bedName }) : t('tipNewPart')
  const importTip = bedName !== undefined && target !== null ? t('tipImportOnBed', { bed: bedName }) : t('tipImport')
  return (
    <div className="ui2-dhome-startcell" data-testid={`design-home-start-${testSuffix}`}>
      <Button kind="momentary" form="small" emphasis="primary" icon="new-sketch" testId={`design-home-new-${testSuffix}`}
        label={t('newPart')} hint={newTip} onPress={() => { newPartIn(target) }} />
      <Button kind="momentary" form="small" icon="import-part" testId={`design-home-import-${testSuffix}`}
        label={t('importPart')} hint={importTip} onPress={() => importPartIn(target)} />
    </div>
  )
}

/** A bed: one bordered box. Its header holds its name and machine; its body starts with New part
 *  and Import part into it, then its setups, each its own panel with its part count. `empty` (the
 *  first bed of a project with no parts) puts the 'No parts yet' line in the bed's empty space, so
 *  the bed itself starts right under the toolbar (the owner 11-22, plan step P3-11). */
function BedRow({ bed, t, empty = false }: { bed: HomeBed; t: Words; empty?: boolean }) {
  const target = bed.targetSetupId
  return (
    <section className="ui2-dhome-bed" data-testid={`design-home-bed-${bed.id}`} aria-label={bed.name}>
      <div className="ui2-dhome-bedhead">
        <h3 className="ui2-dhome-bedname">{bed.name}<span className="ui2-dhome-machine">{bed.machine}</span></h3>
        {target === null && <span className="ui2-dhome-start"><span className="ui2-dhome-hint">{t('noSetups')}</span></span>}
      </div>
      <div className="ui2-dhome-bedbody">
        <StartCell target={target} t={t} testSuffix={bed.id} bedName={bed.name} />
        {bed.setups.map(setup => (
          <div key={setup.id} className="ui2-dhome-setup" data-testid={`design-home-setup-${setup.id}`}>
            <span className="ui2-dhome-setuphead">
              {t('setupHead', { name: setup.name })}
              <span className="ui2-dhome-count">{t('partCount', { count: setup.parts.length })}</span>
            </span>
            <div className="ui2-dhome-cards">
              {setup.parts.length === 0 && <span className="ui2-dhome-hint">{t('noPartsHere')}</span>}
              {setup.parts.map(p => <PartCard key={p.id} part={p} t={t} where={setup.id} />)}
            </div>
          </div>
        ))}
        {empty && <p className="ui2-dhome-empty" data-testid="design-home-empty">{t('noParts')}</p>}
      </div>
    </section>
  )
}

/** The header's New part: with setups in the project it asks which bed (or none); else it starts
 *  the part at once. */
function NewPartButton({ beds, t }: { beds: readonly HomeBed[]; t: Words }) {
  const onBeds = beds.filter(b => b.targetSetupId !== null)
  const button = (onPress: () => void) => (
    <Button kind="momentary" form="small" emphasis="primary" icon="new-sketch" testId="design-home-new-part" label={t('newPart')} hint={t('tipNewPart')} onPress={onPress} />
  )
  if (onBeds.length === 0) return button(() => { newPartIn(null) })
  const items: MenuItem[] = [
    ...onBeds.map(b => ({ id: `bed-${b.id}`, label: t('onBed', { bed: b.name, machine: b.machine }), run: () => { newPartIn(b.targetSetupId) } })),
    { id: 'none', label: t('inNoSetup'), run: () => { newPartIn(null) } },
  ]
  return <MenuButton label={t('whichBed')} testId="design-home-new-part" items={items} trigger={(_open, toggle) => button(toggle)} />
}

/** The home's header, in the ribbon card's top row. */
function Header({ find, setFind, beds, t }: { find: string; setFind(v: string): void; beds: readonly HomeBed[]; t: Words }) {
  return (
    <div className="ui2-dhome-header" role="toolbar" aria-label={t('title')} data-testid="design-home-header">
      <HomeCrumb testId="design-home-main" label={t('mainHome')} hint={t('tipMainHome')} onPress={() => showStartPage('recent')} />
      <span className="ui2-dhome-title">{t('title')}</span>
      <span className="ui2-dhome-find" data-tooltip={t('tipFind')}>
        <TextField testId="design-home-find" ariaLabel={t('find')} placeholder={t('find')} value={find} onChange={setFind} />
      </span>
      <span className="ui2-dhome-header-end">
        <Button kind="momentary" form="small" icon="import-part" testId="design-home-import" label={t('import')} hint={t('tipImport')} onPress={() => importPartIn(null)} />
        <NewPartButton beds={beds} t={t} />
      </span>
    </div>
  )
}

/** The Design home (a view overlay of Design's sketch view; it draws only while it is shown). */
export function DesignHome() {
  const shown = useDesignHomeShown()
  if (!shown) return null
  return <DesignHomeBody />
}

function DesignHomeBody() {
  const t = useText('ui2-design.s3')
  const parts = useParts()
  const project = useCamStore(s => s.project)
  const [find, setFind] = useState('')
  const groups = useMemo(() => designHomeGroups(project, parts, find), [project, parts, find])
  const recentIds = useRecentPartIds()
  const recent = recentIds.map(id => parts.find(p => p.id === id)).filter((p): p is LibraryPart => p !== undefined && (find === '' || p.name.toLowerCase().includes(find.trim().toLowerCase())))
  const anyShown = groups.loose.length > 0 || groups.beds.some(b => b.setups.some(s => s.parts.length > 0))
  return (
    <>
      <SlotFill slotId={TABROW_SLOT_ID}><Header find={find} setFind={setFind} beds={groups.beds} t={t} /></SlotFill>
      <div className="ui2-design-home" data-testid="design-home" role="region" aria-label={t('title')}>
        {parts.length === 0 && groups.beds.length === 0 && <p className="ui2-dhome-empty" data-testid="design-home-empty">{t('noParts')}</p>}
        {parts.length > 0 && !anyShown && <p className="ui2-dhome-empty">{t('noMatch')}</p>}
        {recent.length > 0 && (
          <section className="ui2-dhome-recent" data-testid="design-home-recent" aria-label={t('recent')}>
            <h3 className="ui2-dhome-label">{t('recent')}</h3>
            <div className="ui2-dhome-cards">{recent.map(p => <PartCard key={p.id} part={p} t={t} where="recent" />)}</div>
          </section>
        )}
        {groups.beds.map((bed, i) => <BedRow key={bed.id} bed={bed} t={t} empty={parts.length === 0 && i === 0} />)}
        {groups.loose.length > 0 && (
          <section className="ui2-dhome-bed" data-testid="design-home-loose" aria-label={t('notInSetup')}>
            <div className="ui2-dhome-bedhead"><h3 className="ui2-dhome-bedname">{t('notInSetup')}</h3></div>
            <div className="ui2-dhome-cards ui2-dhome-loosecards">{groups.loose.map(p => <PartCard key={p.id} part={p} t={t} where="loose" />)}</div>
          </section>
        )}
      </div>
    </>
  )
}
