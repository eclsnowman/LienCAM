// Owner 11-18 (#1288): the Setup card and the operation cards open ONE section at a time. A test that
// reads a field opens that field's section first, as the operator does: this clicks the folded
// section headers one by one (opening one folds the other) until the element is drawn, and opens a
// folded Advanced section inside the open one too. It never makes anything pass on its own: when no
// section holds the element, the test's own query still fails.
import { act, fireEvent, screen } from '@testing-library/react'

export { resetOneOpenSections } from '../../components/kit/surfaces/oneOpen'

const present = (testId: string) => screen.queryByTestId(testId) !== null

const click = (button: Element) => act(() => { fireEvent.click(button) })

const folded = (root: ParentNode) => [...root.querySelectorAll<HTMLButtonElement>('.kit-section-header[aria-expanded="false"]')]
  .filter(header => !header.closest('.kit-section')?.parentElement?.closest('.kit-section-body'))

/** Open the card section that draws `testId` (no-op when it is already drawn). */
export function openSectionWith(testId: string): void {
  if (present(testId)) return
  const tried = new Set<string>()
  for (let round = 0; round < 12; round++) {
    const next = folded(document).find(h => !tried.has(sectionKey(h)))
    if (!next) return
    tried.add(sectionKey(next))
    click(next)
    if (present(testId)) return
    // an Advanced section inside the section just opened
    const body = next.closest('.kit-section')?.querySelector('.kit-section-body')
    for (const inner of body ? [...body.querySelectorAll<HTMLButtonElement>('.kit-section-header[aria-expanded="false"]')] : []) {
      click(inner)
      if (present(testId)) return
    }
  }
}

/** Open the section that draws `testId`, then get it (throws as getByTestId does when it is absent). */
export function shown(testId: string): HTMLElement {
  openSectionWith(testId)
  return screen.getByTestId(testId)
}

function sectionKey(header: Element): string {
  const section = header.closest<HTMLElement>('.kit-section')
  return section?.dataset.testid ?? header.textContent ?? ''
}

/** Open a card section by its own test id (no-op when it is open). */
export function openSection(sectionTestId: string): void {
  const section = screen.getByTestId(sectionTestId)
  if (section.dataset.open === 'true') return
  const header = section.querySelector(':scope > .kit-section-header, :scope > .kit-section-head > .kit-section-header')
  if (header) click(header)
}
