// WO-3294: the Browser card's frame. `BrowserHeaderTools` draws in the card header, as in the M1
// picture: Search, and New setup on the Setup tab. `BrowserFrame` is the first body section: while
// Search is open it holds the search box, Expand all, Collapse all and the This tab / Everything
// toggle every workspace's sections obey. Other lanes' sections read the same state (./frameState).
import { useEffect, useRef } from 'react'
import { Glyph } from '../../components/kit/actions/Glyph'
import { Segmented, TextField } from '../../components/kit'
import { useText } from '../../i18n'
import { setupIntent } from '../setup/intent'
import { useActiveWorkspaceId } from '../shell/workspaces'
import { browserFrame, useBrowserFrame, type BrowserScope } from './frameState'
import './browser.css'

export function BrowserHeaderTools() {
  const t = useText('ui2-setup.wo3294')
  const frame = useBrowserFrame()
  const active = useActiveWorkspaceId()
  const open = frame.searchOpen || frame.query !== ''
  return (
    <span className="ui2-browser-icons" data-testid="browser-header-tools">
      <button
        type="button" className="ui2-rowbutton" data-testid="browser-search-toggle" aria-label={t('browserSearchToggle')} data-tooltip={t('browserSearchToggle')}
        aria-expanded={open} onClick={() => browserFrame.setSearchOpen(!open)}
      ><Glyph id="search" size={14} aria-hidden="true" /></button>
      {active === 'setup' && (
        <button
          type="button" className="ui2-rowbutton" data-testid="browser-add-setup" aria-label={t('browserAddSetup')} data-tooltip={t('browserAddSetup')}
          onClick={() => setupIntent.openNew()}
        ><Glyph id="plus" size={16} aria-hidden="true" /></button>
      )}
    </span>
  )
}

export function BrowserFrame() {
  const t = useText('ui2-setup.wo3294')
  const frame = useBrowserFrame()
  const box = useRef<HTMLDivElement>(null)
  // review A-33: opening Search puts the cursor in its box, so typing goes there
  useEffect(() => { if (frame.searchOpen) box.current?.querySelector('input')?.focus() }, [frame.searchOpen])
  if (!frame.searchOpen && frame.query === '') return null
  return (
    <div className="ui2-browser-frame" data-testid="browser-frame" ref={box}>
      <TextField
        testId="browser-search"
        ariaLabel={t('browserSearchLabel')}
        placeholder={t('browserSearch')}
        value={frame.query}
        onChange={browserFrame.setQuery}
      />
      <div className="ui2-browser-frame-row">
        <Segmented<BrowserScope>
          testId="browser-scope"
          ariaLabel={t('scopeLabel')}
          value={frame.scope}
          options={[{ value: 'tab', label: t('scopeTab') }, { value: 'everything', label: t('scopeEverything') }]}
          onChange={browserFrame.setScope}
        />
        <button type="button" className="ui2-rowbutton" data-testid="browser-expand-all" aria-label={t('expandAll')} data-tooltip={t('expandAll')} onClick={() => browserFrame.setAllOpen(true)}>
          <Glyph id="expand-all" size={14} aria-hidden="true" />
        </button>
        <button type="button" className="ui2-rowbutton" data-testid="browser-collapse-all" aria-label={t('collapseAll')} data-tooltip={t('collapseAll')} onClick={() => browserFrame.setAllOpen(false)}>
          <Glyph id="collapse-all" size={14} aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}
