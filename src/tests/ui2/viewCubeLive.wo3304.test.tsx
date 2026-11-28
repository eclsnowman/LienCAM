// @vitest-environment jsdom
//
// WO-3304 (the owner 10-30): the view cube turns live with the camera, as the classic cube does. The kit cube
// reports clicks and knows nothing of the viewport; the shell hands it the camera's pose and it follows.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ViewCube } from '../../components/kit'
import type { ViewCubePose, ViewPreset } from '../../components/kit'

const LABELS: Record<ViewPreset, string> = { top: 'Top', bottom: 'Bottom', front: 'Front', back: 'Back', left: 'Left', right: 'Right', iso: 'Iso' }

function turnOf(): string {
  const turn = screen.getByTestId('cube').querySelector<HTMLElement>('.kit-viewcube-turn')
  expect(turn, 'the cube has a turning body').not.toBeNull()
  return (turn as HTMLElement).style.transform
}

function pose(first: readonly [number, number, number, number]) {
  let q = first
  const listeners = new Set<() => void>()
  const api: ViewCubePose = { get: () => q, subscribe: n => { listeners.add(n); return () => { listeners.delete(n) } } }
  return { api, move(next: readonly [number, number, number, number]) { q = next; listeners.forEach(l => l()) }, listeners }
}

afterEach(cleanup)

describe('WO-3304 the view cube follows the camera', () => {
  it('turns when the camera pose changes, and stops listening when it goes away', () => {
    const p = pose([0, 0, 0, 1])
    const { unmount } = render(<ViewCube testId="cube" faceLabels={LABELS} onView={() => {}} pose={p.api} />)
    const start = turnOf()
    expect(start).toMatch(/^matrix3d\(/)
    act(() => p.move([Math.SQRT1_2, 0, 0, Math.SQRT1_2]))
    expect(turnOf()).not.toBe(start)
    expect(p.listeners.size).toBe(1)
    unmount()
    expect(p.listeners.size).toBe(0)
  })

  it('draws six faces and a face click still asks for its view', () => {
    const onView = vi.fn()
    render(<ViewCube testId="cube" faceLabels={LABELS} onView={onView} pose={pose([0, 0, 0, 1]).api} />)
    expect(screen.getByTestId('cube').querySelectorAll('.kit-viewcube-face')).toHaveLength(6)
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(onView).toHaveBeenCalledWith('back')
  })
})
