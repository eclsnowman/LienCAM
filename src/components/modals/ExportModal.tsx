import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { Download, X } from './modalIcons'
import { useCamStore } from '../../store'
import { useDialogFocus } from '../../hooks/useDialogFocus'
import { ThemedListbox } from '../ui/ThemedListbox'
import {
  collectExportGroups, useExportCenter, EXPORT_MODAL_ID, MESH_QUALITY_CHOICES, type ExportRow, type MeshExportSize,
} from '../../lib/exportCenter'
import type { MeshExportQuality } from '../model3d/modelStlExport'
import { units } from '../../lib/units'
import { textFor, useText } from '../../i18n'
import './ExportModal.css'
import { ModalHost } from '../kit/surfaces/modalHost'

// WO-2448: the ONE Export window (Operator 2026-10-02: "keep our UI clean"). It
// lists only what this project has - no disabled rows, no helper text - and
// every Save routes to the writer that already exists for that kind.

const qualityText = textFor('export-quality.wo3351')

/** WO-3351: "1234 triangles, 61.8 KB" - the STL bytes; 3MF is zipped XML, so only its triangle count is exact. */
function sizeReadout(size: MeshExportSize, format: string): string {
  const triangles = qualityText('triangles', { amount: units.format('count', size.triangleCount, { withUnit: false }) })
  if (format !== 'stl') return triangles
  const kb = size.stlBytes / 1024
  const amount = (value: number) => units.format('none', value, { precision: 1, withUnit: false })
  return `${triangles}, ${kb < 1024 ? `${amount(kb)} KB` : `${amount(kb / 1024)} MB`}`
}

export function ExportModal() {
  const isOpen = useCamStore((s) => s.activeModal === EXPORT_MODAL_ID)
  const closeModal = useCamStore((s) => s.closeModal)
  // Re-collect when the project or the live stock changes while the window is open.
  useCamStore((s) => s.project)
  useExportCenter((s) => s.simulationStock)
  const pickedRowId = useExportCenter((s) => s.pickedRowId)
  const [formats, setFormats] = useState<Record<string, string>>({})
  const [qualities, setQualities] = useState<Record<string, MeshExportQuality>>({})
  // Design tree (11-01): the document's mesh tolerance is every row's quality until a row picks one
  const docQuality: MeshExportQuality = useCamStore((s) => s.project.designSettings?.meshTolerance) ?? 'standard'
  // WO-3351: measured sizes by `${row.id}|${quality}` (null when it could not be measured).
  const [sizes, setSizes] = useState<Record<string, MeshExportSize | null>>({})
  const pickedRef = useRef<HTMLButtonElement | null>(null)
  const dialogFocusRef = useDialogFocus<HTMLDivElement>()
  const t = useText('export-quality.wo3351')

  useEffect(() => {
    if (!isOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      event.stopImmediatePropagation()
      closeModal()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isOpen, closeModal])

  useEffect(() => {
    if (!isOpen || !pickedRef.current) return
    pickedRef.current.scrollIntoView?.({ block: 'nearest' })
    pickedRef.current.focus()
  }, [isOpen, pickedRowId])

  // A window opened afresh measures the model as it is now; a late answer from
  // an earlier opening is dropped.
  const [openedFor, setOpenedFor] = useState(isOpen)
  if (openedFor !== isOpen) {
    setOpenedFor(isOpen)
    if (!isOpen) setSizes({})
  }
  const generation = useRef(0)
  const measuring = useRef(new Set<string>())
  useEffect(() => {
    if (isOpen) return
    generation.current += 1
    measuring.current.clear()
  }, [isOpen])

  const groups = isOpen ? collectExportGroups() : []
  const meshChoice = useCallback((row: ExportRow) => {
    const format = formats[row.id] ?? row.formats[0].id
    return row.meshQuality?.formats.includes(format) ? { format, quality: qualities[row.id] ?? docQuality } : null
  }, [formats, qualities, docQuality])
  // The size each shown quality choice writes, measured once per row and quality.
  const wanted = useCallback((rows: ExportRow[]) => rows.flatMap((row) => {
    const choice = meshChoice(row)
    return choice ? [{ row, key: `${row.id}|${choice.quality}`, quality: choice.quality }] : []
  }), [meshChoice])
  const wantedKey = wanted(groups.flatMap((group) => group.rows)).map((w) => w.key).join(',')
  useEffect(() => {
    if (!wantedKey) return
    const asked = generation.current
    const settle = (key: string, value: MeshExportSize | null) => {
      if (generation.current === asked) setSizes((current) => ({ ...current, [key]: value }))
    }
    for (const { row, key, quality } of wanted(collectExportGroups().flatMap((group) => group.rows))) {
      if (measuring.current.has(key)) continue
      measuring.current.add(key)
      row.meshQuality!.size(quality).then((size) => settle(key, size), () => settle(key, null))
    }
  }, [wantedKey, wanted])

  if (!isOpen) return null

  const save = async (row: ExportRow, format: string) => {
    try {
      const choice = meshChoice(row)
      await (choice ? row.save(format, choice.quality) : row.save(format))
    } catch (error) {
      useCamStore.getState().addConsoleEvent({
        severity: 'warning', source: 'export',
        message: `Could not save ${row.name}: ${error instanceof Error ? error.message : String(error)}`,
      })
    }
  }

  return (
    <ModalHost>
    <div className="modal-backdrop" data-ui78-sanctioned=""
      onMouseDown={(e) => { if (e.target === e.currentTarget) closeModal() }}>
      <div className="modal-container export-modal" role="dialog" aria-modal="true" aria-labelledby="export-title"
        data-testid="export-modal" ref={dialogFocusRef}>
        <div className="modal-header">
          <Download size={14} className="modal-header-icon" />
          <span className="modal-title" id="export-title">Export</span>
          <button type="button" className="modal-close-btn" aria-label="Close" onClick={closeModal}><X size={14} /></button>
        </div>
        <div className="modal-body">
          {groups.map((group) => (
            <section key={group.id} data-testid={`export-group-${group.id}`} aria-label={group.label}>
              <div className="mform-section-header">{group.label}</div>
              {group.rows.map((row) => {
                const format = formats[row.id] ?? row.formats[0].id
                const picked = row.id === pickedRowId
                const line = (
                  <div key={row.id} className={`mform-row export-row${picked ? ' export-row-picked' : ''}`}
                    data-testid={`export-row-${row.id}`} aria-current={picked || undefined}>
                    <span className="mform-label export-row-name" data-tooltip={row.name}>{row.name}</span>
                    {row.formats.length > 1
                      ? <ThemedListbox className="export-row-format" value={format} ariaLabel={`${row.name} format`}
                          testId={`export-format-${row.id}`} options={row.formats.map((f) => ({ value: f.id, label: f.label }))}
                          onChange={(value) => setFormats((current) => ({ ...current, [row.id]: value }))} />
                      : <span className="export-row-format" />}
                    <button type="button" className="modal-btn modal-btn-ghost" data-testid={`export-save-${row.id}`}
                      ref={picked ? pickedRef : undefined} onClick={() => { void save(row, format) }}>Save</button>
                  </div>
                )
                const choice = meshChoice(row)
                if (!choice) return line
                const size = sizes[`${row.id}|${choice.quality}`]
                return (
                  <Fragment key={row.id}>
                    {line}
                    <div className="mform-row export-row" data-testid={`export-quality-row-${row.id}`}>
                      <span className="mform-label export-row-name">{t('quality')}</span>
                      <ThemedListbox className="export-row-format" value={choice.quality} ariaLabel={t('qualityFor', { name: row.name })}
                        testId={`export-quality-${row.id}`} options={MESH_QUALITY_CHOICES.map((q) => ({ value: q, label: t(q) }))}
                        onChange={(value) => setQualities((current) => ({ ...current, [row.id]: value as MeshExportQuality }))} />
                      <span className="mform-unit" data-testid={`export-size-${row.id}`}>
                        {size ? sizeReadout(size, choice.format) : size === null ? t('sizeUnknown') : t('measuring')}
                      </span>
                    </div>
                  </Fragment>
                )
              })}
            </section>
          ))}
        </div>
      </div>
    </div>
    </ModalHost>
  )
}
