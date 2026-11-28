// WO INT-4A-R1 (R1.1), B-04: feature sizes as DRIVING values. The resolver itself lives in
// src/doc/params/driven.ts so the live Model replay and the background replay (src/lib/cam) run
// the very same code; this module keeps the Model screen's edit-time names for it.
import {
  drivenExpressionParamConsumes,
  drivenExpressionRefs,
  parseExpression,
  ParamParseError,
  type DrivenExpressions,
  type ParamDiag,
} from '../../../doc'

export { resolveDrivenField, resolveDrivenPayload, type DrivenFieldResult } from '../../../doc'

export interface FeatureExpressionValidation {
  ok: boolean
  diag?: ParamDiag
}

/** Edit-time validation only: a malformed formula is rejected before anything commits. */
export function validateFeatureExpression(source: string): FeatureExpressionValidation {
  try {
    parseExpression(source)
    return { ok: true }
  } catch (e) {
    if (e instanceof ParamParseError) return { ok: false, diag: e.diagnostic }
    throw e
  }
}

/** Parameter names a feature's formulas reference, sorted and deduped. */
export function featureExpressionRefs(expressions: DrivenExpressions | undefined): string[] {
  return drivenExpressionRefs(expressions)
}

/** The parameter node ids a feature's formulas need it to also `consume`. */
export function featureExpressionParamConsumes(expressions: DrivenExpressions | undefined): string[] {
  return drivenExpressionParamConsumes(expressions)
}
