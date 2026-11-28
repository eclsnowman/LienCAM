// WO-3283 (UI M2 W1-F): every operation type's parameter schema, by the operation type id the
// store uses. WO-3295: the list is collected from the schema files themselves (this folder, 2d/
// and 3d/), so a lane that declares a schema in its own file adds it without an edit here. Any
// export a file declares through defineOpSchema is a schema; other exports are ignored.
import { isDeclaredSchema, type OpSchema } from '..'
import { POCKET_SCHEMA } from './pocket'

export { POCKET_SCHEMA }

const FILES = import.meta.glob<Readonly<Record<string, unknown>>>(['./*.ts', './2d/*.ts', './3d/*.ts', '!./index.ts'], { eager: true })

/** The schemas the given modules declare, keyed by operation type (first declaration wins, in
 *  file-path order, so the list does not depend on load order). */
export function collectSchemas(modules: Readonly<Record<string, Readonly<Record<string, unknown>>>>): ReadonlyMap<string, OpSchema> {
  const out = new Map<string, OpSchema>()
  for (const path of Object.keys(modules).sort()) {
    for (const value of Object.values(modules[path])) {
      if (isDeclaredSchema(value) && !out.has(value.opType)) out.set(value.opType, value)
    }
  }
  return out
}

const SCHEMAS = collectSchemas(FILES)

/** The schema for an operation type, or undefined while that type has none yet. */
export function schemaFor(opType: string): OpSchema | undefined {
  return SCHEMAS.get(opType)
}

/** Every declared schema, by operation type. */
export function allSchemas(): ReadonlyMap<string, OpSchema> {
  return SCHEMAS
}
