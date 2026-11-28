// @vitest-environment jsdom
//
// M3 Help (H1): the one help-topic map holds. Every control the New UI registers (a command, a
// Properties card, a Show row, a right-click entry) and every workspace resolves to a Help topic
// that exists, every anchor exists in its topic, and the controls that only resolve by their
// workspace's fallback are exactly OWED_HELP (the list only shrinks). docs/ui/RULES.md, "Help".
import { describe, expect, it } from 'vitest'
import '../../ui2/registry'
import { collectRegistrations } from '../../ui2/registry/collect'
import { HELP_INDEX } from '../../help/index-data'
import { loadTopic } from '../../help/registry'
import { helpFor, OWED_HELP, type HelpKey } from '../../help/topicMap'
import { GRBL_ALARM_MESSAGES } from '../../lib/machine/grbl/constants'
import { TAB_WORKSPACES } from '../../commands'

function registeredKeys(): HelpKey[] {
  const keys = new Set<HelpKey>()
  for (const r of collectRegistrations()) {
    for (const c of r.commands ?? []) keys.add(`command:${c.id}`)
    for (const c of r.propertiesCards ?? []) keys.add(`card:${c.id}`)
    for (const c of r.showRows ?? []) keys.add(`show:${c.id}`)
    for (const c of r.objectCommands ?? []) keys.add(`object:${c.id}`)
  }
  for (const list of Object.values(TAB_WORKSPACES)) for (const w of list) keys.add(`workspace:${w}`)
  return [...keys].sort()
}

describe('M3 Help: the help-topic map', () => {
  const keys = registeredKeys()

  it('finds the registered controls', () => {
    expect(keys.length).toBeGreaterThan(400)
    expect(keys).toContain('command:operation.create.adaptive3d')
    expect(keys).toContain('workspace:control')
  })

  it('resolves every registered control and workspace to a Help topic that exists', () => {
    const topics = new Set(HELP_INDEX.map(e => e.id))
    const missing = keys.filter(k => helpFor(k) === undefined)
    const unknown = keys.map(k => [k, helpFor(k)?.topic] as const).filter(([, topic]) => topic !== undefined && !topics.has(topic)).map(([k, topic]) => `${k} -> ${topic}`)
    expect(missing).toEqual([])
    expect(unknown).toEqual([])
  })

  it('every anchor it names is a heading or a table row of its topic', async () => {
    const bad: string[] = []
    for (const k of keys) {
      const ref = helpFor(k)
      if (ref?.anchor === undefined) continue
      const topic = await loadTopic(ref.topic)
      const anchors = new Set(topic?.sections.flatMap(s => s.kind === 'heading' ? [s.anchor] : s.kind === 'table' ? s.rows.flatMap(r => r.anchor === undefined ? [] : [r.anchor]) : []))
      if (!anchors.has(ref.anchor)) bad.push(`${k} -> ${ref.topic}#${ref.anchor}`)
    }
    expect(bad).toEqual([])
  })

  it('a control with only its workspace overview is owed, and the owed list only shrinks', () => {
    const fallback = keys.filter(k => helpFor(k)?.fallback === true)
    const owed = new Set(OWED_HELP)
    // a new control needs its own section in the map (or, while one is written, an owed line)
    expect(fallback.filter(k => !owed.has(k))).toEqual([])
    // a control that has its own section now leaves the owed list
    expect(OWED_HELP.filter(k => !fallback.includes(k))).toEqual([])
  })
})

/** A machine alarm's key in the map: `code:ALARM:2`, or `code:ALARM` with no number. */
const alarmKey = (code: number | null): HelpKey => code === null ? 'code:ALARM' : `code:ALARM:${code}`

describe('M3 Help (H3): every alarm the app can report has its own Help row', () => {
  it('each GRBL alarm number opens its own row of the alarm table; no number, or an unknown one, opens the "No number" row', async () => {
    const topic = await loadTopic('machine-alarms')
    const rows = new Set(topic?.sections.flatMap(s => s.kind === 'table' ? s.rows.flatMap(r => r.anchor === undefined ? [] : [r.anchor]) : []))
    const codes = Object.keys(GRBL_ALARM_MESSAGES).map(Number)
    expect(codes.length).toBeGreaterThanOrEqual(10)
    const wrong = codes.map(code => [code, helpFor(alarmKey(code))] as const)
      .filter(([code, ref]) => ref?.topic !== 'machine-alarms' || ref.anchor !== `alarm-${code}` || !rows.has(ref.anchor))
      .map(([code, ref]) => `ALARM:${code} -> ${ref?.topic}#${ref?.anchor}`)
    expect(wrong).toEqual([])
    for (const code of [null, 99]) {
      expect(helpFor(alarmKey(code))).toMatchObject({ topic: 'machine-alarms', anchor: 'alarm-other' })
    }
    expect(rows.has('alarm-other')).toBe(true)
    // each row says what the controller's alarm says (its first sentence, as the console words it)
    const table = topic?.sections.find(s => s.kind === 'table')
    const said = codes.filter(code => {
      const row = table?.kind === 'table' ? table.rows.find(r => r.anchor === `alarm-${code}`) : undefined
      return row?.cells[0] !== `ALARM:${code}` || !row.cells[1].startsWith(GRBL_ALARM_MESSAGES[code].split('. ')[0])
    })
    expect(said).toEqual([])
  })
})

describe('M3 Help: Help opens at what is in front of you', () => {
  it('F1 and the Help menu\'s first row open the section for the workspace, the open card and the operation', async () => {
    const { act, cleanup, fireEvent, render, screen, within } = await import('@testing-library/react')
    const { createElement: h } = await import('react')
    const { useCamStore } = await import('../../store')
    const { useHelpOpen } = await import('../../help/helpOpen')
    const { workspaceRegistry } = await import('../../ui2/registry')
    const { contextHelp } = await import('../../ui2/help/contextHelp')
    const { HelpMenu } = await import('../../ui2/home/HelpMenu')
    const requested = () => useHelpOpen.getState().requested?.topicId

    // Control, nothing open: the Control tab's overview
    act(() => { useCamStore.getState().closeModal(); useCamStore.setState({ workspace: 'control' }) })
    expect(contextHelp(workspaceRegistry).topic).toBe('control-tab-overview')
    await act(async () => { await workspaceRegistry.commandRegistry.run('help.context', { workspace: 'control' }) })
    expect(requested()).toBe('control-tab-overview')
    expect(workspaceRegistry.commandRegistry.get('help.context')?.shortcut).toBe('F1')

    // Toolpath with an adaptive 3D operation selected: that operation's own topic
    act(() => {
      useCamStore.getState().closeModal()
      const s = useCamStore.getState()
      type Setup = (typeof s.project.setups)[number]
      const op = { id: 'op-help', name: 'Rough', type: 'adaptive_3d', enabled: true, status: 'pending', geometrySelections: [] }
      const setup = { ...(s.project.setups[0] ?? {}), id: 'setup-help', name: 'Setup 1', operations: [op] } as unknown as Setup
      useCamStore.setState({
        workspace: 'cam', viewer: { ...s.viewer, mode: 'toolpath', selectedMove: null },
        project: { ...s.project, activeOperationId: 'op-help', setups: [setup] },
      })
    })
    expect(contextHelp(workspaceRegistry).topic).toBe('adaptive-3d')
    render(h(HelpMenu))
    fireEvent.click(screen.getByTestId('ui2-help-menu'))
    const first = within(screen.getByTestId('ui2-help-menu-list')).getAllByRole('menuitem')[0]
    expect(first.getAttribute('data-testid')).toBe('ui2-help-context')
    expect(first.textContent).toContain('Help: 3D adaptive roughing')
    expect(first.textContent).toContain('F1')
    fireEvent.click(first)
    expect(requested()).toBe('adaptive-3d')
    cleanup()
  })
})

describe('M3 Help (H3): Help lights up on a problem', () => {
  it('an alarm puts a red dot on Help and the first row opens its row; read, the dot goes; the next alarm lights it again', async () => {
    const { act, cleanup, fireEvent, render, screen, within } = await import('@testing-library/react')
    const { createElement: h } = await import('react')
    const { useCamStore } = await import('../../store')
    const { useMachineControl } = await import('../../store/machineControlStore')
    const { useHelpOpen } = await import('../../help/helpOpen')
    const { HelpMenu } = await import('../../ui2/home/HelpMenu')
    const { useConsoleCard } = await import('../../ui2/home/consoleCard')
    const requested = () => useHelpOpen.getState().requested
    const firstRow = () => {
      fireEvent.click(screen.getByTestId('ui2-help-menu'))
      return within(screen.getByTestId('ui2-help-menu-list')).getAllByRole('menuitem')[0]
    }

    act(() => {
      useCamStore.getState().closeModal()
      useCamStore.getState().markConsoleRead()
      useMachineControl.setState({ alarm: null })
    })
    render(h(HelpMenu))
    expect(screen.queryByTestId('ui2-help-alert-dot')).toBeNull()

    // ALARM:2 (soft limit): the dot lights and the menu leads with the alarm
    act(() => { useMachineControl.setState({ alarm: { code: 2, message: GRBL_ALARM_MESSAGES[2], positionLost: false } }) })
    expect(screen.queryByTestId('ui2-help-alert-dot')).not.toBeNull()
    const dot = screen.getByTestId('ui2-help-alert-dot')
    expect(dot.getAttribute('data-tone')).toBe('alert')
    expect(dot.getAttribute('aria-label')).toBe('Alarm 2: what to do')
    let first = firstRow()
    expect(first.getAttribute('data-testid')).toBe('ui2-help-alert')
    expect(first.textContent).toContain('Alarm 2: what to do')
    fireEvent.click(first)
    expect(requested()).toMatchObject({ topicId: 'machine-alarms', anchor: 'alarm-2' })
    // read: the dot goes, the row stays while the alarm stands
    expect(screen.queryByTestId('ui2-help-alert-dot')).toBeNull()
    first = firstRow()
    expect(first.getAttribute('data-testid')).toBe('ui2-help-alert')
    fireEvent.keyDown(first, { key: 'Escape' })

    // the alarm clears: no row; the next alarm lights the dot again
    act(() => { useMachineControl.setState({ alarm: null }) })
    expect(screen.queryByTestId('ui2-help-alert-dot')).toBeNull()
    act(() => { useMachineControl.setState({ alarm: { code: 2, message: GRBL_ALARM_MESSAGES[2], positionLost: false } }) })
    expect(screen.getByTestId('ui2-help-alert-dot')).toBeTruthy()
    act(() => { useMachineControl.setState({ alarm: null }) })

    // an error in the console with no code: the dot lights, the first row opens the console and reads it
    act(() => { useCamStore.getState().addConsoleEvent({ severity: 'error', source: 'test', message: 'Something failed.' }) })
    expect(screen.getByTestId('ui2-help-alert-dot').getAttribute('aria-label')).toBe('New error: read it')
    first = firstRow()
    expect(first.getAttribute('data-testid')).toBe('ui2-help-alert')
    fireEvent.click(first)
    expect(useConsoleCard.getState().open).toBe(true)
    expect(screen.queryByTestId('ui2-help-alert-dot')).toBeNull()
    cleanup()
  })
})
