import { textFor } from '../../../../i18n'
import { splitNumberEntry } from '../../../units/numberEntry'
import type { SketcherOverlaysPort } from './port'

/** A sketch field can define a part parameter only through its host's existing command. */
export function defineNumberEntry(port: SketcherOverlaysPort, raw: string, value: number): string | null {
  const { parameter } = splitNumberEntry(raw)
  if (parameter === undefined) return null
  if (port.defineParameter === undefined) return textFor('sketch-and-model-workbench')('sketchParameters.noParameters')
  return port.defineParameter(parameter, String(value))
}
