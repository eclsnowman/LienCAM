// WO-3310: the Model Browser sections over the ModelPort. Option C (the owner 11-05, one list): the
// tree keeps Origin, Steps and Bodies; each sketch, plane and picture is a Steps row once, and the
// Parameters rows are drawn on the part's card (PartCard). Each is a group row (name, count) over
// its rows (icon, name, a short meta word, and on hover or selection the eye and the row menu,
// spec 6.7). The other features (Extrude, Fillet, ...) and the rollback marker live in the history
// strip (spec 6.8). A row with no action behind it from the runtime is read-only; the header's
// search filters every list.
import { useState, type ReactNode } from 'react'
import { Glyph } from '../../components/kit/actions/Glyph'
import { useText } from '../../i18n'
import { BrowserRow, type BrowserRowProps } from '../../components/kit'
import { matchesFilter, useBrowserFilter } from './browserFilter'
import { useModelActions, useModelSnapshot, type BodyRow, type ModelActions } from './modelPort'
import { IconButton, MenuButton, type MenuItem } from './parts'
import { bodyMenuItems } from './bodyMenu'

/** A Browser row whose full name is a tooltip, because the row cuts a long name with an ellipsis. */
function NamedRow(p: BrowserRowProps) {
  return <div role="none" data-tooltip={p.name}><BrowserRow {...p} /></div>
}

/** One Browser group: the group row (name 600, count as meta, chevron) and, open, its rows. M3-B6:
 *  the group row may carry actions (Drawings' Create drawing), and other Design groups draw with it.
 *  Option C (the owner 11-05): a group with nothing in it is not drawn, unless it names what it holds
 *  when empty (`empty`: a group whose header action is the way to add the first one). */
export function Group(p: { id: string; caption: string; count: number; defaultOpen?: boolean; empty?: string; actions?: ReactNode; children: ReactNode }) {
  const t = useText('ui2-model.wo3310')
  const shell = useText('app-shell-settings-menus')
  // M3-B6 (audit A11): while the model is still opening an empty group is not yet known to be
  // empty, so it says the model is loading instead of "No bodies yet"
  const { loading } = useModelSnapshot()
  const [open, setOpen] = useState(p.defaultOpen ?? true)
  if (p.count === 0 && loading !== true && p.empty === undefined) return null
  return (
    <div className="ui2-model-group" role="tree" aria-label={p.caption} data-testid={`model-section-${p.id}`} data-open={open}>
      <BrowserRow
        testId={`model-group-${p.id}`}
        depth={0}
        name={p.caption}
        meta={String(p.count)}
        expanded={open}
        toggleLabel={open ? t('collapseFeatures') : t('expandFeatures')}
        onToggle={() => setOpen(!open)}
        onSelect={() => setOpen(!open)}
        actions={p.actions}
      />
      {open && (p.count > 0 ? p.children : loading === true
        ? <p className="ui2-model-hint" data-testid={`model-${p.id}-loading`}>{shell('App.loadingModel')}</p>
        : <p className="ui2-model-hint" data-testid={`model-${p.id}-empty`}>{p.empty}</p>)}
    </div>
  )
}

/** The row's eye. A hidden row keeps its crossed eye in sight without hover (model.css), so what
 *  is hidden reads at a glance; the other row actions still wait for hover or focus. */
export function Eyed({ hidden, name, tip, testId, onPress }: { hidden: boolean; name: string; tip?: string; testId: string; onPress(): void }) {
  const t = useText('ui2-setup-tree.m3b1')
  const label = hidden ? t('show', { name }) : t('hide', { name })
  return (
    <span className={hidden ? 'ui2-model-eye ui2-model-eye-off' : 'ui2-model-eye'}>
      <IconButton label={label} tip={tip} testId={testId} onPress={onPress}>
        {hidden ? <Glyph id="eye-off" size={14} aria-hidden="true" /> : <Glyph id="eye" size={14} aria-hidden="true" />}
      </IconButton>
    </span>
  )
}

function RowMenu({ name, testId, items }: { name: string; testId: string; items: readonly MenuItem[] }) {
  const t = useText('ui2-model.wo3310')
  if (items.length === 0) return null
  return (
    <MenuButton
      label={t('rowMenu', { name })}
      testId={testId}
      items={items}
      trigger={(open, toggle) => (
        <IconButton label={t('rowMenu', { name })} testId={testId} pressed={open} onPress={toggle}>
          <Glyph id="more" size={14} aria-hidden="true" />
        </IconButton>
      )}
    />
  )
}

type Text = ReturnType<typeof useText>

/** M3-B6: a body row's menu (bodyMenu.ts), its hover lines as the row menu's tips. */
function bodyMenu(b: BodyRow, act: ModelActions, wb: Text, own: Text): MenuItem[] {
  return bodyMenuItems(b, act, wb, own).map(({ id, label, hint, run }) => ({ id, label, tip: hint, run }))
}

function BodyRows() {
  const own = useText('ui2-design.m3b6')
  const wb = useText('sketch-and-model-workbench')
  const snap = useModelSnapshot()
  const act = useModelActions()
  const filter = useBrowserFilter()
  return (
    <div role="group" data-testid="model-bodies">
      {snap.bodies.filter(b => matchesFilter(b.name, filter)).map(b => (
        <NamedRow
          key={b.id}
          testId={`model-body-${b.id}`}
          depth={1}
          icon="extrude"
          name={b.name}
          meta={b.meta}
          muted={!b.visible}
          selected={snap.selectedId === b.id}
          onSelect={act.select === undefined ? undefined : () => act.select?.(b.id)}
          actions={(
            <>
              {act.toggleBodyVisible !== undefined && (
                <Eyed hidden={!b.visible} name={b.name} testId={`model-body-visible-${b.id}`} onPress={() => act.toggleBodyVisible?.(b.id)} />
              )}
              <RowMenu name={b.name} testId={`model-body-more-${b.id}`} items={bodyMenu(b, act, wb, own)} />
            </>
          )}
        />
      ))}
    </div>
  )
}

export function ParameterRows() {
  const snap = useModelSnapshot()
  const filter = useBrowserFilter()
  return (
    <div role="group" data-testid="model-parameters">
      {snap.parameters.filter(p => matchesFilter(p.name, filter)).map(p => (
        <NamedRow key={p.name} testId={`model-parameter-${p.name}`} depth={1} icon="parameters" name={p.name}
          meta={p.expression ?? (p.value === undefined ? '' : String(p.value))} />
      ))}
    </div>
  )
}

export function BodiesSection() {
  const t = useText('ui2-model.wo3310')
  const { bodies } = useModelSnapshot()
  return <Group id="bodies" caption={t('sectionBodies')} count={bodies.length}><BodyRows /></Group>
}
