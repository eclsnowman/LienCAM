// WO-3469: URL imports ship one copy of each existing file, outside the JS bundle.
// STEP sources stay in examples/workholding for download; the picker needs only STL reuse files.
import low from '../../../examples/workholding/low-profile-vise-200/low-profile-vise-200.workholding.json?url'
import mini from '../../../examples/workholding/mini-vise-200/mini-vise-200.workholding.json?url'
import modular128 from '../../../examples/workholding/modular-vise-128/modular-vise-128.workholding.json?url'
import modular134 from '../../../examples/workholding/modular-vise-134/modular-vise-134.workholding.json?url'
import inch from '../../../examples/workholding/single-station-vise-inch/single-station-vise-inch.workholding.json?url'
import metric from '../../../examples/workholding/single-station-vise-metric/single-station-vise-metric.workholding.json?url'
import screw from '../../../examples/workholding/screw-vise-163/screw-vise-163.workholding.json?url'
import { importWorkholdingFromFile } from '../../components/workholding/WorkholdingReuse'

const entry = <const Id extends string>(id: Id, url: string) => ({ id, url, picture: `${import.meta.env.BASE_URL}starter-vises/${id}.png` })
export const STARTER_VISES = [
  entry('low-profile-vise-200', low), entry('mini-vise-200', mini),
  entry('modular-vise-128', modular128), entry('modular-vise-134', modular134),
  entry('single-station-vise-inch', inch), entry('single-station-vise-metric', metric),
  entry('screw-vise-163', screw),
] as const
export type StarterVise = (typeof STARTER_VISES)[number]

/** The very same store, drawing and selection route as importing the shipped file by hand. */
export async function placeStarterVise(vise: StarterVise): Promise<string | null> {
  const response = await fetch(vise.url)
  if (!response.ok) throw new Error(`Starter vise: ${response.status}`)
  return importWorkholdingFromFile(new File([await response.text()], `${vise.id}.workholding.json`, { type: 'application/json' }))
}

let anchor: HTMLElement | null = null
const listeners = new Set<() => void>()
const changed = () => { for (const listener of listeners) listener() }
export const starterVisePicker = {
  open(): void {
    anchor = document.querySelector<HTMLElement>('[data-testid="ui2-group-setup-workholding"]')
      ?? document.querySelector<HTMLElement>('[data-testid="ui2-ribbon"]')
    changed()
  },
  close(): void { anchor = null; changed() },
  snapshot: () => anchor,
  subscribe(listener: () => void): () => void { listeners.add(listener); return () => { listeners.delete(listener) } },
}
