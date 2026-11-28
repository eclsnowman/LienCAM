import { READY, type CommandContext, type CommandRegistry, type CommandSpec, type Workspace } from './types'

/** Per-registry, per-workspace history. Only successful, explicitly opted-in tool runs enter it. */
export function createRepeatLastCommand(toolFor?: (ctx: CommandContext, recorded: CommandSpec | undefined) => CommandSpec | undefined) {
  const last = new Map<Workspace, CommandSpec>()
  const record = (spec: CommandSpec, ctx: CommandContext): void => {
    if (spec.repeatable && (spec.place === ctx.workspace || (ctx.workspace === 'model' && spec.place === 'sketch'))
      && ['setup', 'sketch', 'model'].includes(ctx.workspace)) last.set(ctx.workspace, spec)
  }
  const command = (registry: CommandRegistry): CommandSpec => {
    const target = (ctx: CommandContext) => {
      const activeTool = toolFor?.(ctx, last.get(ctx.workspace))
      const spec = activeTool ?? last.get(ctx.workspace)
      // A removed tool must not turn into a different registration that happens to reuse its id.
      return spec?.repeatable && ['setup', 'sketch', 'model'].includes(ctx.workspace)
        && (activeTool !== undefined || spec.place === ctx.workspace) && registry.get(spec.id) === spec ? spec : undefined
    }
    return {
      id: 'edit.repeatLastTool',
      labelKey: 'ui2-shell.wo3285:repeatLastTool',
      place: 'global', group: 'edit', kind: 'momentary', shortcut: 'F4', icon: 'refresh',
      availability: ctx => target(ctx)?.availability(ctx) ?? READY,
      run: async ctx => {
        const spec = target(ctx)
        // Re-enter through the same command, using the tool's live settings and current selection.
        if (spec && !(spec.kind === 'latched' && spec.isOn?.(ctx))) await registry.run(spec.id, ctx)
      },
    }
  }
  return { record, command }
}
