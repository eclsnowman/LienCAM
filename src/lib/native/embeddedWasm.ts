// Embedded modules use the same bytes in browsers, desktop and Node workers.
export function embeddedWasmBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64)
  return Uint8Array.from(binary, c => c.charCodeAt(0))
}

// Compilation is shared per worker context; each mutable owner gets an instance.
// A rejected compilation is removed so a later initialization can retry.
const compiled = new Map<string, Promise<WebAssembly.Module> | WebAssembly.Module>()
function instantiate(module: WebAssembly.Module, required: readonly string[], signal?: AbortSignal): WebAssembly.Exports {
  signal?.throwIfAborted()
  const instance = new WebAssembly.Instance(module, {})
  if (!(instance.exports.memory instanceof WebAssembly.Memory) || required.some(name => typeof instance.exports[name] !== 'function')) {
    throw new Error('Embedded native module has incompatible exports')
  }
  signal?.throwIfAborted()
  return instance.exports
}

/** Synchronous geometry callers share the same embedded compilation cache.
 * Instances remain owner-specific; a failed compilation/instance can retry.
 */
export function instantiateEmbeddedWasmSync(base64: string, required: readonly string[], signal?: AbortSignal): WebAssembly.Exports {
  signal?.throwIfAborted()
  const cached = compiled.get(base64)
  const module = cached instanceof WebAssembly.Module ? cached : new WebAssembly.Module(embeddedWasmBytes(base64))
  compiled.set(base64, module)
  return instantiate(module, required, signal)
}
export async function instantiateEmbeddedWasm(base64: string, required: readonly string[], signal?: AbortSignal): Promise<WebAssembly.Exports> {
  signal?.throwIfAborted()
  let pending = compiled.get(base64)
  if (!pending) {
    const request = Promise.resolve(WebAssembly.compile(embeddedWasmBytes(base64)))
    pending = request
    compiled.set(base64, request)
    void request.then(module => { if (compiled.get(base64) === request) compiled.set(base64, module) }, () => {})
    void request.catch(() => { if (compiled.get(base64) === request) compiled.delete(base64) })
  }
  const module = await pending
  return instantiate(module, required, signal)
}
