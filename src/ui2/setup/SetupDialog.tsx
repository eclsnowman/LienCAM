// WO-3294: the Setup host. It takes over the hosted Setup window (new and edit) and runs the same
// form logic, `useSetupForm`, that window runs. The form itself is drawn by the Work origin card
// in Properties (./SetupFormCard), which reaches it through `setupBus`. While a pick waits for a
// click in the viewport the host shows the prompt bar, as the window gives way to its banner.
import { useEffect, useLayoutEffect } from 'react'
import { Button, PromptBar } from '../../components/kit'
import { useSetupForm } from '../../components/modals/useSetupForm'
import { units } from '../../lib/units'
import { useCamStore } from '../../store'
import type { WindowRegistration } from '../registry'
import { setupBus } from './setupBus'
import { setupIntent } from './intent'
import './setup.css'

const AXES = ['x', 'y', 'z'] as const

const len = (v: number): string => units.formatLength(v, { withUnit: false, trim: true })

export function SetupDialog() {
  const form = useSetupForm('setup-form-card')
  const {
    words, isOpen, isEditMode, dialogFocusRef,
    isPickingStockCorner, isPickingVertex, isPickingBoreFace, isBorePickResolving, isChoosingBoreEnd, originMode,
  } = form
  void dialogFocusRef

  useLayoutEffect(() => { setupBus.publish(form) })
  useEffect(() => () => setupBus.publish(null), [])

  // M3 B8: the Work origin card edits the setup being worked on. Picking another setup (tree, strip)
  // while it is open for one moves it to that setup, so it never edits a setup the screen has left.
  useEffect(() => useCamStore.subscribe((s, prev) => {
    const id = s.project.activeSetupId
    if (id === null || id === prev.project.activeSetupId) return
    if (s.activeModal === 'edit-setup' && s.editingSetupId !== id) s.openEditSetup(id)
  }), [])

  // A-03: picking another object (a part, a stock, an operation, a folder) while the Work origin
  // editor is open closes it, so Properties shows what was picked; a pick the editor itself waits
  // for (a stock corner, a vertex, a bore) is its own and leaves it open.
  useEffect(() => useCamStore.subscribe((s, prev) => {
    if (s.activeModal !== 'edit-setup' || prev.activeModal !== 'edit-setup') return
    const v = s.viewer, w = prev.viewer
    const picked = (v.selectedGeometryId !== w.selectedGeometryId && v.selectedGeometryId !== null)
      || (v.selectedStockId !== w.selectedStockId && v.selectedStockId !== null)
      || (v.selectedNestId !== w.selectedNestId && v.selectedNestId !== null)
      || (v.selectedFolderId !== w.selectedFolderId && v.selectedFolderId !== null)
      || (v.selectedLayerId !== w.selectedLayerId && v.selectedLayerId !== null)
      || (s.project.activeOperationId !== prev.project.activeOperationId && s.project.activeOperationId !== null)
    if (!picked) return
    const form = setupBus.get()
    if (form === null || form.isPickingStockCorner || form.isPickingVertex || form.isPickingBoreFace) return
    form.handleClose()
  }), [])

  // Setup > Flip side opens a new setup as the second side of the active one; the form's own open
  // effect has already reset it by the time this runs.
  const applySecondSide = form.applySecondSide
  useEffect(() => {
    if (!isOpen || isEditMode) return
    const flipOf = setupIntent.take()
    if (flipOf !== null) applySecondSide(flipOf, 'x')
  }, [isOpen, isEditMode, applySecondSide])

  if (!isOpen) return null

  if (isPickingStockCorner) {
    return <PickBar testId="setup-stock-corner-pick-banner" prompt={words('SetupModal.click_the_stock_at_the_origin_point')} onCancel={form.handleCancelStockCornerPick} />
  }
  if (isPickingVertex) {
    return <PickBar testId="setup-vertex-pick-banner" prompt={words('SetupModal.click_any_vertex_on_the_3d_model')} onCancel={form.handleCancelVertexPick} />
  }
  if (isPickingBoreFace) {
    const prompt = isBorePickResolving
      ? words('SetupModal.reading_the_picked_face_hold_on')
      : isChoosingBoreEnd ? words('SetupModal.choose_top_or_bottom_in_the_workspace') : words('SetupModal.click_a_circular_edge_for_its_center')
    return <PickBar testId="setup-bore-pick-banner" prompt={prompt} onCancel={form.handleCancelBorePick} />
  }
  if (originMode === 'gizmo') {
    return (
      <PickBar
        testId="setup-gizmo-banner" prompt={`${words('SetupModal.drag_the')}${words('SetupModal.gold_sphere')}${words('SetupModal.in_the_viewport_to_reposition_the_wcs')}`}
        done={{ label: words('SetupModal.exit_gizmo'), onPress: () => form.setOriginMode('manual') }}
        readout={AXES.map(a => `${a.toUpperCase()} ${len(form.origin[a])}`).join('  ')}
      />
    )
  }

  return null
}

function PickBar(p: { testId: string; prompt: string; onCancel?: () => void; done?: { label: string; onPress(): void }; readout?: string }) {
  return (
    <div className="ui2-setup-pickbar">
      <PromptBar
        testId={p.testId} prompt={p.readout ? `${p.prompt}  ${p.readout}` : p.prompt} onCancel={p.onCancel}
        actions={p.done ? <Button kind="momentary" emphasis="primary" label={p.done.label} testId="setup-gizmo-done" onPress={p.done.onPress} /> : undefined}
      />
    </div>
  )
}

export const setupWindows: readonly WindowRegistration[] = [
  { id: 'setup-card', Component: SetupDialog, replaces: 'setup' },
]
