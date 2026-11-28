// Types for compare.mjs: the walk's test imports it, and `tsc -b` under noImplicitAny rejects an
// untyped .mjs import; the adjacent declaration supplies the module types.

export interface WalkCheck {
  id: string
  status: 'PASS' | 'FAIL'
  saw: string
  png: string | null
}

export interface WalkRule {
  expect: 'good' | 'ask'
  intent: string
  row?: string
}

export interface WalkRow extends WalkCheck {
  intent: string
  row?: string
}

export interface WalkResult {
  newlyBroken: WalkRow[]
  stillBroken: WalkRow[]
  fixed: WalkRow[]
  askOwner: WalkRow[]
  noIntent: WalkCheck[]
  passed: number
  total: number
}

export function compareWalk(
  baseline: { checks: Record<string, WalkRule> },
  tonight: readonly WalkCheck[],
  lastNight: readonly { id: string; status: string }[] | null,
): WalkResult

export function morningText(result: WalkResult, at: { commit: string; lastCommit: string; date: string }): string
