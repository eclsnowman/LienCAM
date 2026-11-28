// Main Home's shared libraries (9-main-home.png rail): Block library, Project templates, Machining
// recipes (P7-9) and Recover autosaves, one kit Window at a time, opened from Main Home's rail. Main Home only opens
// them; each window does its own work. Recover never restores by itself: Restore opens the job,
// and the open asks whether to take the recovered changes (the one recovery path, documentHolder).
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { BrowserRow, Button, TextField, Window } from '../../components/kit'
import { useText } from '../../i18n'
import { askBeforeReplacingProject, useCamStore } from '../../store'
import { discardDocumentAutosaveRecoveries, readDocumentAutosaveRecovery } from '../../doc/documentHolder'
import { browseProject } from '../../lib/projectOpen/actions'
import { projectHost, type RecentProject } from '../../lib/projectOpen/host'
import { jobLedger } from './jobLedger'
import {
  applyTemplate, blockFromSketch, blockOutline, findRecoverable, insertLibraryBlock, selectedBlock, templateCounts,
  templateFromProject, type LibraryBlock, type Recoverable,
} from './libraryModel'
import { machiningRecipes, blockLibrary, projectTemplates, useLibraryWindow, type LibraryWindow } from './libraryStores'
import { planRecipeApplication, recipeCounts, recipeFromSetup } from '../../lib/recipes/recipeLibrary'
import './home.css'

type Words = ReturnType<typeof useText<'ui2-home.libraries'>>
const newId = () => crypto.randomUUID()

/** A block's picture: its outline, fitted to the card. */
function BlockPicture({ block }: { block: LibraryBlock }) {
  const lines = blockOutline(block.members.entities)
  const pts = lines.flat()
  if (pts.length === 0) return <svg className="ui2-lib-pic" viewBox="0 0 100 75" aria-hidden="true" />
  const minX = Math.min(...pts.map(p => p.x)), maxX = Math.max(...pts.map(p => p.x))
  const minY = Math.min(...pts.map(p => p.y)), maxY = Math.max(...pts.map(p => p.y))
  const span = Math.max(maxX - minX, maxY - minY, 1e-6)
  const k = 64 / span
  const ox = 50 - ((minX + maxX) / 2) * k, oy = 37.5 + ((minY + maxY) / 2) * k
  return (
    <svg className="ui2-lib-pic" viewBox="0 0 100 75" aria-hidden="true">
      {lines.map((l, i) => (
        <polyline key={i} points={l.map(p => `${Math.round((ox + p.x * k) * 100) / 100},${Math.round((oy - p.y * k) * 100) / 100}`).join(' ')} />
      ))}
    </svg>
  )
}

function Note({ text }: { text: string | null }) {
  return <p className="ui2-lib-note" role="status" aria-live="polite">{text ?? ''}</p>
}

function BlockLibraryBody({ t, close }: { t: Words; close(): void }) {
  const blocks = blockLibrary.use()
  const sketch = useCamStore(s => s.activeSketch)
  const selection = useCamStore(s => s.sketchSelectedIds)
  const source = selectedBlock(sketch, selection)
  const [name, setName] = useState('')
  const [note, setNote] = useState<string | null>(null)
  const save = () => {
    const s = useCamStore.getState()
    const block = selectedBlock(s.activeSketch, s.sketchSelectedIds)
    if (!s.activeSketch || !block) return
    const label = name.trim() || block.name || t('blockLibrary')
    const kept = blockLibrary.add(blockFromSketch(s.activeSketch, block, label, newId(), new Date()))
    setName('')
    setNote(kept ? t('blockSaved', { name: label }) : t('notKept'))
  }
  const insert = (entry: LibraryBlock) => {
    const s = useCamStore.getState()
    if (!s.activeSketch) return
    const r = insertLibraryBlock(s.activeSketch, entry, { x: 0, y: 0 }, newId)
    s.pushHistory()
    useCamStore.setState({ activeSketch: r.sketch, sketchSelectedIds: [r.blockId] })
    useCamStore.getState().solveSketch()
    close()
  }
  return (
    <>
      <p className="ui2-lib-intro">{t('blocksIntro')}</p>
      <div className="ui2-tabhome-actions">
        <span className="ui2-tabhome-find"><TextField testId="ui2-lib-block-name" ariaLabel={t('blockName')} placeholder={source?.name ?? t('blockName')} value={name} onChange={setName} /></span>
        <Button kind="momentary" icon="save" testId="ui2-lib-save-block" label={t('saveBlock')} hint={t('saveBlockTip')} onPress={save}
          availability={source ? undefined : { ready: false, reason: 'ui2-home.libraries:needBlock' }} />
      </div>
      <Note text={note} />
      {blocks.length === 0 && <p className="ui2-lib-empty">{t('noBlocks')}</p>}
      <div className="ui2-lib-grid" data-testid="ui2-lib-blocks" style={{ '--n': blocks.length } as CSSProperties}>
        {blocks.map(b => (
          <div key={b.id} className="ui2-lib-card" data-testid="ui2-lib-block">
            <BlockPicture block={b} />
            <strong>{b.name}</strong>
            <small>{new Date(b.savedAt).toLocaleDateString()}</small>
            <div className="ui2-lib-card-actions">
              <Button kind="momentary" form="small" icon="plus" testId={`ui2-lib-insert-${b.id}`} label={t('insert')} hint={t('insertTip', { name: b.name })} onPress={() => insert(b)}
                availability={sketch ? undefined : { ready: false, reason: 'ui2-home.libraries:needSketch' }} />
              <Button kind="momentary" form="icon" emphasis="ghost" icon="delete" testId={`ui2-lib-remove-${b.id}`} label={t('removeTip', { name: b.name })} onPress={() => { blockLibrary.remove(b.id) }} />
            </div>
          </div>
        ))}
      </div>
    </>
  )
}

function TemplatesBody({ t, close }: { t: Words; close(): void }) {
  const templates = projectTemplates.use()
  const projectName = useCamStore(s => s.project.name)
  const [name, setName] = useState('')
  const [note, setNote] = useState<string | null>(null)
  const save = () => {
    const { project } = useCamStore.getState()
    const label = name.trim() || project.name
    const kept = projectTemplates.add(templateFromProject(project, label, newId(), new Date()))
    setName('')
    setNote(kept ? t('templateSaved', { name: label }) : t('notKept'))
  }
  const start = async (id: string) => {
    const template = projectTemplates.read().find(x => x.id === id)
    if (!template || !await askBeforeReplacingProject('new')) return
    const store = useCamStore.getState()
    store.newProject()
    store.setProject(applyTemplate(useCamStore.getState().project, template, newId))
    close()
  }
  return (
    <>
      <p className="ui2-lib-intro">{t('templatesIntro')}</p>
      <div className="ui2-tabhome-actions">
        <span className="ui2-tabhome-find"><TextField testId="ui2-lib-template-name" ariaLabel={t('templateName')} placeholder={projectName} value={name} onChange={setName} /></span>
        <Button kind="momentary" icon="file-new" testId="ui2-lib-save-template" label={t('saveTemplate')} hint={t('saveTemplateTip')} onPress={save} />
      </div>
      <Note text={note} />
      <div role="tree" aria-label={t('projectTemplates')} className="ui2-main-rows" data-testid="ui2-lib-templates">
        {templates.length === 0 && <BrowserRow depth={0} icon="bed" name={t('noTemplates')} muted />}
        {templates.map(x => {
          const c = templateCounts(x)
          return (
            <BrowserRow key={x.id} depth={0} icon="bed" name={x.name} testId={`ui2-lib-template-${x.id}`}
              meta={t('templateMeta', { machine: c.machine, beds: t('bedCount', { count: c.beds }), setups: t('setupCount', { count: c.setups }) })}
              actions={<>
                <Button kind="momentary" form="small" icon="file-new" testId={`ui2-lib-start-${x.id}`} label={t('newFromTemplate')} hint={t('newFromTemplateTip', { name: x.name })} onPress={() => { void start(x.id) }} />
                <Button kind="momentary" form="icon" emphasis="ghost" icon="delete" testId={`ui2-lib-remove-${x.id}`} label={t('removeTip', { name: x.name })} onPress={() => { projectTemplates.remove(x.id) }} />
              </>} />
          )
        })}
      </div>
    </>
  )
}

/** P7-9: the open job's setup a recipe is saved from and applied to (the active one, else the first). */
function targetSetup(project: ReturnType<typeof useCamStore.getState>['project']) {
  return project.setups.find(x => x.id === project.activeSetupId) ?? project.setups[0] ?? null
}

function RecipesBody({ t }: { t: Words }) {
  const recipes = machiningRecipes.use()
  const setup = useCamStore(s => targetSetup(s.project))
  const [name, setName] = useState('')
  const [note, setNote] = useState<string | null>(null)
  const save = () => {
    const s = useCamStore.getState()
    const source = targetSetup(s.project)
    if (!source || source.operations.length === 0) return
    const label = name.trim() || source.name
    const kept = machiningRecipes.add(recipeFromSetup(source, s.toolLibrary, label, newId(), new Date()))
    setName('')
    setNote(kept ? t('recipeSaved', { name: label }) : t('notKept'))
  }
  const apply = (id: string) => {
    const entry = machiningRecipes.read().find(x => x.id === id)
    const s = useCamStore.getState()
    const target = targetSetup(s.project)
    if (!entry || !target) return
    const plan = planRecipeApplication(entry, target, s.toolLibrary, newId, { libraryIds: s.toolLibraries.map(l => l.id), holderIds: s.holders.map(x => x.id) })
    const added = plan.toolsToAdd.filter(tool => s.addTool(tool))
    if (plan.operations.length > 0) {
      s.executeCamCommands(plan.operations.map(operation => ({ kind: 'operation.add' as const, setupId: target.id, operation })))
    }
    const lines = [t('recipeApplied', { ops: t('opCount', { count: plan.operations.length }), setup: target.name })]
    if (added.length > 0) lines.push(t('recipeToolsAdded', { names: added.map(x => x.name).join(', ') }))
    if (plan.skipped.length > 0) lines.push(t('recipeSkipped', { names: plan.skipped.join(', ') }))
    setNote(lines.join(' '))
  }
  const canSave = setup !== null && setup.operations.length > 0
  return (
    <>
      <p className="ui2-lib-intro">{t('recipesIntro')}</p>
      <div className="ui2-tabhome-actions">
        <span className="ui2-tabhome-find"><TextField testId="ui2-lib-recipe-name" ariaLabel={t('recipeName')} placeholder={setup?.name ?? t('recipeName')} value={name} onChange={setName} /></span>
        <Button kind="momentary" icon="save" testId="ui2-lib-save-recipe" label={setup ? t('saveRecipe', { setup: setup.name }) : t('saveRecipePlain')} hint={t('saveRecipeTip')} onPress={save}
          availability={canSave ? undefined : { ready: false, reason: setup ? 'ui2-home.libraries:needOps' : 'ui2-home.libraries:needSetup' }} />
      </div>
      <Note text={note} />
      <div role="tree" aria-label={t('machiningRecipes')} className="ui2-main-rows" data-testid="ui2-lib-recipes">
        {recipes.length === 0 && <BrowserRow depth={0} icon="feeds" name={t('noRecipes')} muted />}
        {recipes.map(x => {
          const c = recipeCounts(x)
          return (
            <BrowserRow key={x.id} depth={0} icon="feeds" name={x.name} testId={`ui2-lib-recipe-${x.id}`}
              meta={t('recipeMeta', { ops: t('opCount', { count: c.operations }), tools: t('toolCount', { count: c.tools }), when: new Date(x.savedAt).toLocaleDateString() })}
              actions={<>
                <Button kind="momentary" form="small" icon="plus" testId={`ui2-lib-apply-${x.id}`} label={t('applyRecipe')} hint={setup ? t('applyRecipeTip', { name: x.name, setup: setup.name }) : t('needSetup')} onPress={() => apply(x.id)}
                  availability={setup ? undefined : { ready: false, reason: 'ui2-home.libraries:needSetup' }} />
                <Button kind="momentary" form="icon" emphasis="ghost" icon="delete" testId={`ui2-lib-remove-${x.id}`} label={t('removeTip', { name: x.name })} onPress={() => { machiningRecipes.remove(x.id) }} />
              </>} />
          )
        })}
      </div>
    </>
  )
}

function RecoverBody({ t, close }: { t: Words; close(): void }) {
  const openId = useCamStore(s => s.project.id)
  const [found, setFound] = useState<readonly Recoverable[] | null>(null)
  const [recents, setRecents] = useState<readonly RecentProject[]>([])
  const discarding = useRef(false)
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void findRecoverable(jobLedger(), openId, async id => (await readDocumentAutosaveRecovery(id))?.revision)
      .then(rows => { if (live) setFound(rows) })
    const host = projectHost()
    if (host) void host.recentProjects().then(rows => { if (live) setRecents(rows) }).catch(() => {})
    return () => { live = false }
  }, [openId])
  const restore = (row: Recoverable) => {
    const path = recents.find(r => r.name === row.name && !r.missing)?.path
    close()
    void browseProject(path).catch((error: unknown) => {
      useCamStore.getState().addConsoleEvent({ source: 'project', severity: 'error', message: String(error) })
    })
  }
  const discardAll = async () => {
    if (discarding.current) return
    discarding.current = true
    try {
      const ok = await useCamStore.getState().requestConfirm({
        title: t('discardAllTitle'), body: t('discardAllBody'),
        confirmLabel: t('discardAll'), cancelLabel: t('cancel'), tone: 'danger',
      })
      if (!ok) return
      setNote(null)
      await discardDocumentAutosaveRecoveries(useCamStore.getState().project.id)
      setFound(await findRecoverable(jobLedger(), useCamStore.getState().project.id, async id => (await readDocumentAutosaveRecovery(id))?.revision))
    } catch (error) {
      setNote(t('discardAllFailed'))
      useCamStore.getState().addConsoleEvent({ source: 'project', severity: 'error', message: String(error) })
    } finally {
      discarding.current = false
    }
  }
  return (
    <>
      <p className="ui2-lib-intro">{t('recoverIntro')}</p>
      <div className="ui2-tabhome-actions">
        <Button kind="momentary" icon="delete" emphasis="danger" testId="ui2-lib-discard-all" label={t('discardAll')} onPress={() => { void discardAll() }} />
      </div>
      <Note text={note} />
      <div role="tree" aria-label={t('recoverAutosaves')} className="ui2-main-rows" data-testid="ui2-lib-recover">
        {found === null && <BrowserRow depth={0} icon="reset" name={t('looking')} muted />}
        {found?.length === 0 && <BrowserRow depth={0} icon="reset" name={t('noRecoveries')} muted />}
        {found?.map(row => {
          const known = recents.some(r => r.name === row.name && !r.missing)
          return (
            <BrowserRow key={row.projectId} depth={0} icon="reset" name={row.name} testId={`ui2-lib-recover-${row.projectId}`}
              meta={t('recoverMeta', { when: new Date(row.seenAt).toLocaleString() })}
              actions={<Button kind="momentary" form="small" icon="folder" testId={`ui2-lib-restore-${row.projectId}`} label={t('restore')}
                hint={known ? t('restoreTip', { name: row.name }) : t('openFileTip', { name: row.name })} onPress={() => restore(row)} />} />
          )
        })}
      </div>
    </>
  )
}

const WINDOWS: Readonly<Record<LibraryWindow, { title: 'blockLibrary' | 'projectTemplates' | 'machiningRecipes' | 'recoverAutosaves'; icon: 'block' | 'bed' | 'feeds' | 'reset' }>> = {
  blocks: { title: 'blockLibrary', icon: 'block' },
  templates: { title: 'projectTemplates', icon: 'bed' },
  recipes: { title: 'machiningRecipes', icon: 'feeds' },
  recover: { title: 'recoverAutosaves', icon: 'reset' },
}

/** The open library window (mounted once at the root of the New UI). */
export function LibraryWindows() {
  const t = useText('ui2-home.libraries')
  const shell = useText('ui2-settings-home.wo3304')
  const open = useLibraryWindow(s => s.open)
  const hide = useLibraryWindow(s => s.hide)
  if (open === null) return null
  const { title, icon } = WINDOWS[open]
  return (
    <Window open testId="ui2-lib-window" title={t(title)} icon={icon} closeLabel={shell('close')} onClose={hide}>
      <div className="ui2-tabhome ui2-lib" data-testid="ui2-lib-body" data-lib={open}>
        {open === 'blocks' && <BlockLibraryBody t={t} close={hide} />}
        {open === 'templates' && <TemplatesBody t={t} close={hide} />}
        {open === 'recipes' && <RecipesBody t={t} />}
        {open === 'recover' && <RecoverBody t={t} close={hide} />}
      </div>
    </Window>
  )
}
