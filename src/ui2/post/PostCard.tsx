// Post content built from the kit, using the shared posting session. Owner 2026-11-10 F28:
// the host moves this content as a unit into a modal; settings and posting options stay here.
import { useState } from 'react'
import { PERSISTED_USER_DATA_REGISTRY, registeredBrowserStateStorage } from '../../store/persistedKeys'
import type { SectionProps } from '../../components/kit/types'
import { Button, FieldHelp, Notes, Pill, PropRow, Section, Segmented, Select, SlotFill, TextField, Toggle } from '../../components/kit'
import { NumberField } from '../../components/kit/inputs/NumberField'
import {
  BindPostActions, splitLines,
  type PostActions, type PostEmbed, type PostSession, type ToolNumberRow,
} from '../../components/modals/PostProcessModal'
import { PostGcodeView, PostGcodeWindow } from './PostGcode'
import { openHelpTopic } from '../../help/helpOpen'
import { useText } from '../../i18n'
import { WarnSign } from '../../components/kit/inputs/WarnSign'
import type { ThemedListboxItems } from '../../components/ui/ThemedListbox'
import { isPostToolNumber, type ProgramEndMode } from '../../lib/post'
import { operatorDownloadFilename } from '../../lib/post/downloadExtension'
import type { Availability } from '../../commands/types'
import type { MessageKey, MessageParams } from '../../notices/types'
import type { Tool, Units } from '../../types'

/** The custom tool-change field's example: G-code, the same in every language (the Post window shows
 *  the same one). */
const TOOL_CHANGE_EXAMPLE = 'M6 T{tool}'

/** The element id of the Post content's slot (PostCardSlot). */
export const POST_CARD_SLOT_ID = 'ui2-post-card-slot'

const POST = 'setup-stock-tools-machine-post'
const unavailable = (key: string, params?: MessageParams): Availability =>
  ({ ready: false, reason: `${POST}:PostProcessModal.${key}` as MessageKey, ...(params === undefined ? {} : { params }) })

/** The window's grouped post list as one flat list (the kit Select has no groups; the pill says built in or saved). */
function flatOptions(items: ThemedListboxItems): { value: string; label: string }[] {
  return items.flatMap(item => 'options' in item ? item.options : [item]).map(o => ({ value: o.value, label: o.label }))
}

/** Owner 2026-11-10: remember disclosures across window opens and application reloads. */
function PostSection({ testId, defaultOpen = false, ...props }: SectionProps) {
  const key = `${PERSISTED_USER_DATA_REGISTRY.ui2PostSections.key}${testId}`
  const [open, setOpen] = useState(() => {
    try {
      const saved = registeredBrowserStateStorage()?.getItem(key)
      return saved == null ? defaultOpen : saved === 'true'
    } catch { return defaultOpen }
  })
  return <Section {...props} testId={testId} open={open} onToggle={next => {
    setOpen(next)
    try { registeredBrowserStateStorage()?.setItem(key, String(next)) } catch { /* Keep the session usable without storage. */ }
  }} />
}

export function PostCard({ embed, s }: { embed: PostEmbed; s: PostSession }) {
  const postActions: PostActions = {
    exportGcode: () => void s.handleExport(),
    sendToControl: () => void s.handleSendToControl(),
    setupSheet: s.handleDownloadSetupSheet,
    importPost: () => s.importInputRef.current?.click(),
    sharePost: s.handleSharePost,
    savePostAs: s.handleSavePostAs,
  }
  return (
    <>
      {s.seededOpen && <BindPostActions embed={embed} actions={postActions} />}
      <SlotFill slotId={POST_CARD_SLOT_ID}>
        <div className="post-card ui2-post-kit" data-testid="post-card">
          <div className="ui2-post-tabs" role="tablist" onKeyDown={event => {
            const tabs = ['properties', 'preview', 'about'] as const
            const index = tabs.indexOf(s.tab)
            const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length
              : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length
                : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : null
            if (next === null) return
            event.preventDefault()
            s.setTab(tabs[next])
            event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus()
          }}>
            {(['properties', 'preview', 'about'] as const).map(tab => (
              <button key={tab} type="button" role="tab" id={`post-tab-${tab}`} aria-selected={s.tab === tab}
                aria-controls="post-tab-panel" tabIndex={s.tab === tab ? 0 : -1} onClick={() => s.setTab(tab)}>
                {s.words(`PostProcessModal.${tab === 'about' ? 'about_this_post' : tab}`)}
              </button>
            ))}
          </div>
          <div className="ui2-post-content-layout" data-tab={s.tab} id="post-tab-panel" role="tabpanel" aria-labelledby={`post-tab-${s.tab}`}>
            <div className="ui2-post-content-scroll ui2-post-settings" hidden={s.tab !== 'properties'}>
              {s.project.setups.length === 0
                ? <PostSection caption={`${s.words('PostProcessModal.post')} & ${s.words('PostProcessModal.output_scope').toLocaleLowerCase()}`} defaultOpen testId="post-scope">
                    <PostChoice s={s} />
                    <p className="ui2-post-hint" data-tooltip={s.words('PostProcessModal.no_cam_setup_is_available_for_g')}>{s.words('PostProcessModal.no_setup')}</p>
                  </PostSection>
                : <PostSettings s={s} />}
            </div>
            <div className="ui2-post-content-scroll ui2-post-outputs" hidden={s.tab === 'about'}>
              {s.postActionNotice && (
                <div
                  className={`post-action-notice post-action-notice-${s.postActionNotice.kind}`}
                  data-testid="post-action-notice"
                  role={s.postActionNotice.kind === 'error' ? 'alert' : 'status'}
                >{s.postActionNotice.message}</div>
              )}
              {/* Owner 2026-11-10: settings on the left, posted output on the right. */}
              <details className="post-gcode-section" data-testid="post-view" open>
                <summary data-testid="post-view-toggle"><span className="post-gcode-chevron" aria-hidden="true" />{s.uiWords('postView')}</summary>
                <PostGcodeView s={s} />
              </details>
            </div>
            {s.tab === 'about' && <div className="ui2-post-content-scroll ui2-post-about"><AboutPost s={s} /></div>}
          </div>
          <PostFilenames s={s} />
          <PostFooter s={s} />
        </div>
      </SlotFill>
      {s.flyoutOpen && <PostGcodeWindow s={s} />}
    </>
  )
}

/** The post: the format choice, whether it is built in, and an import that failed. */
function PostChoice({ s }: { s: PostSession }) {
  const w = s.words
  const options = flatOptions(s.postDefinitionOptions)
  const known = options.some(o => o.value === s.selectedId)
  return (
    <>
      <PropRow label={w('PostProcessModal.post')} testId="post-definition-row">
        <span className="ui2-post-inline">
          <Select
            testId="post-definition-select"
            ariaLabel={w('PostProcessModal.post_definition')}
            value={s.selectedId}
            options={known ? options : [{ value: s.selectedId, label: w('PostProcessModal.post_definition') }, ...options]}
            onChange={s.onSelectPost}
          />
          <Pill
            testId="post-definition-kind"
            tone={s.isBuiltinSelected ? 'neutral' : 'accent'}
            label={s.isBuiltinSelected ? w('PostProcessModal.builtIn') : w('PostProcessModal.customBadge')}
          />
          {/* P11-14 (owner 11-25): a post that would not import is a sign after its definition, words on hover */}
          {s.importError && <WarnSign tone="error" testId="post-import-error" text={w('PostProcessModal.import_failed', { value1: s.importError })} />}
        </span>
      </PropRow>
    </>
  )
}

function PostSettings({ s }: { s: PostSession }) {
  const w = s.words
  const helpWords = useText('ui2-panels.m3b4')
  const { working, patch } = s
  const length = (testId: string, label: string, value: number | null, set: (v: number | null) => void, optional = false) => (
    <NumberField testId={testId} ariaLabel={label} quantity="length" value={value} optional={optional} onChange={set} />
  )
  return (
    <>
      <PostSection caption={`${w('PostProcessModal.post')} & ${w('PostProcessModal.output_scope').toLocaleLowerCase()}`} summary={s.headerScope} defaultOpen testId="post-scope">
        <PostChoice s={s} />
        <ScopeAll s={s} />
        <PostScope s={s} />
        {/* short labels that never wrap, the detail in the hover tip */}
        <PropRow label={w('PostProcessModal.output')} testId="post-output-row" stacked>
          <Segmented<'combined' | 'separate'>
            ariaLabel={w('PostProcessModal.output')}
            value={s.outputMode}
            options={[
              { value: 'combined', label: s.uiWords('outputOneFile'), hint: s.uiWords('outputOneFileTip'), testId: 'post-output-combined' },
              { value: 'separate', label: s.uiWords('outputPerSetup'), hint: s.uiWords('outputPerSetupTip'), testId: 'post-output-separate' },
            ]}
            onChange={s.setOutputMode}
          />
        </PropRow>
        {s.outputMode === 'combined' && (
          <Toggle
            testId="post-pause-between-setups"
            ariaLabel={w('PostProcessModal.pause_between_setups_m0')}
            label={w('PostProcessModal.pause_between_setups_m0')}
            on={s.pauseBetweenSetups}
            onChange={s.setPauseBetweenSetups}
          />
        )}
        <div className="ui2-post-inline" data-testid="post-accessories">
        <Toggle testId="post-no-spindle" ariaLabel={w('PostProcessModal.no_spindle')} label={w('PostProcessModal.no_spindle')}
          on={s.noSpindle} onChange={s.setNoSpindle} />
        <Toggle testId="post-no-coolant" ariaLabel={w('PostProcessModal.no_coolant')} label={w('PostProcessModal.no_coolant')}
          on={s.noCoolant} onChange={s.setNoCoolant} />
        </div>
        <div className="ui2-post-context" data-testid="post-include-context-row">
          <span className="ui2-post-inline">
          <Toggle
            testId="post-include-context"
            ariaLabel={w('PostProcessModal.include_liencam_context')}
            label={w('PostProcessModal.include_liencam_context')}
            on={s.includeContext}
            availability={s.contextReady ? undefined : unavailable('the_post_is_not_certified_for_liencam', { value1: working.label })}
            onChange={s.setContextChoice}
          />
          {/* WO-413: Help opens over the card and comes back here with the choice intact */}
          <FieldHelp
            testId="post-include-context-help"
            text={s.contextHint}
            label={helpWords('helpFor', { field: w('PostProcessModal.include_liencam_context') })}
            onPress={() => openHelpTopic('post-include-context')}
          />
          </span>
        </div>
      </PostSection>

      <PostSection caption={w('PostProcessModal.output_format')} summary={s.formatSummary} defaultOpen={false} testId="disclosure-output-format">
        <PropRow label={w('PostProcessModal.export_units')} testId="post-export-units">
          <span className="ui2-post-inline">
            <Segmented<Units>
              ariaLabel={w('PostProcessModal.export_units')}
              value={s.exportUnitsOverride}
              options={[
                { value: 'mm', label: w('PostProcessModal.mm'), testId: 'post-export-units-mm' },
                { value: 'inch', label: w('PostProcessModal.in'), testId: 'post-export-units-inch' },
              ]}
              onChange={s.setExportUnitsOverride}
            />
            <span className="ui2-post-code">{s.exportUnitsOverride === 'inch' ? 'G20' : 'G21'}</span>
          </span>
        </PropRow>
        <div className="ui2-post-field-pair">
          <PropRow label={w('PostProcessModal.xyz_decimals')}>
            <NumberField testId="post-xyz-decimals" ariaLabel={w('PostProcessModal.xyz_decimals')} quantity="count" precision={0} min={0} max={6}
              value={working.format.xyzDecimals} onChange={v => { if (v !== null) patch(d => { d.format.xyzDecimals = v }) }} />
          </PropRow>
          <PropRow label={w('PostProcessModal.feed_decimals')}>
            <NumberField testId="post-feed-decimals" ariaLabel={w('PostProcessModal.feed_decimals')} quantity="count" precision={0} min={0} max={4}
              value={working.format.feedDecimals} onChange={v => { if (v !== null) patch(d => { d.format.feedDecimals = v }) }} />
          </PropRow>
        </div>
        <Toggle testId="post-line-numbers" ariaLabel={w('PostProcessModal.line_sequence_numbers')} label={w('PostProcessModal.line_sequence_numbers')}
          on={working.format.lineNumbers} onChange={v => patch(d => { d.format.lineNumbers = v })} />
        {working.format.lineNumbers && (
          <PropRow label={w('PostProcessModal.increment')}>
            <NumberField testId="post-line-number-step" ariaLabel={w('PostProcessModal.increment')} quantity="count" precision={0} min={1} max={1000}
              value={working.format.lineNumberStep || 5} onChange={v => { if (v !== null) patch(d => { d.format.lineNumberStep = v }) }} />
          </PropRow>
        )}
      </PostSection>

      <PostSection caption={w('PostProcessModal.arcs')} summary={s.arcsSummary} defaultOpen={false} testId="disclosure-arcs">
        <Toggle testId="post-emit-arcs" ariaLabel={w('PostProcessModal.emit_arcs_g2_g3')} label={w('PostProcessModal.emit_arcs_g2_g3')}
          on={working.capabilities.arcs} onChange={v => patch(d => { d.capabilities.arcs = v })} />
        {working.capabilities.arcs && (
          <>
            <PropRow label={w('PostProcessModal.arc_center_mode')}>
              <Segmented
                testId="post-arc-center-mode"
                ariaLabel={w('PostProcessModal.arc_center_mode')}
                value={working.capabilities.arcCenterMode}
                options={[{ value: 'ijk', label: 'IJK' }, { value: 'r', label: 'R' }]}
                onChange={v => patch(d => { d.capabilities.arcCenterMode = v })}
              />
            </PropRow>
            <div className="ui2-post-field-pair">
              <PropRow label={w('PostProcessModal.min_arc_radius')}>
                {length('post-min-arc-radius', w('PostProcessModal.min_arc_radius'), working.capabilities.minArcRadius,
                  v => { if (v !== null) patch(d => { d.capabilities.minArcRadius = clamp(v, 0, 100) }) })}
              </PropRow>
              <PropRow label={w('PostProcessModal.max_arc_radius')}>
                {length('post-max-arc-radius', w('PostProcessModal.max_arc_radius'), working.capabilities.maxArcRadius ?? 1e4,
                  v => { if (v !== null) patch(d => { d.capabilities.maxArcRadius = clamp(v, 0, 1e6) }) })}
              </PropRow>
              <PropRow label={w('PostProcessModal.min_sweep_angle')}>
                <NumberField testId="post-min-sweep" ariaLabel={w('PostProcessModal.min_sweep_angle')} quantity="angle" min={0} max={180} step={0.5}
                  value={working.capabilities.minSweepDeg ?? 2} onChange={v => { if (v !== null) patch(d => { d.capabilities.minSweepDeg = clamp(v, 0, 180) }) }} />
              </PropRow>
              <PropRow label={w('PostProcessModal.arc_tolerance')}>
                {length('post-arc-tolerance', w('PostProcessModal.arc_tolerance'), working.options.arcTolerance ?? 0.05,
                  v => { if (v !== null) patch(d => { d.options.arcTolerance = clamp(v, 0.001, 1) }) })}
              </PropRow>
            </div>
          </>
        )}
      </PostSection>

      <PostSection caption={`${w('PostProcessModal.work_offsets')} & ${w('PostProcessModal.tool_change').toLocaleLowerCase()}`} summary={s.workOffsetsSummary} defaultOpen={false} testId="disclosure-work-offsets">
        {/* a long label: it sits above its value so it reads in full */}
        <PropRow label={w('PostProcessModal.fixture_offset_from_wcs')} stacked>
          <span className="ui2-post-value" data-testid="post-wcs-label">{s.wcsLabel}</span>
        </PropRow>
        <Toggle testId="post-write-offsets" ariaLabel={w('PostProcessModal.write_offsets_via_g10_l2')} label={w('PostProcessModal.write_offsets_via_g10_l2')}
          on={working.options.writeWorkOffsets} onChange={v => patch(d => { d.options.writeWorkOffsets = v })} />
        {s.toolNumberRows.length > 0 && <ToolNumbers rows={s.toolNumberRows} onSet={s.setPostToolNumber} words={w} />}
        <PropRow label={w('PostProcessModal.tool_change_mode')} testId="post-tool-change">
          <Select
            testId="post-tool-change-mode"
            ariaLabel={w('PostProcessModal.tool_change_mode')}
            value={s.toolChangeMode}
            options={(['m6', 'pause', 'macro', 'none'] as const).map(m => ({ value: m, label: toolChangeLabel(s, m) }))}
            onChange={v => patch(d => { d.capabilities.toolChange = v })}
          />
        </PropRow>
        {s.toolChangeMode === 'macro' && (
          <Notes testId="post-tool-change-macro" label={w('PostProcessModal.custom_g_code')} placeholder={TOOL_CHANGE_EXAMPLE}
            value={working.options.toolChangeMacro ?? ''} onChange={v => patch(d => { d.options.toolChangeMacro = v })} />
        )}

        <PropRow label={w('PostProcessModal.spindle_settle_dwell')} testId="post-spindle">
          <span className="ui2-post-inline">
            <NumberField testId="post-dwell" ariaLabel={w('PostProcessModal.spindle_settle_dwell')} quantity="none" precision={0} min={0} max={600000}
              value={Number(working.options.dwellMs ?? 0)} onChange={v => { if (v !== null) patch(d => { d.options.dwellMs = clamp(Math.round(v), 0, 600000) }) }} />
            <span className="ui2-post-unit">{s.dwellUnit}</span>
          </span>
        </PropRow>

      </PostSection>

      <PostSection caption={w('PostProcessModal.program_framing')} summary={s.framingSummary} testId="disclosure-program-framing">
        <PropRow label={w('PostProcessModal.end_behavior')} testId="post-program-end">
          <Select<ProgramEndMode>
            testId="post-program-end-mode"
            ariaLabel={w('PostProcessModal.end_behavior')}
            value={s.endMode}
            options={(['safe_z_only', 'machine_coords', 'home', 'custom'] as const).map(m => ({ value: m, label: endLabel(s, m) }))}
            onChange={v => patch(d => { d.options.programEndMode = v })}
          />
        </PropRow>
        {s.endMode === 'machine_coords' && (
          <PropRow label={w('PostProcessModal.machine_x_y_z')}>
            <span className="ui2-post-inline">
              {length('post-end-machine-x', w('PostProcessModal.x'), numOrNull(working.options.programEndMachineX), v => patch(d => { d.options.programEndMachineX = v ?? undefined }), true)}
              {length('post-end-machine-y', w('PostProcessModal.y'), numOrNull(working.options.programEndMachineY), v => patch(d => { d.options.programEndMachineY = v ?? undefined }), true)}
              {length('post-end-machine-z', w('PostProcessModal.z'), numOrNull(working.options.programEndMachineZ), v => patch(d => { d.options.programEndMachineZ = v ?? undefined }), true)}
            </span>
          </PropRow>
        )}
        {s.endMode === 'home' && (
          <PropRow label={w('PostProcessModal.home_command')}>
            <TextField testId="post-home-command" ariaLabel={w('PostProcessModal.home_command')} mono placeholder="G28"
              value={String(working.options.homeCommand ?? '')} onChange={v => patch(d => { d.options.homeCommand = v })} />
          </PropRow>
        )}
        {s.endMode === 'custom' && (
          <Notes testId="post-program-end-custom" label={w('PostProcessModal.end_g_code')} placeholder={'M5\nG53 G0 Z0\nM30'}
            value={working.options.programEndCustom ?? ''} onChange={v => patch(d => { d.options.programEndCustom = v })} />
        )}
        <div className="ui2-post-field-pair">
          <Notes testId="post-preamble" label={w('PostProcessModal.preamble')}
            value={working.framing.programStart.join('\n')} onChange={v => patch(d => { d.framing.programStart = splitLines(v) })} />
          <Notes testId="post-postamble" label={w('PostProcessModal.postamble')}
            value={working.framing.programEnd.join('\n')} onChange={v => patch(d => { d.framing.programEnd = splitLines(v) })} />
        </div>
      </PostSection>

      <PostSection caption={w('PostProcessModal.comments')} testId="post-comments">
        <Toggle testId="post-section-comments" ariaLabel={w('PostProcessModal.section_comments')} label={w('PostProcessModal.section_comments')}
          on={working.framing.sectionComment} onChange={v => patch(d => { d.framing.sectionComment = v })} />
        <PropRow label={w('PostProcessModal.comment_style')}>
          <span className="ui2-post-value">
            {working.capabilities.comment === 'paren' ? w('PostProcessModal.parenComment') : w('PostProcessModal.semicolonComment')}
          </span>
        </PropRow>
      </PostSection>

      <PostSection caption={w('PostProcessModal.about_this_post')} testId="disclosure-post-about">
        <AboutPost s={s} />
      </PostSection>
    </>
  )
}

/** All operations: on, off, or some (the box draws a dash). */
function ScopeAll({ s }: { s: PostSession }) {
  return (
    <span className="ui2-post-scope-all" data-state={s.allOperations ? 'checked' : s.someOperations ? 'mixed' : 'unchecked'}>
      <Toggle
        testId="post-scope-all"
        ariaLabel={s.words('PostProcessModal.all_operations')}
        label={s.words('PostProcessModal.all_operations')}
        on={s.allOperations}
        mixed={s.someOperations}
        onChange={on => {
          s.setCheckedSetups(new Set(on ? s.project.setups.map(setup => setup.id) : []))
          if (on) s.setCheckedOps(Object.fromEntries(
            Object.entries(s.enabledOpsBySetup).map(([id, ops]) => [id, new Set(ops.map(op => op.id))]),
          ))
        }}
      />
    </span>
  )
}

/** Which setups and operations go out: a setup's box takes all its operations, its chevron shows them.
 *  A setup whose work offset clashes with another says so on its row (export refuses it). */
function PostScope({ s }: { s: PostSession }) {
  const w = s.words
  const toggleSetup = (id: string, on: boolean) => s.setCheckedSetups(prev => {
    const next = new Set(prev)
    if (on) next.add(id)
    else next.delete(id)
    return next
  })
  const toggleOp = (setupId: string, opId: string, on: boolean) => s.setCheckedOps(prev => {
    const next = { ...prev }
    const set = new Set(next[setupId] ?? [])
    if (on) set.add(opId)
    else set.delete(opId)
    next[setupId] = set
    return next
  })
  const toggleExpand = (id: string) => s.setExpandedSetups(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  return (
    <div className="ui2-post-scope" role="group" aria-label={w('PostProcessModal.output_scope')} data-testid="post-scope-tree">
      {s.project.setups.map(setup => {
        const ops = s.enabledOpsBySetup[setup.id] ?? []
        const open = s.expandedSetups.has(setup.id)
        const on = s.checkedSetups.has(setup.id)
        const wcs = s.resolvedWcsLabel[setup.id] ?? setup.wcs.label
        const conflict = s.conflictPartner[setup.id]
        const chevron = open ? w('PostProcessModal.collapse') : w('PostProcessModal.expand_operations')
        return (
          <div key={setup.id} className="ui2-post-scope-setup" data-testid={`post-scope-setup-${setup.id}`} data-conflict={conflict ? 'true' : undefined}>
            <div className="ui2-post-scope-row">
              <Button kind="momentary" form="icon" emphasis="ghost" icon={open ? 'down' : 'right'} label={chevron} hint={chevron}
                testId={`post-scope-expand-${setup.id}`} onPress={() => toggleExpand(setup.id)} />
              <Toggle testId={`post-scope-setup-toggle-${setup.id}`} ariaLabel={setup.name} label={setup.name} on={on} onChange={v => toggleSetup(setup.id, v)} />
              <span className="ui2-post-code">{wcs}</span>
              {/* Owner 11-25: a sign at the offset, its words on hover (no sentence under the row) */}
              {conflict && <WarnSign className="ui2-post-scope-note" text={w('PostProcessModal.conflicts_with', { value1: wcs, value2: conflict })} />}
            </div>
            {open && (
              <div className="ui2-post-scope-ops">
                {ops.length === 0
                  ? <p className="ui2-post-hint">{w('PostProcessModal.no_enabled_operations')}</p>
                  : ops.map(op => (
                    <Toggle
                      key={op.id}
                      testId={`post-scope-op-${op.id}`}
                      ariaLabel={op.name}
                      label={op.name}
                      on={on && !!s.checkedOps[setup.id]?.has(op.id)}
                      availability={on ? undefined : { ready: false, reason: 'ui2-toolpath-post.wo3296:scopeOpNeedsSetup', params: { name: setup.name } }}
                      onChange={v => toggleOp(setup.id, op.id, v)}
                    />
                  ))}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

/** The program's tool numbers: what each tool posts as, and which tools share a number. */
function ToolNumbers({ rows, onSet, words }: {
  rows: ToolNumberRow[]
  onSet: (tool: Tool, n: number | null) => void
  words: PostSession['words']
}) {
  // Owner 11-25: the shared fields carry the outline, the sign and the hover; the Diagnostics list
  // holds the details. No sentence above the rows repeats them.
  return (
    <PostSection caption={words('PostProcessModal.toolNumbersHeader')} defaultOpen testId="post-tool-numbers">
      {rows.map(({ tool, postsAs, sharesWith }) => {
        const library = tool.toolNumber === undefined
          ? words('PostProcessModal.toolNumberNoneInLibrary')
          : words('PostProcessModal.toolNumberInLibrary', { number: String(tool.toolNumber) })
        return (
          <PropRow key={tool.id} label={tool.name} testId={`post-tool-number-row-${tool.id}`}>
            <span className="ui2-post-lines">
              <NumberField
                testId={`post-tool-number-${tool.id}`}
                ariaLabel={words('PostProcessModal.toolNumberFieldLabel', { name: tool.name })}
                quantity="count" precision={0} optional
                value={postsAs ?? null}
                onChange={n => { if (n === null) onSet(tool, null); else if (isPostToolNumber(n)) onSet(tool, n) }}
                // P11-10: a shared number is a field warning: the outline plus a sign in the field, its words on hover
                warning={sharesWith.length > 0
                  ? words('PostProcessModal.toolNumberSharesWith', { number: String(postsAs), names: sharesWith.map(name => `"${name}"`).join(', '), library })
                  : undefined}
              />
              {sharesWith.length === 0 && <span className="ui2-post-hint">{words('PostProcessModal.toolNumberPostsAs', { number: String(postsAs), library })}</span>}
            </span>
          </PropRow>
        )
      })}
    </PostSection>
  )
}

/** The names the files download as: one for one file, one per setup otherwise. A typed forbidden
 *  character shows as "-" at once; the extension is completed when the field is left (as the window does). */
function PostFilenames({ s }: { s: PostSession }) {
  const field = (key: string, defaultName: string, label: string) => (
    <PropRow key={key} label={label}>
      <span
        className="ui2-post-filename"
        onBlur={() => s.setExportNames(names => names[key] === undefined ? names : ({
          ...names, [key]: operatorDownloadFilename(names[key], defaultName, s.working),
        }))}
      >
        <TextField
          testId={`post-filename-${key}`}
          ariaLabel={label}
          mono
          value={s.exportNames[key] ?? defaultName}
          onChange={typed => {
            const value = Array.from(typed, char => char.charCodeAt(0) < 32 ? '-' : char).join('').replace(/[<>:"/\\|?*]/g, '-')
            s.setExportNames(names => ({ ...names, [key]: value }))
          }}
        />
      </span>
    </PropRow>
  )
  return (
    <div className="ui2-post-filenames" data-testid="post-export-filenames">
      {s.outputMode === 'combined'
        ? field(s.combinedNameKey, s.combinedFilename, s.words('PostProcessModal.file_name'))
        : s.separateFiles.map(file => field(s.separateNameKey(file), file.filename, s.words('PostProcessModal.separate_file_name', { name: file.filename })))}
    </div>
  )
}

/** Reference footer arrangement, using the existing posting session handlers. */
function PostFooter({ s }: { s: PostSession }) {
  const w = s.words
  const blocked: Availability | undefined = s.canExport ? undefined
    : s.nothingSelected ? unavailable('select_at_least_one_setup_and_operation')
      : s.modelRefCheckInFlight ? unavailable('checking_model_references')
        : unavailable('fix_the_errors_below_before_exporting')
  const files = s.projectResult?.files?.length ?? 0
  return (
    <div className="ui2-post-footer">
      <input
        ref={s.importInputRef}
        data-testid="post-import-input"
        type="file"
        accept=".json,.lienpost.json,.pp,.cps,.scpost,.pst,application/json"
        hidden
        onChange={event => void s.handleImportPost(event.target.files?.[0])}
      />
      <div className="ui2-post-footer-left">
      <Button kind="momentary" testId="post-import" label={w('PostProcessModal.import_post')} onPress={() => s.importInputRef.current?.click()} />
      <Button kind="momentary" testId="post-share" label={w('PostProcessModal.share_post')} onPress={s.handleSharePost} />
      <Button kind="momentary" testId="post-save-as" label={w('PostProcessModal.new_save_post_as')} onPress={s.handleSavePostAs} />
      {s.selectedUserPost && !s.isBuiltinSelected && (
        <Button kind="momentary" emphasis="danger" testId="post-delete-custom" label={w('PostProcessModal.delete_post')}
          hint={w('PostProcessModal.delete_the_saved_post', { value1: s.selectedUserPost.label })} onPress={s.handleDeletePost} />
      )}
      {s.modelRefCheckInFlight && (
        <span className="ui2-post-hint" data-testid="post-model-ref-check" role="status">{w('PostProcessModal.checking_model_references')}</span>
      )}
      </div>
      <div className="ui2-post-footer-right">
      <Button kind="momentary" emphasis="ghost" testId="post-cancel" label={w('PostProcessModal.cancel')} onPress={s.closeModal} />
      <Button kind="momentary" testId="post-send-to-control" label={s.uiWords('actSendToControl')} availability={blocked} onPress={() => void s.handleSendToControl()} />
      <Button kind="momentary" testId="post-download-setup-sheet" label={w('PostProcessModal.setup_sheet')} availability={blocked} onPress={s.handleDownloadSetupSheet} />
      <Button
        kind="momentary"
        emphasis="primary"
        testId="post-export"
        label={s.outputMode === 'separate' ? s.uiWords('exportFiles', { count: files }) : w('PostProcessModal.export', { value1: s.ext })}
        hint={s.outputMode === 'separate'
          ? s.uiWords('downloadFiles', { count: files })
          : w('PostProcessModal.download_named', { name: s.combinedExportFilename })}
        availability={blocked}
        onPress={() => void s.handleExport()}
      />
      </div>
    </div>
  )
}

/** What the chosen post can do (the window's About tab, brief: no internal id or feed mode). */
function AboutPost({ s }: { s: PostSession }) {
  const w = s.words
  const config = s.working
  const cap = config.capabilities
  const rows: [string, string][] = [
    [w('PostProcessModal.label'), config.label],
    [w('PostProcessModal.built_in'), config.builtin ? w('PostProcessModal.yes') : w('PostProcessModal.no')],
    [w('PostProcessModal.arcs'), cap.arcs ? w('PostProcessModal.emit_g2_g3_toleranced_arc_collapse') : w('PostProcessModal.linear_only')],
    [w('PostProcessModal.tool_change'), cap.toolChange],
    [w('PostProcessModal.comment_style'), cap.comment],
    [w('PostProcessModal.dwell_units'), cap.dwellUnits],
    [w('PostProcessModal.work_offsets'), `${cap.workOffsets.g54_59 ? 'G54-G59' : w('PostProcessModal.none_2')}${cap.workOffsets.g10 ? ', G10 L2' : ''}`],
  ]
  return (
    <div data-testid="post-about">
      {rows.map(([label, value]) => (
        <PropRow key={label} label={label}><span className="ui2-post-value">{value}</span></PropRow>
      ))}
    </div>
  )
}

function toolChangeLabel(s: PostSession, m: 'm6' | 'pause' | 'macro' | 'none'): string {
  return m === 'm6' ? 'M6'
    : m === 'pause' ? s.words('PostProcessModal.pause_m0')
      : m === 'macro' ? s.words('PostProcessModal.custom')
        : s.words('PostProcessModal.none')
}

function endLabel(s: PostSession, m: ProgramEndMode): string {
  return m === 'safe_z_only' ? s.words('PostProcessModal.safe_z_only')
    : m === 'machine_coords' ? s.words('PostProcessModal.machine_coords_g53_')
      : m === 'home' ? s.words('PostProcessModal.home')
        : s.words('PostProcessModal.custom_verbatim_')
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const numOrNull = (v: unknown): number | null => typeof v === 'number' ? v : null
