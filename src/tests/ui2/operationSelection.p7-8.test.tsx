// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useCamStore } from '../../store'
import { OperationsSection } from '../../ui2/toolpath/OperationsSection'
import { OBJECT_COMMANDS } from '../../ui2/context-menu/objectCommands'
import { clearOperationSelection, operationSelection, useOperationSelection } from '../../ui2/toolpath/operationSelection'
import { browserFrame } from '../../ui2/browser/frameState'
import { makeOp, makeStock, makeTool, makeWcs } from '../post/helpers'

afterEach(() => { cleanup(); clearOperationSelection(); browserFrame.reset() })

it('visible ranges and Ctrl-click groups light exactly the operations that Copy or Move will transfer', () => {
  clearOperationSelection()
  browserFrame.reset()
  useCamStore.setState(s => ({
    toolLibrary: [makeTool()], toolpathBatch: null,
    project: { ...s.project, id: 'selection-p7-8', beds: undefined,
      geometry: [], stocks: [], activeSetupId: 'setup', activeOperationId: 'a',
      setups: [{ id: 'setup', name: 'Setup', notes: '', wcs: makeWcs(), stock: makeStock(),
        operationFolders: [{ id: 'folder', name: 'Folder' }],
        operations: ['a', 'b', 'c'].map(id => makeOp({ id, name: id, status: 'pending', toolpathMoves: undefined, folderId: id === 'b' ? undefined : 'folder' })) },
        { id: 'other', name: 'Other setup', notes: '', wcs: makeWcs(), stock: makeStock(),
          operations: [makeOp({ id: 'd', name: 'd', status: 'pending', toolpathMoves: undefined })] }],
    },
  }))
  render(<OperationsSection />)
  const first = screen.getByTestId('ui2-op-a'), root = screen.getByTestId('ui2-op-b')
  const nextInFolder = screen.getByTestId('ui2-op-c'), other = screen.getByTestId('ui2-op-d')
  // The folder draws a, c before the loose b, although run order is a, b, c.
  fireEvent.click(nextInFolder, { shiftKey: true })
  expect(operationSelection('setup', 'c')).toEqual(['a', 'c'])
  expect(root.getAttribute('aria-selected')).toBe('false')
  fireEvent.click(first, { ctrlKey: true })
  expect(operationSelection('setup', 'c')).toEqual(['c'])
  expect(first.getAttribute('aria-selected')).toBe('false')
  expect(nextInFolder.getAttribute('aria-selected')).toBe('true')
  fireEvent.click(other, { ctrlKey: true })
  expect(operationSelection('other', 'd')).toEqual(['d'])
  expect(first.getAttribute('aria-selected')).toBe('false')
  expect(nextInFolder.getAttribute('aria-selected')).toBe('false')
  expect(other.getAttribute('aria-selected')).toBe('true')
  act(() => {
    OBJECT_COMMANDS.find(command => command.id === 'operation.moveToSetup')!.submenu!({
      workspace: 'toolpath', target: { kind: 'operation', setupId: 'other', operationId: 'd' },
    }).find(entry => entry.id === 'setup')!.run()
  })
  expect(useOperationSelection.getState().ids).toEqual([])
  expect(screen.getByTestId('ui2-op-d').getAttribute('aria-selected')).toBe('true')
})
