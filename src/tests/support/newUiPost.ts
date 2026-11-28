import { act, fireEvent, screen } from '@testing-library/react'
import { useCamStore } from '../../store'
import { POST_COMMANDS } from '../../ui2/post/commands'

/** Choose the output scope explicitly (the New UI starts on separate files), then reveal the fields exercised. */
export function openPostCard(mode: 'combined' | 'separate' = 'combined'): void {
  act(() => useCamStore.getState().openModal('post-process'))
  revealPostDetails()
  const output = screen.queryByTestId(`post-output-${mode}`)
  if (output) fireEvent.click(output)
}

export function revealPostDetails(): void {
  const preview = screen.queryByTestId('post-view') as HTMLDetailsElement | null
  if (preview && !preview.open) fireEvent.click(screen.getByTestId('post-view-toggle'))
  for (let pass = 0; pass < 3; pass++) {
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-testid="post-card"] .kit-section-header[aria-expanded="false"]')) {
      fireEvent.click(button)
    }
  }
}

/** The New UI post picker is a kit Select around a native select, not a popup listbox. */
export function postSelect(): HTMLSelectElement {
  return screen.getByTestId('post-definition-select').querySelector('select')!
}
export function choosePost(id: string): void {
  fireEvent.change(postSelect(), { target: { value: id } })
}
export function selectedPostLabel(): string {
  return postSelect().selectedOptions[0]?.textContent ?? ''
}

/** File-menu and ribbon commands share these production actions with the Post card. */
export function runPostCommand(id: string): void {
  const command = POST_COMMANDS.find(c => c.id === id)
  if (!command) throw new Error(`Unknown Post command: ${id}`)
  act(() => { void command.run({ workspace: 'toolpath' }) })
}

export function postSetupRows(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('.ui2-post-scope-setup'))
}
export function postSetupCheckbox(row: HTMLElement): HTMLInputElement {
  return row.querySelector<HTMLInputElement>('.ui2-post-scope-row input[type="checkbox"]')!
}
