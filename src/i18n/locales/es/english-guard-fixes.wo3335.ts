// WO-3335: Spanish, machine-translated and checked against the glossary.
import type { Translation } from '../../index'

const englishGuardFixes: Translation<'english-guard-fixes.wo3335'> = {
  openChainRequiresThin: "Una cadena de croquis abierta requiere paredes abiertas finas.",
  jogAtSoftLimit: "Avance {{axis}} no enviado: {{axis}} está en su límite de software ({{limit}}).",
  jogStoppedAtSoftLimit: "Avance detenido en el límite de software {{axis}} ({{limit}}).",
  toolLengthOffsetsUnknown: "El cambio de longitud de herramienta de {{change}} no se aplicó a {{offsets}}: el controlador aún no ha informado la Z de ese desfase de trabajo. Compruebe esos desfases antes de trabajar en ellos.",
  toolLengthOffsetsMissed: "El cambio de longitud de herramienta de {{change}} no llegó a {{offsets}}: la máquina no aceptó esa escritura del desfase de trabajo. Compruebe esos desfases antes de trabajar en ellos.",
  cycleStartRefused: "Inicio de ciclo: {{reason}}",
  controllerToolDiffers: "El controlador informa T{{reported}}; T{{tool}} sigue siendo la herramienta en el husillo, tal como se colocó aquí.",
}

export default englishGuardFixes
