// B-04: which parameters a feature consumes follows from its formulas (doc/params/driven.ts), so
// every route that writes a feature (a dialog, an accepted preview, an agent edit) keeps a
// parameter edit reaching the features it drives. A feature with no formula and no parameter in
// its consumes is returned unchanged, byte for byte.
import { drivenExpressionParamConsumes, drivenExpressionsOf, isParamNodeId } from '../../../doc'

export function drivenConsumes(consumes: readonly string[], payload: Readonly<Record<string, unknown>>): string[] {
  const expressions = drivenExpressionsOf(payload)
  if (expressions === undefined && !consumes.some(isParamNodeId)) return [...consumes]
  let wanted: string[]
  try {
    wanted = drivenExpressionParamConsumes(expressions)
  } catch {
    // a malformed formula names nothing; the replay reports it by name
    wanted = []
  }
  return [...new Set([...consumes.filter(id => !isParamNodeId(id)), ...wanted])]
}
