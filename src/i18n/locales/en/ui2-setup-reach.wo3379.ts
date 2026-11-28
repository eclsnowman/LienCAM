// WO-3379: English words of the Setup card's reach check (faces the cutter cannot reach from this side).

const ui2SetupReach = {
  section: 'Reach',
  show: 'Show unreachable faces',
  count_one: '{{count}} face needs another side',
  count_other: '{{count}} faces need another side',
  none: 'Every face reachable from the top',
  explanation: 'Tint faces a cutter from the top cannot reach: undercuts or faces needing a flip.',
}

export default ui2SetupReach

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'ui2-setup-reach.wo3379': typeof ui2SetupReach
  }
}
