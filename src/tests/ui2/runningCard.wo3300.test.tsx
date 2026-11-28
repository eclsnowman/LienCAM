// @vitest-environment jsdom
//
// WO-3300: an open dialog's card is published while the dialog is mounted, also under StrictMode,
// which mounts, unmounts and mounts again in development (the real app runs that way).
import { StrictMode } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { getRunningCard, usePublishRunningCard } from '../../components/model3d/runtime/runningCard'

function Dialog() {
  usePublishRunningCard({ kind: 'extrude', sections: [], setField: () => {}, apply: () => {}, cancel: () => {} })
  return null
}

afterEach(cleanup)

describe('WO-3300 running card', () => {
  it('stays published under StrictMode and is withdrawn on unmount', () => {
    render(<StrictMode><Dialog /></StrictMode>)
    expect(getRunningCard()?.kind).toBe('extrude')
    cleanup()
    expect(getRunningCard()).toBeNull()
  })
})
