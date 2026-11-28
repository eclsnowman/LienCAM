import { createServer, type AddressInfo } from 'node:net'

/** Let the OS choose a free test port; the capture helper still enforces strictPort
 * and refuses any server that answers before its own child starts. */
export function unusedCapturePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const port = (probe.address() as AddressInfo).port
      probe.close(error => error ? reject(error) : resolve(port))
    })
  })
}
