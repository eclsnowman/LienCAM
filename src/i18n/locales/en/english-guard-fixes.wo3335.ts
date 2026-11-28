// WO-3335: operator text the hard-coded English guard found outside the catalogue - the
// open-chain refusal and the two jog soft-limit console lines. Wording unchanged.
const englishGuardFixes = {
  openChainRequiresThin: 'An open sketch chain requires Thin open walls.',
  jogAtSoftLimit: 'Jog {{axis}} not sent: {{axis}} is at its soft limit ({{limit}}).',
  jogStoppedAtSoftLimit: 'Jog stopped at the {{axis}} soft limit ({{limit}}).',
  toolLengthOffsetsUnknown: "The tool length change of {{change}} was not applied to {{offsets}} - the controller has not reported that work offset's Z yet. Check those offsets before running in them.",
  toolLengthOffsetsMissed: 'The tool length change of {{change}} did not reach {{offsets}} - the machine did not take that work offset write. Check those offsets before running in them.',
  cycleStartRefused: 'Cycle Start: {{reason}}',
  controllerToolDiffers: 'The controller reports T{{reported}}; T{{tool}} stays the tool in the spindle, as fitted here.',
  zWrittenAsTyped: '{{wcs}} Z was written as typed. Set Z zero with the fitted tool to finish the tool change.',
  zZeroSetInIncomingWcs: 'Z zero set in {{wcs}}, the work offset the next section runs in.',
  // P4-20: the tool-length, tool-change and jog console lines the guard found in machineSession. Wording unchanged.
  toolLengthStageFailed: 'The program could not take the new tool length.',
  toolLengthBoardRefused: 'The board refused the new tool length targets.',
  toolLengthApplied: 'Tool length {{length}} applied. Work offsets unchanged.',
  toolLengthAppliedForTool: 'Tool length {{length}} applied (T{{tool}}). Work offsets unchanged.',
  m6MovingMeasureFirst: 'M{{code}} on line {{line}}: moving to "{{park}}". {{measureFirst}}',
  m6MovingFitAndProbe: 'M{{code}} on line {{line}}: moving to "{{park}}". Fit T{{tool}}; Continue will probe it, apply its measured length and resume the program.',
  toolLengthKept: 'Tool length {{length}} {{unit}} kept.',
  toolLengthKeptForTool: 'Tool length {{length}} {{unit}} kept (T{{tool}}).',
  toolLengthOwnRegister: "Tool length now has its own register, starting at 0.000 mm. If this machine's work Z was set after a tool length was applied (G43 H), set Z zero again before cutting.",
  loadedWaitsFor: 'Loaded {{name}}: waits for {{list}} - set {{list}} to run it.',
  setZZeroForTool: 'Set Z zero for T{{tool}} in {{wcs}}, then press CYCLE START.',
  toolFitted: 'T{{tool}} fitted.',
  startToolChangeMoving: '{{where}}: moving to "{{park}}". Fit T{{tool}}; Continue measures it and starts the program.',
  noToolSetterLength: "No tool setter is set up for tool changes, so each tool's length comes from the Z zero set with it.",
  toolMeasuredProgramStarts: 'T{{tool}} is fitted and measured; its length offset is applied. The program starts.',
  jogStoppedNearSoftLimit: 'Jog {{axis}}{{direction}} stopped near the {{axis}} soft limit.',
  jogStoppedShortOfSoftLimit: 'Jog {{axis}}{{direction}} stopped at machine {{axis}} {{at}}, {{short}} short of the soft limit.',
  toolNotMeasured: 'T{{tool}} was not measured: {{message}}',
  toolMeasuredFirst: "T{{tool}} measured first: contact at {{contact}}. T{{base}}'s length is taken against it.",
  toolMeasuredFirstNextTool: "T{{tool}} measured first: contact at {{contact}}. The next tool's length is taken against it.",
  toolMeasuredApplied: 'T{{tool}} measured; applied {{length}} tool length. Work offsets unchanged.',
  toolMeasuredOffsetsUnchanged: 'T{{tool}} is fitted and measured; its length offset is applied. Work offsets unchanged.',
} as const

export default englishGuardFixes

declare module 'i18next' {
  interface ResourceNamespaceMap {
    'english-guard-fixes.wo3335': typeof englishGuardFixes
  }
}
