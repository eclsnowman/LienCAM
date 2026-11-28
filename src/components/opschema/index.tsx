// WO-3283 (UI M2 W1-F): the parameter-schema renderer. It draws any operation's schema with the
// kit parts, one Section per group in spec 6.4 order, and reports each edit as (key, stored
// value); the caller stores it (applyEdit in src/lib/opschema gives the operation patch). It reads
// nothing but its props and imports no CAM code, so the New Operation card and the Properties
// panel draw the same fields from the same declaration.
import { Glyph } from '../kit/actions/Glyph'
import { WarnSign } from '../kit/inputs/WarnSign'
import type { ReactElement, ReactNode } from 'react'
import {
  Button, NumberField, PropRow, Section, Segmented, Select, TextField, Toggle, Tooltip, useOneOpenSection,
} from '../kit'
import type { Availability } from '../../commands/types'
import { resolveMessage, type MessageKey } from '../../notices'
import {
  choicesOf, groupRank, issueMessage, opSchema, rangeFor, validateFor,
  type OpContext, type OpSchema, type OpSchemaRendererProps, type ParamChoice, type ParamDecl, type ParamGroup, type ParamIssue,
  type ParamRange, type ParamRecord, type ParamValue, type ParamValues,
} from '../../lib/opschema'
import './opschema.css'

const AREA = 'ui2-opschema.wo3283'
const word = (key: string, params?: Readonly<Record<string, string | number>>) => resolveMessage(`${AREA}:${key}` as MessageKey, params)
const NOT_EDITABLE: Availability = { ready: false, reason: `${AREA}:readOnly` }
// WO-3295: the help glyph's accessible name
const helpFor = (field: string) => resolveMessage('ui2-operation-card.wo3295:card.helpFor', { field })

/** A choice with this many options or fewer is a segmented control; more is a list (spec 6.5). */
const SEGMENTED_MAX = 3

const groupCaption = (group: ParamGroup) => word(`group.${group.startsWith('custom:') ? group.slice('custom:'.length) : group}`)

interface FieldProps {
  readonly decl: ParamDecl
  /** The key the edit and its issues are reported under ('steps.1.d' inside a list). */
  readonly path: string
  readonly value: ParamValue
  onChange(value: ParamValue): void
  readonly availability?: Availability
  readonly issues: ReadonlyMap<string, readonly ParamIssue[]>
  /** The range and choices for these values (else the declared ones). */
  readonly range?: ParamRange
  readonly choices?: readonly ParamChoice[]
  /** WO-3295: the screen's own control for this field (a picker), drawn in the row. */
  readonly slot?: ReactNode
  /** WO-3295: the slot spans the row with no label (the tool picker, as M1 draws it). */
  readonly wide?: boolean
  /** P7: the field's warning (number fields): an icon, the text on hover or selection. */
  readonly warning?: string
}

function Field({ decl, path, value, onChange, availability, issues, range = decl.range, choices = decl.choices ?? [], slot, wide, warning }: FieldProps): ReactElement {
  const label = resolveMessage(decl.labelKey)
  const testId = `opschema-${path}`
  const own = issues.get(path) ?? []
  // WO-3295: the field help is a glyph beside the label, its text in the glyph's tooltip; icon audit #2
  // (11-04): the kit help glyph, the one look Settings, Form and Setup draw (it was a text "?")
  const glyph = decl.helpKey
    ? (
      <Tooltip text={resolveMessage(decl.helpKey)}>
        {/* M3 B11 (audit A7): not a Tab stop, so Tab goes from field to field; the help is the
            glyph's tooltip, on hover */}
        <button type="button" className="opschema-help" aria-label={helpFor(label)} data-testid={`${testId}-help`} tabIndex={-1}><Glyph id="help" size={16} /></button>
      </Tooltip>
    )
    : null
  const withHelp = (field: ReactElement) => glyph ? <span className="opschema-helped">{glyph}{field}</span> : field
  // P11-14 (owner 11-25): what the operation cannot run is a red sign beside the field, its words on
  // hover and keyboard focus; never a sentence printed in the row
  const shownIssues = own.map(issue => <WarnSign key={issue.reason} tone="error" className="opschema-issue" testId={`${testId}-issue`} text={issueMessage(issue)} />)
  const row = (field: ReactElement) => (
    <PropRow label={label} testId={`${testId}-row`}>
      {withHelp(field)}
      {shownIssues}
    </PropRow>
  )
  if (wide && slot !== undefined && slot !== null) {
    return (
      <div className="opschema-wide" role="group" aria-label={label} data-testid={`${testId}-row`}>
        <span className="opschema-slot" data-opschema-slot={path}>{slot}</span>
        {shownIssues}
      </div>
    )
  }
  if (slot !== undefined && slot !== null) return row(<span className="opschema-slot" data-opschema-slot={path}>{slot}</span>)
  switch (decl.type) {
    case 'number':
    case 'integer':
      return row(
        <NumberField
          ariaLabel={label} testId={testId} availability={availability}
          value={typeof value === 'number' ? value : null}
          quantity={decl.quantity ?? (decl.type === 'integer' ? 'count' : 'none')}
          min={range?.min} max={range?.max} step={decl.step} precision={decl.precision}
          placeholder={decl.placeholderKey ? resolveMessage(decl.placeholderKey) : undefined}
          optional={decl.default === null || decl.emptyValue !== undefined}
          {...(warning ? { warning } : {})}
          onChange={value => onChange(value === null && decl.emptyValue !== undefined ? decl.emptyValue : value)}
        />,
      )
    case 'boolean':
      return (
        <>
          {withHelp(<Toggle ariaLabel={label} label={label} testId={testId} availability={availability} on={value === true} onChange={onChange} />)}
          {shownIssues}
        </>
      )
    case 'choice': {
      const options = choices.map(c => ({ value: c.value, label: resolveMessage(c.labelKey) }))
      const current = typeof value === 'string' ? value : ''
      const props = { ariaLabel: label, testId, availability, value: current, options, onChange: (v: string) => onChange(v) }
      return row(options.length <= SEGMENTED_MAX && !decl.list ? <Segmented {...props} /> : <Select {...props} />)
    }
    case 'text':
      return row(<TextField ariaLabel={label} testId={testId} availability={availability} value={typeof value === 'string' ? value : ''} onChange={onChange} />)
    case 'list':
      return <ListField decl={decl} path={path} value={value} onChange={onChange} availability={availability} issues={issues} />
    case 'tool':
    case 'geometry':
      // drawn by the screen's own picker; the slot marks where it goes
      return row(<span data-opschema-slot={path} />)
  }
}

function ListField({ decl, path, value, onChange, availability, issues }: FieldProps): ReactElement {
  const items = Array.isArray(value) ? value as readonly ParamRecord[] : []
  const fields = decl.item ?? []
  const label = resolveMessage(decl.labelKey)
  const setItem = (index: number, next: ParamRecord) => onChange(items.map((item, i) => (i === index ? next : item)))
  const fresh = (): ParamRecord => Object.fromEntries(fields.map(f => [f.key, structuredClone(f.default)]))
  return (
    <div className="opschema-list" data-testid={`opschema-${path}`}>
      {items.map((item, index) => (
        <div key={index} role="group" aria-label={word('list.item', { label, index: index + 1 })} className="opschema-list-item">
          {opSchema.visibleParams({ opType: decl.key, params: fields }, item).map(f => (
            <Field
              key={f.key} decl={f} path={`${path}.${index}.${f.key}`} value={item[f.key]} availability={availability} issues={issues}
              onChange={v => setItem(index, { ...item, [f.key]: v })}
            />
          ))}
          <Button
            kind="momentary" form="text" emphasis="ghost" availability={availability}
            label={word('list.remove', { label, index: index + 1 })}
            onPress={() => onChange(items.filter((_, i) => i !== index))}
          />
        </div>
      ))}
      <Button kind="momentary" form="small" availability={availability} label={word('list.add', { label })} onPress={() => onChange([...items, fresh()])} />
    </div>
  )
}

export interface OpSchemaFormProps extends OpSchemaRendererProps {
  /** The operation's tool, for the ranges that depend on it (contract gap: not in the renderer
   *  props yet, so it is an optional extra here). */
  readonly context?: OpContext
  /** WO-3295: further fields the screen draws itself through renderSlot (a preset list). */
  readonly slotKeys?: ReadonlySet<string>
  /** WO-3295: fields shown but not editable here, with the reason they show. */
  readonly locked?: { readonly keys: ReadonlySet<string>; readonly availability: Availability }
  /** WO-3295: content the screen adds at the end of a group's section (the height figure under
   *  Heights, the feeds under Feeds); a group with content but no fields still gets its section. */
  readonly extras?: Partial<Record<ParamGroup, ReactNode>>
  /** WO-3295: groups whose section starts folded however many fields it has. */
  readonly folded?: ReadonlySet<ParamGroup>
  /** WO-3295: the one-line summary at the right of each group's caption, shown open or closed. */
  readonly summaries?: Partial<Record<ParamGroup, string>>
  /** WO-3295: slotted fields drawn across the row without a label. */
  readonly wideKeys?: ReadonlySet<string>
  /** Owner 11-18 (no scroll at 1680 x 979): the card kind whose sections open one at a time (kit
   *  useOneOpenSection); `folded` is then ignored. Without it every section opens as before. */
  readonly oneOpen?: string
  /** P7: a warning for a field, keyed by parameter key: the field's icon with this text on
   *  hover or selection (P11-10), never printed. */
  readonly warnings?: ReadonlyMap<string, string>
}

interface FieldContext {
  readonly schema: OpSchema
  readonly values: ParamValues
  readonly context: OpContext
  readonly availability: Availability | undefined
  readonly issues: ReadonlyMap<string, readonly ParamIssue[]>
  readonly onChange: OpSchemaRendererProps['onChange']
  readonly renderSlot?: OpSchemaRendererProps['renderSlot']
  readonly slotKeys?: ReadonlySet<string>
  readonly locked?: OpSchemaFormProps['locked']
  readonly wideKeys?: ReadonlySet<string>
  readonly warnings?: ReadonlyMap<string, string>
}

function fieldsOf(params: readonly ParamDecl[], f: FieldContext) {
  return params.map(p => {
    const slotted = p.type === 'tool' || p.type === 'geometry' || f.slotKeys?.has(p.key)
    return (
      <Field
        key={p.key} decl={p} path={p.key} value={f.values[p.key]} issues={f.issues}
        availability={f.availability ?? (f.locked?.keys.has(p.key) ? f.locked.availability : undefined)}
        range={rangeFor(f.schema, p, f.context)} choices={choicesOf(f.schema, p, f.values)}
        slot={slotted ? f.renderSlot?.(p) : undefined} wide={slotted && f.wideKeys?.has(p.key)}
        warning={f.warnings?.get(p.key)}
        onChange={v => f.onChange(p.key, v)}
      />
    )
  })
}

/** The operation card body: every visible parameter of the schema, grouped and ordered. A group
 *  of rarely changed fields starts folded; in a mixed group they sit in a folded Advanced section
 *  (spec 6.4), as the old dialog's Advanced disclosure holds them. */
export function OpSchemaForm({
  schema, values, onChange, readOnly, context = {}, renderSlot, slotKeys, locked, extras = {}, folded, summaries = {}, wideKeys, oneOpen, warnings,
}: OpSchemaFormProps): ReactElement {
  const issues = new Map<string, ParamIssue[]>()
  for (const issue of validateFor(schema, values, context)) issues.set(issue.key, [...(issues.get(issue.key) ?? []), issue])
  const availability = readOnly ? NOT_EDITABLE : undefined
  const f: FieldContext = { schema, values, context, availability, issues, onChange, renderSlot, slotKeys, locked, wideKeys, warnings }
  const groups = opSchema.groupsOf(schema, values)
  const extraGroups = (Object.keys(extras) as ParamGroup[]).filter(g => extras[g] !== undefined && !groups.some(x => x.group === g))
  const all = [...groups, ...extraGroups.map(group => ({ group, params: [] as ParamDecl[] }))]
    .map((g, order) => ({ ...g, order }))
    .sort((a, b) => groupRank(a.group) - groupRank(b.group) || a.order - b.order)
  const one = useOneOpenSection(oneOpen ?? '', all.map(g => g.group))
  return (
    <div className="opschema-form" data-testid={`opschema-${schema.opType}`}>
      {all.map(({ group, params }) => {
        const core = params.filter(p => !p.advanced)
        const advanced = params.filter(p => p.advanced)
        const extra = extras[group]
        // an issue in a folded field opens its section, so the reason is never hidden
        const flagged = advanced.some(p => [...issues.keys()].some(k => k === p.key || k.startsWith(`${p.key}.`)))
        const open = !folded?.has(group) && (core.length > 0 || extra !== undefined || flagged)
        return (
          <Section
            key={group} caption={groupCaption(group)} summary={summaries[group]} defaultOpen={open || flagged}
            {...(oneOpen === undefined ? {} : one(group, params.some(p => [...issues.keys()].some(k => k === p.key || k.startsWith(`${p.key}.`)))))}
            testId={`opschema-group-${group}`}
          >
            {fieldsOf(core.length > 0 || extra !== undefined ? core : advanced, f)}
            {(core.length > 0 || extra !== undefined) && advanced.length > 0 && (
              <Section caption={word('group.advanced')} defaultOpen={flagged} testId={`opschema-advanced-${group}`}>
                {fieldsOf(advanced, f)}
              </Section>
            )}
            {extra}
          </Section>
        )
      })}
    </div>
  )
}
