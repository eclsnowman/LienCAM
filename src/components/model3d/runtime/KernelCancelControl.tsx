// WO-3300 (UI M2 W2-7a): the kernel Cancel control.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.
import { useText } from '../../../i18n'
import { KERNEL_CANCEL_OFFER_AFTER_MS } from './geometryBoot'
import { useState, useEffect } from 'react'

/** WO-2121: Cancel for the geometry operation that is running, on the status
 *  strip. Shown only while a kernel call has been waiting at least
 *  KERNEL_CANCEL_OFFER_AFTER_MS, so an ordinary 2-6 s operation barely shows
 *  it. Polls rather than re-rendering the page on every kernel call. */
export function KernelCancelControl({ busySince, onCancel }: { busySince: () => number | null; onCancel: () => void }): React.ReactElement | null {
  const workbenchText = useText('sketch-and-model-workbench')
  const [offered, setOffered] = useState(false)
  useEffect(() => {
    const tick = setInterval(() => {
      const since = busySince()
      setOffered(since !== null && Date.now() - since >= KERNEL_CANCEL_OFFER_AFTER_MS)
    }, 500)
    return () => clearInterval(tick)
  }, [busySince])
  if (!offered) return null
  return (
    <button
      type="button"
      className="btn-ghost-sm"
      data-testid="workbench-kernel-cancel"
      data-tooltip={workbenchText('SolidsWorkbenchPage.stopTheGeometryOperationThatIsRunningAndPut')}
      onClick={() => { setOffered(false); onCancel() }}
    >
      {workbenchText('SolidsWorkbenchPage.cancelOperation')}</button>
  )
}
