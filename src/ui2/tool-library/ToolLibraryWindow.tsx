// WO-3302 (UI M2 W2-9): the Tool library as one full-screen kit Window, laid out as its M1
// picture. The header holds the icon, the title, the library choice and Help. Left the Browser
// card, in the centre the live tool drawing with its cutting data, on the right the Tool card (or
// the Holder card in the Holders view). The footer carries Import… and Export…, Close and the one
// primary action, Save tool.
import { useRef } from 'react'
import { Confirm, Dialog, Select, TextField, Window } from '../../components/kit'
import { openHelpTopic } from '../../help/helpOpen'
import { useText } from '../../i18n'
import { BrowserCard } from './BrowserCard'
import { Centre } from './Centre'
import { CsvMatchDialog } from './CsvMatchDialog'
import { HolderCard, HolderCentre } from './HolderView'
import { ToolCard } from './ToolCard'
import { useToolLibrary } from './useToolLibrary'
import './toolLibrary.css'

export function ToolLibraryWindow() {
  const own = useText('ui2-tool-library.wo3302')
  const w = useText('setup-stock-tools-machine-post')
  const vm = useToolLibrary()
  const fileInput = useRef<HTMLInputElement>(null)
  if (!vm.isOpen) return null
  const inTools = vm.view === 'tools'
  const dialog = vm.nameDialog
  const selectedName = vm.selectedLibrary?.name ?? ''

  return (
    <>
      <Window
        open size="full" icon="show-tool" testId="tool-library-window" title={own('windowTitle')} closeLabel={own('closeWindow')} onClose={vm.requestClose}
        headerExtra={(
          <span className="tl-header-library">
            <Select
              testId="tl-library" ariaLabel={own('libraryLabel')} value={vm.scope} onChange={vm.setScope}
              options={[
                { value: 'all', label: w('ToolLibraryModal.all_libraries') },
                ...vm.libraries.map(l => ({ value: l.id, label: own('libraryOption', { name: l.name, count: vm.tools.filter(t => t.libraryId === l.id).length }) })),
              ]}
            />
          </span>
        )}
        help={{ label: own('help'), onPress: () => openHelpTopic('tool-library') }}
        footer={{
          ghost: { label: own('importButton'), onPress: () => fileInput.current?.click() },
          ghost2: { label: own('exportButton'), onPress: vm.exportLibrary },
          cancel: { label: own('close'), onPress: vm.requestClose },
          primary: inTools && vm.draft !== null ? { label: own('saveTool'), onPress: vm.save } : undefined,
        }}
      >
        <div className="tl-body" data-view={vm.view}>
          <BrowserCard vm={vm} importClick={() => fileInput.current?.click()} />
          {inTools ? <Centre vm={vm} /> : <HolderCentre vm={vm} />}
          {inTools ? <ToolCard vm={vm} /> : <HolderCard vm={vm} />}
        </div>
        <input
          ref={fileInput} type="file" accept=".json,.tools,.csv,.tsv,application/json,text/csv" hidden data-testid="tl-import-input" tabIndex={-1}
          onChange={e => { const file = e.target.files?.[0]; if (file) vm.importFile(file); e.target.value = '' }}
        />
      </Window>
      <CsvMatchDialog vm={vm} />
      <Confirm
        open={vm.pendingLeave} testId="tl-discard-confirm" danger
        title={w('ToolLibraryModal.discard_unsaved_changes')} sentence={w('ToolLibraryModal.this_tool_has_edits_that_were_not')}
        actionLabel={own('discardAction')} cancelLabel={w('ToolLibraryModal.keep_editing')}
        onConfirm={vm.confirmLeave} onCancel={vm.keepEditing}
      />
      <Confirm
        open={vm.deleteLibraryOpen} testId="tl-delete-library-confirm" danger
        title={own('deleteLibraryTitle')}
        sentence={w('ToolLibraryModal.delete_library_and_its_tool_this_cannot', { value1: selectedName, value2: vm.inScope.length, value3: vm.inScope.length === 1 ? '' : 's' })}
        actionLabel={own('deleteLibraryAction')} cancelLabel={own('cancel')}
        onConfirm={vm.deleteLibrary} onCancel={() => vm.setDeleteLibraryOpen(false)}
      />
      <Confirm
        open={vm.deleteHolderOpen} testId="tl-delete-holder-confirm" danger
        title={own('deleteHolderTitle')}
        sentence={w('ToolLibraryModal.delete_holder_tools_using_it_will_fall', { value1: vm.selectedHolder?.name ?? '' })}
        actionLabel={own('deleteHolderAction')} cancelLabel={own('cancel')}
        onConfirm={vm.deleteHolder} onCancel={() => vm.setDeleteHolderOpen(false)}
      />
      <Dialog
        open={dialog !== null} testId="tl-name-dialog" closeLabel={own('closeWindow')}
        title={dialog?.mode === 'rename' ? own('renameLibraryTitle') : own('newLibraryTitle')}
        onClose={() => vm.setNameDialog(null)}
        footer={{
          cancel: { label: own('cancel'), onPress: () => vm.setNameDialog(null) },
          primary: { label: dialog?.mode === 'rename' ? own('rename') : own('create'), onPress: vm.commitName },
        }}
      >
        <TextField
          testId="tl-name-input" ariaLabel={own('libraryName')} value={dialog?.value ?? ''}
          onChange={value => dialog && vm.setNameDialog({ ...dialog, value })}
        />
      </Dialog>
    </>
  )
}
