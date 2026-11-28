// WO-3391 (W3-4) slice 4: the Post card's G-code fold and its Expand window, built from the kit.
// Only the view's chrome is new: the text shown is the session's own program (result.gcode, or the
// hand edit through the shared GcodeEditor), byte for byte what the Post window shows and writes.
import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { postDialogMessages } from './postMessages'
import { Button, ContextMenu, NumberField, Select, WarnSign, Window, type ContextMenuItem } from '../../components/kit'
import type { PostSession } from '../../components/modals/PostProcessModal'
import { GcodeEditor } from '../../components/gcode/GcodeEditor'
import { readerMarks, type GcodeLineMark } from '../../components/gcode/gcodeEditing'
import { isPartialResult } from '../toolpath/resultState'
import { reachShortfallMessage } from '../../components/cam/ReachShortfallNotice'
import { useText } from '../../i18n'
import type { Availability } from '../../commands/types'
import type { MessageKey } from '../../notices/types'

const reason = (key: string): Availability => ({ ready: false, reason: `setup-stock-tools-machine-post:PostProcessModal.${key}` as MessageKey })

/** The menu a right press on the G-code opens: copy it, open the full view, recompute. */
function gcodeMenu(s: PostSession, gcode: string, words: PostSession['words'], openFull?: () => void): ContextMenuItem[] {
  const items: ContextMenuItem[] = []
  if (gcode.length > 0) {
    items.push({ id: 'copy', testId: 'post-gcode-menu-copy', label: words('PostProcessModal.copy_all_g_code'), run: () => { void s.handleCopyGcode(gcode).catch(() => undefined) } })
    if (openFull) items.push({ id: 'open', testId: 'post-gcode-menu-open', label: words('PostProcessModal.open_full_preview'), run: openFull })
  }
  if (s.hasNoToolpathDiag) items.push({ id: 'recompute', testId: 'post-gcode-menu-recompute', band: 'recompute', label: words('PostProcessModal.recompute_all'), run: s.handleRecomputeAll })
  return items
}

/** The G-code fold's body: its header (lines, Expand, Edit), the per-setup file choice, the program
 *  (or what stands in for it) and the diagnostics. */
export function PostGcodeView({ s }: { s: PostSession }) {
  const words = s.words
  const ed = useText('gcode-editor')
  const partialText = useText('ui2-toolpath-post.wo3296')
  const partial = s.scope.setups.flatMap(setup => setup.operations.filter(op => op.enabled
    && (s.scope.selectedOpIds[setup.id] === undefined || s.scope.selectedOpIds[setup.id].includes(op.id))
    && isPartialResult(op)))
  const editing = s.previewEditing || s.handEdit !== null
  const result = s.result
  const files = s.separateFiles.map(f => f.filename)
  const fileIndex = s.previewFileIndex < files.length ? s.previewFileIndex : 0
  // WO-2651: the shared reader's verdict on an edited program, marked in the editor (never a refusal)
  const [marks, setMarks] = useState<GcodeLineMark[]>([])
  useEffect(() => {
    if (!editing) return
    const timer = setTimeout(() => setMarks(readerMarks(s.shownGcode, s.project.machine)), 250)
    return () => clearTimeout(timer)
  }, [editing, s.shownGcode, s.project.machine])
  const hasSelection = s.selectedOpCount > 0
  const lineCount = !hasSelection ? 0 : editing
    ? (s.shownGcode === '' ? 0 : s.shownGcode.replace(/\r?\n$/, '').split(/\r?\n/).length)
    : result?.meta?.lineCount ?? 0
  const hasGcode = hasSelection && !!result && result.gcode.length > 0
  // The owner 11-14: operation messages are said on the operation's card; the post names the ones it
  // refused or left out, once
  const opName = (id: string) => s.scope.setups.flatMap(setup => setup.operations).find(op => op.id === id)?.name
  const { shown: diags, blocked, leftOut, generating } = postDialogMessages(s.previewDiagnostics ?? result?.diagnostics ?? [], opName)
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)
  const openMenu = (event: ReactMouseEvent<HTMLElement>) => {
    if (!hasGcode && !s.hasNoToolpathDiag) return
    event.preventDefault()
    event.stopPropagation()
    setMenuAt({ x: event.clientX, y: event.clientY })
  }
  const expand = () => s.setFlyoutOpen(true)
  return (
    <div className="ui2-post-gcode" data-testid="post-gcode-view">
      <div className="ui2-post-gcode-head">
        <span className="ui2-post-hint">{words('PostProcessModal.lines', { value1: s.working.label, value2: lineCount.toLocaleString() })}</span>
        <Button kind="momentary" form="small" testId="post-gcode-expand" label={words('PostProcessModal.expand')}
          hint={words('PostProcessModal.expand_full_g_code_viewer')} availability={hasGcode ? undefined : reason('no_g_code_to_expand')} onPress={expand} />
        {!editing && hasGcode && (
          <Button kind="momentary" form="small" testId="post-preview-edit" label={ed('post.edit')} hint={ed('post.editTip')} onPress={() => s.setPreviewEditing(true)} />
        )}
      </div>
      {editing && hasGcode && s.handEditSummary && (s.editsStale ? (
        <div className="ui2-post-gcode-edits" data-testid="post-stale-edits" role="status">
          {/* P11-14 (owner 11-25): a sign, words on hover; the two buttons beside it are the fix */}
          <WarnSign testId="post-stale-edits-sign" text={ed('post.staleEdits', { summary: s.handEditSummary })} />
          <Button kind="momentary" form="small" testId="post-keep-edits" label={ed('post.keepEdits')} hint={ed('post.keepEditsTip')} onPress={s.keepHandEdit} />
          <Button kind="momentary" form="small" testId="post-repost" label={ed('post.repost')} hint={ed('post.repostTip')} onPress={() => { s.setHandEdit(null); s.setPreviewEditing(false) }} />
        </div>
      ) : (
        <div className="ui2-post-gcode-edits" data-testid="post-hand-edited">
          <span className="ui2-post-hint">{ed('post.handEdited', { summary: s.handEditSummary })}</span>
          <Button kind="momentary" form="small" testId="post-discard-edits" label={ed('post.discardEdits')} hint={ed('post.discardEditsTip')} onPress={() => { s.setHandEdit(null); s.setPreviewEditing(false) }} />
        </div>
      ))}
      {files.length > 0 && (
        <div className="ui2-post-inline ui2-post-gcode-file">
          <Select
            testId="post-preview-file-select"
            ariaLabel={words('PostProcessModal.preview_file')}
            value={String(fileIndex)}
            options={files.map((name, i) => ({ value: String(i), label: words('PostProcessModal.previewFileNumber', { index: i + 1, count: files.length, name }) }))}
            onChange={v => s.setPreviewFileIndex(Number(v))}
          />
        </div>
      )}
      {!hasGcode ? (
        <div className="ui2-post-gcode-text ui2-post-gcode-empty" data-testid="post-gcode-preview" onContextMenu={openMenu}>
          {!hasSelection
            ? words('PostProcessModal.no_operations_selected')
            : s.postableOpCount === 0
              ? words('PostProcessModal.no_enabled_operations_to_post_enable_and')
              : !result || result.ok === false
                ? words('PostProcessModal.no_output_see_diagnostics_below')
                : words('PostProcessModal.no_moves_emitted')}
        </div>
      ) : editing ? (
        <div className="gce-post-editor ui2-post-gcode-editor" onContextMenu={openMenu}>
          <GcodeEditor value={s.shownGcode} onChange={s.setHandEdit} marks={marks} testId="post-gcode-editor" />
        </div>
      ) : (
        <pre className="ui2-post-gcode-text" data-testid="post-gcode-preview" onContextMenu={openMenu}>{result.gcode}</pre>
      )}
      {menuAt && (
        <ContextMenu
          title={words('PostProcessModal.g_code_output')}
          items={gcodeMenu(s, s.shownGcode, words, hasGcode ? expand : undefined)}
          at={menuAt}
          onClose={() => setMenuAt(null)}
          testId="post-gcode-context-menu"
        />
      )}
      <div className="ui2-post-gcode-head">
        <span className="ui2-post-gcode-caption">{words('PostProcessModal.diagnostics')}</span>
        {s.hasNoToolpathDiag && (
          <Button kind="momentary" form="small" testId="post-recompute-all" label={words('PostProcessModal.recompute_all')}
            hint={words('PostProcessModal.recompute_every_enabled_operation_in_this_setup')} onPress={s.handleRecomputeAll} />
        )}
      </div>
      <ul className="ui2-post-diags" data-testid="post-diagnostics">
        {editing && marks.length > 0 && (
          <li data-level="warning" data-testid="post-edited-marks-diag">{words('PostProcessModal.edited_program_marked_lines', { value1: marks.length.toLocaleString() })}</li>
        )}
        {hasSelection && partial.map(op => (
          <li key={op.id} data-level="warning" data-testid="post-partial-result">
            {partialText('postPartial', { name: op.name, reason: reachShortfallMessage(op.reachShortfall!) })}
          </li>
        ))}
        {hasSelection && blocked.length > 0 && (
          <li data-level="error" data-testid="post-blocked-operations">{partialText('postBlocked', { names: blocked.join(', ') })}</li>
        )}
        {hasSelection && generating.length > 0 && (
          <li data-level="info" data-testid="post-generating-operations">{partialText('postGenerating', { names: generating.join(', ') })}</li>
        )}
        {hasSelection && leftOut.length > 0 && (
          <li data-level="warning" data-testid="post-left-out-operations">{partialText('postLeftOut', { names: leftOut.join(', ') })}</li>
        )}
        {!hasSelection ? (
          <li data-level="info" role="status">{words('PostProcessModal.no_operations_selected')}</li>
        ) : diags.length === 0 && (partial.length > 0 || blocked.length > 0 || leftOut.length > 0 || generating.length > 0) ? null : diags.length === 0 ? (
          editing
          ? <li data-level="ok">{words('PostProcessModal.no_diagnostics_generated_program')}</li>
          : <li data-level="ok" data-testid="post-diagnostics-clean" data-tooltip={words('PostProcessModal.no_diagnostics_program_assembled_cleanly')}>{words('PostProcessModal.clean')}</li>
        ) : diags.map((d, i) => (
          <li key={`${d.code}-${i}`} data-code={d.code} data-level={d.level}>{d.message}</li>
        ))}
      </ul>
    </div>
  )
}

/** The full G-code in a kit window: every line numbered, and Go to line. Escape and the close
 *  button close it through the one dialog stack. */
export function PostGcodeWindow({ s }: { s: PostSession }) {
  const words = s.words
  const gcode = s.shownGcode
  const lines = useMemo(() => gcode.replace(/\n$/, '').split('\n'), [gcode])
  const [goTo, setGoTo] = useState<number | null>(null)
  const [lit, setLit] = useState<number | null>(null)
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)
  const rows = useRef<(HTMLDivElement | null)[]>([])
  const close = () => s.setFlyoutOpen(false)
  const go = () => {
    if (goTo === null || goTo < 1 || goTo > lines.length) return
    rows.current[goTo - 1]?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    setLit(goTo)
  }
  return (
    <Window
      open
      size="full"
      testId="post-gcode-window"
      title={words('PostProcessModal.full_g_code_lines', { value1: s.working.label, value2: lines.length.toLocaleString() })}
      onClose={close}
      closeLabel={words('PostProcessModal.close')}
      headerExtra={(
        <span className="ui2-post-inline ui2-post-gcode-goto">
          <NumberField testId="post-gcode-goto" ariaLabel={words('PostProcessModal.go_to_line')} quantity="count" precision={0} optional
            min={1} max={lines.length} value={goTo} onChange={setGoTo} />
          <Button kind="momentary" form="small" testId="post-gcode-go" label={words('PostProcessModal.go')} hint={words('PostProcessModal.go_to_line')} onPress={go} />
        </span>
      )}
    >
      <div
        className="ui2-post-gcode-lines"
        data-testid="gcode-flyout-body"
        onContextMenu={event => {
          if (gcode.length === 0 && !s.hasNoToolpathDiag) return
          event.preventDefault()
          event.stopPropagation()
          setMenuAt({ x: event.clientX, y: event.clientY })
        }}
      >
        {lines.map((line, i) => (
          <div key={i} ref={el => { rows.current[i] = el }} className="ui2-post-gcode-line" data-lit={lit === i + 1 ? 'true' : undefined}>
            <span className="ui2-post-gcode-lineno">{i + 1}</span>
            <span className="ui2-post-gcode-linetext">{line === '' ? ' ' : line}</span>
          </div>
        ))}
      </div>
      {menuAt && (
        <ContextMenu
          title={words('PostProcessModal.g_code_output')}
          items={gcodeMenu(s, gcode, words)}
          at={menuAt}
          onClose={() => setMenuAt(null)}
          testId="post-gcode-context-menu"
        />
      )}
    </Window>
  )
}
