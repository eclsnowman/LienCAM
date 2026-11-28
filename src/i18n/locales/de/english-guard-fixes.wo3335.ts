// WO-3335: German, machine-translated and checked against the glossary.
import type { Translation } from '../../index'

const englishGuardFixes: Translation<'english-guard-fixes.wo3335'> = {
  openChainRequiresThin: "Eine offene Skizzenkette erfordert dünne offene Wände.",
  jogAtSoftLimit: "Tippen {{axis}} nicht gesendet: {{axis}} steht an seiner Softwaregrenze ({{limit}}).",
  jogStoppedAtSoftLimit: "Tippen an der Softwaregrenze {{axis}} gestoppt ({{limit}}).",
  toolLengthOffsetsUnknown: "Die Werkzeuglängenänderung von {{change}} wurde nicht auf {{offsets}} angewendet - die Steuerung hat das Z dieser Nullpunktverschiebung noch nicht gemeldet. Prüfen Sie diese Verschiebungen, bevor Sie darin arbeiten.",
  toolLengthOffsetsMissed: "Die Werkzeuglängenänderung von {{change}} hat {{offsets}} nicht erreicht - die Maschine hat diesen Schreibvorgang der Nullpunktverschiebung nicht übernommen. Prüfen Sie diese Verschiebungen, bevor Sie darin arbeiten.",
  cycleStartRefused: "NC-Start: {{reason}}",
  controllerToolDiffers: "Die Steuerung meldet T{{reported}}; T{{tool}} bleibt das Werkzeug in der Spindel, wie hier eingesetzt.",
}

export default englishGuardFixes
