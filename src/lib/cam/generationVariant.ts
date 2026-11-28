import type { Operation } from '../../types'

// Composition roots name a selected method independently of the engine router.
// An absent variant keeps the established persisted generation claim unchanged.
const variants = new Map<Operation['type'], string>()

export function setGenerationVariant(type: Operation['type'], variant: string | undefined): void {
  if (variant === undefined) variants.delete(type)
  else variants.set(type, variant)
}

export const generationVariantFor = (type: Operation['type']): string | undefined => variants.get(type)
