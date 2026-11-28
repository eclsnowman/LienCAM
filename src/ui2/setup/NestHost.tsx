// WO-3294: the Nest window's replacement. It mounts once at the root like the hosted window, runs the
// same `useNestForm` (same part picks, same calculate and keep, same discard-on-dismiss), and shows
// nothing of its own except the prompt while parts are picked in the view. The form itself is drawn
// by the Nest card in Properties; Nest mode follows the window's open state.
// Design parts D5: Nest mode also takes 3D parts, each by its outline from above (nestParts3d.ts);
// keeping the nest makes sheet 1 the active setup's stock and links its placed 3D parts there;
// each further sheet gets its own setup on the same bed.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { Button, PromptBar } from '../../components/kit'
import { getVp, tx, useNestForm, type NestPartOutlines } from '../../components/modals/useNestForm'
import { defaultFixtureForStock } from '../../components/modals/useSetupForm'
import { useText } from '../../i18n'
import { useCamStore } from '../../store'
import type { ImportedGeometry, Project } from '../../types'
import { useWorkspaceRegistry } from '../registry'
import { nestBus, type NestForm } from './nestBus'
import {
  activeSetupOf, holdRotation, isNest3dRow, outlineInHold, setupsAfterNest, tallerThanSheet, type Nested3dPart,
} from '../../lib/project/nestParts3d'
import { nestAutoThickness } from './nestStock'
import { keepNestIdentity } from './keepNestIdentity'
import './setup.css'

type CachedOutline = { key: string; part: Nested3dPart | null }

/** The corners of a part's body in its own frame: from the view, or a model body's saved mesh. */
function bodyCorners(geo: ImportedGeometry): { positions: ArrayLike<number>; index: ArrayLike<number> | null } | null {
  const vp = getVp() as unknown as { collectLocalPositions?: (id: string) => Float32Array | null } | null
  const fromView = vp?.collectLocalPositions?.(geo.id)
  if (fromView && fromView.length >= 9) return { positions: fromView, index: null }
  const display = geo.modelBody?.display
  if (display && display.positions.length >= 9) return { positions: display.positions, index: display.indices.length ? display.indices : null }
  return null
}

function holdKey(project: Project, geo: ImportedGeometry): string {
  const setup = activeSetupOf(project)
  const link = setup?.partLinks?.find(l => l.partKind === 'geometry' && l.partId === geo.id)
  return JSON.stringify([geo.rotation, geo.boundingBox, geo.modelBody?.display?.positions.length ?? 0, link?.pose.rotation, link?.turn])
}

/** The 3D side of Nest mode: which rows it takes, their outlines (worked out once per pose). */
function useNest3d() {
  const workholding = useCamStore(s => s.project.workholding)
  const cache = useRef(new Map<string, CachedOutline>())

  const partOf = useCallback((geometryId: string): Nested3dPart | null => {
    const p = useCamStore.getState().project
    const geo = p.geometry.find(g => g.id === geometryId)
    if (!geo || !isNest3dRow(p, geo)) return null
    const key = holdKey(p, geo)
    const hit = cache.current.get(geometryId)
    if (hit && hit.key === key) return hit.part
    const corners = bodyCorners(geo)
    const hold = holdRotation(p, geo)
    const outline = corners ? outlineInHold(corners.positions, corners.index, hold) : null
    const part = outline && outline.loops.length > 0 ? { geometryId, name: geo.name, hold, outline } : null
    // A body the view has not drawn yet is tried again next time.
    if (corners) cache.current.set(geometryId, { key, part })
    return part
  }, [])

  const canNest = useCallback((geo: ImportedGeometry) => isNest3dRow({ workholding }, geo), [workholding])
  const outlines = useMemo<NestPartOutlines>(() => ({
    acceptEdit: keepNestIdentity,
    canNest,
    autoThickness: (geometry, top) => nestAutoThickness(geometry, partOf, top),
    outlineOf: id => partOf(id)?.outline.loops ?? null,
  }), [canNest, partOf])
  return { outlines, partOf }
}

// WO-3: while Nest is closed nothing of it runs. The form (and every project read it makes) mounts
// with the open window and goes with it; the form's own open transition starts from scratch on mount.
export function NestHost() {
  const isOpen = useCamStore(s => s.activeModal === 'new-nest')
  const registry = useWorkspaceRegistry()
  useEffect(() => {
    if (isOpen) registry.enterMode('nest')
    else if (registry.activeMode('setup')?.id === 'nest') registry.exitMode('setup')
  }, [isOpen, registry])
  return isOpen ? <OpenNestHost /> : null
}

function OpenNestHost() {
  const { outlines, partOf } = useNest3d()
  const form = useNestForm('nest-card', outlines)
  const { isOpen, isPickingParts, selectedPartIds } = form

  const parts3d = form.displayGeos.filter(g => outlines.canNest(g)).map(g => g.id)
  const included3d = parts3d.flatMap(id => (form.sources.some(s => s.geometryId === id) ? [partOf(id)] : [])).filter((p): p is Nested3dPart => p !== null)
  const taller = tallerThanSheet(included3d, form.thickness)

  const t = useText('ui2-setup.wo3294')
  const handleAccept = () => {
    const project = useCamStore.getState().project
    const setup = activeSetupOf(project)
    const nested = form.sources.flatMap(s => { const p = partOf(s.geometryId); return p ? [p] : [] })
    // Sheet 1 becomes the active setup's stock with its parts linked; each further sheet gets its
    // own setup on the same bed. No undo step of its own: the first Calculate's step covers it.
    const kept = setup ? setupsAfterNest(project, setup, form.sheetChain, nested, {
      newId: () => crypto.randomUUID(),
      sheetName: n => t('nestSheetSetup', { n }),
      fixtureFor: (setups, stockId) => defaultFixtureForStock({ ...project, setups: [...setups] }, stockId),
    }) : null
    if (kept) {
      useCamStore.setState(st => ({ project: { ...st.project, updatedAt: new Date().toISOString(),
        setups: kept.setups, ...(kept.beds ? { beds: kept.beds } : {}) } }))
    }
    form.handleAccept()
  }

  const published: NestForm = { ...form, handleAccept, parts3d: new Set(parts3d), tallerThanSheet: taller }
  useLayoutEffect(() => { nestBus.publish(published) })
  useEffect(() => () => nestBus.publish(null), [])

  if (!isOpen || !isPickingParts) return null
  return (
    <div className="ui2-setup-pickbar">
      <PromptBar
        testId="nest-part-pick-banner"
        prompt={`${tx('NestModal.Nest_membership_picker_active')} ${tx('NestModal.Click_parts_to_add_or_remove_them_selected_parts')} ${tx('NestModal.selected', { p1: selectedPartIds.length })}`}
        onCancel={form.cancelPartPicking}
        actions={<Button kind="momentary" emphasis="primary" label={tx('NestModal.Done')} testId="nest-part-pick-done" onPress={form.finishPartPicking} />}
      />
    </div>
  )
}
