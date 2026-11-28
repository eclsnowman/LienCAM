// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { useCamStore } from '../../store'
import { openProjectText } from '../../lib/projectOpen/actions'
import { useProjectPicker } from '../../lib/projectOpen/picker'
import { captureProjectThumbnail } from '../../lib/projectOpen/thumbnail'
import { StartWindow } from '../../ui2/home/StartWindow'
import { noteJob, resetJobLedgerForTest } from '../../ui2/home/jobLedger'
import { jobSummary } from '../../ui2/home/tabHomeModel'
import { setHomeAtStart } from '../../ui2/home/homeModel'

const file = readFileSync('Example Projects/Adaptive Clearing Shapes.camproject', 'utf8')
const picture = 'data:image/png;base64,YQ=='
let nextId = 0
beforeEach(async () => {
  localStorage.clear()
  resetJobLedgerForTest()
  vi.stubGlobal('liencamHost', undefined)
  setHomeAtStart(false)
  await useCamStore.getState().loadProjectFromFile(JSON.stringify({ ...JSON.parse(file), id: `preview-${++nextId}` }))
  useCamStore.setState({ activeModal: null, machineChoiceRequired: false })
})
afterEach(() => {
  cleanup()
  useProjectPicker.getState().close()
  document.querySelectorAll('canvas, .ui2-dhome-pic').forEach(c => c.remove())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
function viewport() {
  const source = document.createElement('canvas')
  source.width = 640; source.height = 400
  vi.spyOn(source, 'getBoundingClientRect').mockReturnValue({ width: 640, height: 400 } as DOMRect)
  document.body.append(source)
  const drawImage = vi.fn()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect: vi.fn(), drawImage } as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(picture)
  return { source, drawImage }
}
async function homePicture() {
  const project = useCamStore.getState().project
  noteJob(jobSummary(project, new Date()))
  act(() => useProjectPicker.getState().show('recent'))
  render(<StartWindow />)
  await waitFor(() => expect(screen.getAllByTestId('ui2-start-job')[0].querySelector('img')?.getAttribute('src')).toBe(picture))
}
it('browser Save carries the captured picture to its Home card without a desktop host', async () => {
  viewport()
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: vi.fn(() => 'blob:project'), revokeObjectURL: vi.fn() }))
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  expect(await useCamStore.getState().saveProjectToFile()).toBe('saved')
  await homePicture()
})
it('browser Open carries the file-only picture to Home and keeps it outside authored project data', async () => {
  await openProjectText(JSON.stringify({ ...useCamStore.getState().project, thumbnail: picture }))
  expect(useCamStore.getState().project).not.toHaveProperty('thumbnail')
  await homePicture()
})
it('copies a freshly painted viewport synchronously, without a resize or animation-frame wait', async () => {
  const { source, drawImage } = viewport()
  let painted = false
  source.addEventListener('liencam:capture-preview', () => { painted = true })
  drawImage.mockImplementation(() => { expect(painted).toBe(true) })
  const resize = vi.fn()
  window.addEventListener('resize', resize)
  const frame = vi.spyOn(window, 'requestAnimationFrame')
  try {
    expect(await captureProjectThumbnail()).toBe(picture)
    expect(drawImage).toHaveBeenCalled()
    expect(resize).not.toHaveBeenCalled()
    expect(frame).not.toHaveBeenCalled()
  } finally { window.removeEventListener('resize', resize) }
})

it('keeps a loaded picture when Save runs with no visible viewport', async () => {
  await openProjectText(JSON.stringify({ ...useCamStore.getState().project, thumbnail: picture }))
  const saveFile = vi.fn(async (_name: string, _text: string | Uint8Array) => 'download')
  vi.stubGlobal('liencamHost', { saveFile })
  expect(await useCamStore.getState().saveProjectToFile()).toBe('saved')
  expect(JSON.parse(String(saveFile.mock.calls[0][1])).thumbnail).toBe(picture)
})
it('a failed picture capture never prevents Save', async () => {
  viewport()
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(() => { throw new Error('Lost context') })
  vi.stubGlobal('liencamHost', { saveFile: vi.fn(async () => 'download') })
  expect(await useCamStore.getState().saveProjectToFile()).toBe('saved')
})

it('uses the rendered Design home part picture when its viewport is hidden', async () => {
  const { source, drawImage } = viewport()
  Object.defineProperty(source, 'checkVisibility', { value: (options?: { checkVisibilityCSS?: boolean }) => !options?.checkVisibilityCSS })
  const card = document.createElement('span')
  card.className = 'ui2-dhome-pic'
  card.innerHTML = `<img src="${picture}">`
  document.body.append(card)
  expect(await captureProjectThumbnail()).toBe(picture)
  expect(drawImage).not.toHaveBeenCalled()
})
it('copies a 2D Design home outline without asynchronous SVG decoding', async () => {
  const card = document.createElement('span')
  card.className = 'ui2-dhome-pic'
  card.innerHTML = '<svg viewBox="0 0 100 64"><polygon points="5,5 95,5 95,59 5,59" /></svg>'
  document.body.append(card)
  const stroke = vi.fn()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    fillRect: vi.fn(), scale: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(), stroke,
  } as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(picture)
  expect(await captureProjectThumbnail()).toBe(picture)
  expect(stroke).toHaveBeenCalledOnce()
})
