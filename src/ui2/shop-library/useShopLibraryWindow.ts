// UI M3 lane C1: the Shop library window's view model: the list, the kind filter, the entry shown
// and every action the window takes. The window only draws what this returns.
import { useMemo, useState } from 'react'
import { useText } from '../../i18n'
import { saveFile } from '../../lib/saveFile'
import { workholdingFileName } from '../../lib/workholding/reuse'
import { useCamStore } from '../../store'
import { isKitKind, kitItemFor, writeMachineKit } from './kit'
import {
  addShopItemFromText, removeShopItem, renameShopItem, shopItemFile, shopItemsOfKind, useShopLibrary,
  SHOP_ITEM_KINDS, type ShopItem, type ShopItemKind,
} from './library'
import { addShopItemToProject, placeShopItem, projectCopyOf, projectWorkholdingRows, saveInstanceToShopLibrary } from './project'
import { itemBox, itemPieces, jointTravel } from './shape'
import { closeShopLibrary, selectShopItem, setShopFocus, useShopWindowState } from './windowState'

export type KindFocus = ShopItemKind | 'all'
export interface Said { readonly text: string; readonly tone: 'success' | 'error' }

export function useShopLibraryWindow() {
  const t = useText('ui2-shop-library.m3c1')
  const { open, selectedId, focus, place } = useShopWindowState()
  const { items } = useShopLibrary()
  const workholding = useCamStore(s => s.project.workholding)
  const machine = useCamStore(s => s.project.machine)
  const [said, setSaid] = useState<Said | null>(null)
  const [removing, setRemoving] = useState(false)

  const groups = SHOP_ITEM_KINDS
    .filter(k => focus === 'all' || focus === k)
    .map(kind => ({ kind, items: shopItemsOfKind(items, kind) }))
    .filter(g => g.items.length > 0)
  const kindsHeld = SHOP_ITEM_KINDS.filter(k => items.some(i => i.kind === k))
  const shown = groups.flatMap(g => g.items)
  const selected = shown.find(i => i.id === selectedId) ?? shown[0] ?? null
  const pieces = useMemo(() => (selected ? itemPieces(selected.file) : []), [selected])
  const box = useMemo(() => itemBox(pieces), [pieces])
  const travel = selected ? jointTravel(selected.file) : null
  const project = { workholding }
  const usedHere = selected ? projectCopyOf(project, selected) !== undefined : false
  const projectRows = projectWorkholdingRows(project)

  const say = (text: string, tone: Said['tone'] = 'success') => {
    setSaid({ text, tone })
    useCamStore.getState().addConsoleEvent({ severity: tone === 'error' ? 'error' : 'info', source: 'workholding', message: text })
  }

  return {
    isOpen: open,
    items,
    groups,
    kindsHeld,
    focus,
    setFocus: (k: KindFocus) => setShopFocus(k),
    /** M3 B8: opened from Vise or Clamps: the primary button places the pick there. */
    place,
    selected,
    pieces,
    box,
    travel,
    usedHere,
    projectRows,
    said,
    removing,
    machine,
    select: (item: ShopItem) => selectShopItem(item.id),
    close: closeShopLibrary,
    rename: (name: string) => { if (selected) renameShopItem(selected.id, name) },
    async importFile(file: File) {
      const added = addShopItemFromText(await file.text())
      if (!added) { say(t('saidUnreadable', { file: file.name }), 'error'); return }
      selectShopItem(added.id)
      say(t('saidImported', { name: added.name }))
    },
    async addToProject() {
      if (!selected) return
      if (place !== null && selected.kind === place.kind) {
        const placed = await placeShopItem(selected, place)
        if (placed) closeShopLibrary()
        return
      }
      const out = await addShopItemToProject(selected)
      if (out) say(selected.kind === 'clamp' ? t('saidAddedClamp', { name: selected.name }) : t('saidAdded', { name: selected.name }))
    },
    addToKit() {
      if (!selected || !isKitKind(selected)) return
      writeMachineKit(machine, [...(machine.kit ?? []), kitItemFor(selected)])
      say(t('saidKit', { name: selected.name, machine: machine.name }))
    },
    canKit: selected !== null && isKitKind(selected),
    exportSelected() {
      if (!selected) return
      const fileName = workholdingFileName(selected.name)
      void saveFile(fileName, JSON.stringify(shopItemFile(selected)), 'application/json')
      say(t('saidExported', { name: selected.name, file: fileName }))
    },
    async saveFromProject(instanceId: string) {
      const out = await saveInstanceToShopLibrary(instanceId)
      if (!out) return
      selectShopItem(out.item.id)
      say(t('saidSaved', { name: out.item.name }))
      for (const notice of out.notices) useCamStore.getState().addConsoleEvent({ severity: 'info', source: 'workholding', message: notice })
    },
    askRemove: () => setRemoving(true),
    keep: () => setRemoving(false),
    confirmRemove() {
      if (selected) removeShopItem(selected.id)
      setRemoving(false)
      selectShopItem(null)
    },
  }
}

export type ShopLibraryVm = ReturnType<typeof useShopLibraryWindow>
