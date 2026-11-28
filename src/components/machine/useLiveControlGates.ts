import { useLayoutEffect, useRef } from 'react'
import { useMachineControl } from '../../store/machineControlStore'

export interface LiveControlGate {
  disabled: boolean
  refusal: string | null
  allowed: boolean
}

// Native disabled is authoritative immediately. Restyling all of Control's
// decorated buttons together must not consume the first live DRO frame.
const pendingAppearance = new Set<HTMLButtonElement>()
let appearanceFrame = 0
let appearanceTimer: ReturnType<typeof setTimeout> | undefined
function paintAvailability() {
  appearanceTimer = undefined
  for (const node of [...pendingAppearance].slice(0, 4)) {
    pendingAppearance.delete(node)
    if (node.isConnected) node.toggleAttribute('data-gate-disabled-painted', node.disabled)
  }
  if (pendingAppearance.size) appearanceFrame = requestAnimationFrame(() => {
    appearanceFrame = 0
    appearanceTimer = setTimeout(paintAvailability, 0)
  })
}
function syncAvailabilityAppearance(node: HTMLButtonElement, defer: boolean) {
  if (!node.hasAttribute('data-gate-paint')) return
  if (node.hasAttribute('data-gate-disabled-painted') === node.disabled) {
    pendingAppearance.delete(node)
    return
  }
  if (!defer || !node.disabled || typeof requestAnimationFrame !== 'function') {
    pendingAppearance.delete(node)
    node.toggleAttribute('data-gate-disabled-painted', node.disabled)
    return
  }
  pendingAppearance.add(node)
  if (!appearanceFrame && appearanceTimer === undefined) appearanceFrame = requestAnimationFrame(() => {
    appearanceFrame = requestAnimationFrame(() => { appearanceFrame = 0; appearanceTimer = setTimeout(paintAvailability, 0) })
  })
}

/** Button availability is a direct DOM readout, like the DRO. A lifecycle edge
 * must not rebuild the panel that owns a button. Commands still use the session's
 * authorization at invocation; getters also give local handlers the current gate. */
export function useLiveControlGates<K extends string>(read: () => Record<K, LiveControlGate>) {
  const initial = read()
  const values = useRef(initial)
  values.current = initial
  const nodes = useRef(new Map<HTMLButtonElement, { key: K; tip?: (gate: LiveControlGate) => string }>())
  const proxies = useRef(new Map<K, LiveControlGate>())
  const sync = () => {
    values.current = read()
    const state = useMachineControl.getState()
    const deferAppearance = !state.singleBlock && (state.job.phase === 'ready' || state.job.phase === 'streaming')
      && (state.machineState === 'run' || (state.job.phase === 'streaming' && state.machineState === 'idle'))
    for (const [node, { key, tip }] of nodes.current) {
      const gate = values.current[key]
      if (node.disabled !== gate.disabled) node.disabled = gate.disabled
      syncAvailabilityAppearance(node, deferAppearance)
      if (tip) {
        const text = tip(gate)
        if (node.getAttribute('data-tooltip') !== text) node.setAttribute('data-tooltip', text)
      }
    }
  }
  // Any other shown fact (locale, configuration, latch, route) causes the owning
  // component's existing narrow subscription to render and refresh this effect.
  useLayoutEffect(() => {
    sync()
    return useMachineControl.subscribe((next, previous) => {
      if (next.machineState !== previous.machineState || next.job.phase !== previous.job.phase
        || next.connectionPhase !== previous.connectionPhase) sync()
    })
  })
  return {
    gate(key: K): LiveControlGate {
      let proxy = proxies.current.get(key)
      if (!proxy) {
        proxy = new Proxy({} as LiveControlGate, { get: (_target, field) => values.current[key][field as keyof LiveControlGate] })
        proxies.current.set(key, proxy)
      }
      return proxy
    },
    bind(key: K, tip?: (gate: LiveControlGate) => string) {
      return (node: HTMLButtonElement | null) => {
        if (!node) return
        // Keep disabled out of React props: a stale true prop suppresses synthetic clicks
        // after a direct DOM re-enable. Native disabled semantics remain on the element.
        node.disabled = values.current[key].disabled
        if (!node.hasAttribute('data-gate-paint') && node.closest('[data-ui2]')) {
          node.setAttribute('data-gate-paint', '')
          node.toggleAttribute('data-gate-disabled-painted', node.disabled)
        }
        nodes.current.set(node, { key, tip })
        // A re-render detaches and reattaches the same node. Leave a queued paint in place:
        // dropping it here left a disabled button looking live for the whole run.
        // paintAvailability skips a node that has left the page.
        return () => { nodes.current.delete(node) }
      }
    },
  }
}
