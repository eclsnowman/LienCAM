// B-04 (owner ruling 11-04: B-04, then B-05, then B-06): a feature dialog's formulas.
// Any size on a feature card may hold a parameter name or a formula ('h2', 'height*2+1'). The
// dialog keeps them here by payload field, writes them as the payload's one `expressions` map
// (doc/params/driven.ts), and the replay works the numbers out on every rebuild.
import { useCallback, useState } from 'react'
import {
  checkDrivenExpression,
  dagParamLookup,
  drivenExpressionParamConsumes,
  drivenExpressionsOf,
  drivenExpressionsPatch,
  type DrivenExpressions,
  type FeatureDag,
  type ParamDiag,
} from '../../../doc'
import { textFor } from '../../../i18n'

const words = textFor('ui2-model.wo3310')

/** The one sentence a formula the field cannot use gets (LIENCAM.md rule 11: say why, keep the
 *  text). An unknown name says where parameters are made. */
export function drivenRefusal(diag: ParamDiag): string {
  switch (diag.code) {
    case 'PARAM_UNKNOWN_REFERENCE':
      return words('formulaUnknownName', { name: String(diag.params.name ?? '') })
    case 'PARAM_UNKNOWN_FUNCTION':
      return words('formulaUnknownFunction', { name: String(diag.params.snippet ?? diag.params.name ?? '') })
    case 'PARAM_DIVISION_BY_ZERO':
      return words('formulaDivideByZero')
    default:
      return words('formulaUnreadable')
  }
}

export interface DrivenFields {
  /** The formula bound to `field`, if any. */
  of(field: string): string | undefined
  /** Store raw text for `field` without checking it (the old dialog's own fx box checks on OK). */
  setRaw(field: string, text: string): void
  /**
   * Bind what the operator typed to `field`. It is checked against the part's parameters now: on
   * success the formula is kept, `onValue` gets its value, and null is returned; otherwise the
   * refusal sentence is returned and nothing changes. Null `text` unbinds the field and keeps its
   * last value as a plain number.
   */
  bind(field: string, text: string | null, onValue: (value: number) => void): string | null
  /** The payload patch: `{ expressions }`, or `{}` when no field is bound. `only` limits it to
   *  the fields the feature uses now (an Extrude to a face has no driven distance). */
  patch(only?: (field: string) => boolean): { expressions?: DrivenExpressions }
  /** The parameter node ids the bound formulas reference (extra `consumes`). */
  consumes(only?: (field: string) => boolean): string[]
}

/** Formulas of the feature being made or edited, seeded from its payload. */
export function useDrivenFields(existing: Readonly<Record<string, unknown>> | undefined, dag: Pick<FeatureDag, 'getNode'>): DrivenFields {
  const [expressions, setExpressions] = useState<Record<string, string>>(() => ({ ...(existing === undefined ? {} : drivenExpressionsOf(existing) ?? {}) }))
  const setRaw = useCallback((field: string, text: string) => {
    setExpressions(prev => {
      const next = { ...prev }
      if (text === '') delete next[field]
      else next[field] = text
      return next
    })
  }, [])
  const filtered = (only?: (field: string) => boolean): Record<string, string> => {
    if (only === undefined) return expressions
    const out: Record<string, string> = {}
    for (const [field, source] of Object.entries(expressions)) if (only(field)) out[field] = source
    return out
  }
  return {
    of: field => {
      const source = expressions[field]
      return source === undefined || source.trim() === '' ? undefined : source
    },
    setRaw,
    bind: (field, text, onValue) => {
      if (text === null || text.trim() === '') { setRaw(field, ''); return null }
      const checked = checkDrivenExpression(text, dagParamLookup(dag))
      if (!checked.ok) return drivenRefusal(checked.diag)
      setRaw(field, checked.source)
      onValue(checked.value)
      return null
    },
    patch: only => drivenExpressionsPatch(filtered(only)),
    consumes: only => drivenExpressionParamConsumes(drivenExpressionsPatch(filtered(only)).expressions),
  }
}
