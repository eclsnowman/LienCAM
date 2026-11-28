# Boundary measurement

Plan step: P4-machine-session-1120. Baseline: `9cf137bda4ec457e23c7d996358e6cf47e21a8b3`.

Before: AxisDefinition.softLimitMin/softLimitMax supply both travel and controller bounds; MachineConfig.travel is the no-definition/unstated-axis fallback.

After: Optional AxisDefinition.travelMin/travelMax supply app travel; absent endpoints default to existing soft limits. No migration.

## definition

- `src/types/index.ts: machineTravel, machineHomeConvention, definitionStatesAxisSoftLimits, statedTopOfZTravel`
- `src/lib/machine/axisSoftLimitEdit.ts`

## setup

- `src/ui2/machine/MachinePage.tsx`
- `src/ui2/machine/safeZ.ts`
- `src/ui2/machine/capabilities.ts`
- `src/components/machine/definition/useMachineDefinitionPanel.tsx`
- `src/components/machine/definition/AllSettingsTable.tsx`
- `src/components/machine/definition/MachineArea.tsx`
- `src/components/machine/definition/setup/steps/Step2AxesAndTravel.tsx`
- `src/components/modals/MachineLibraryModal.tsx`

## planning

- `src/lib/machine/resolvedMachineMotion.ts`
- `src/lib/program/buildMachineProgram.ts: firstStepOutsideTravel`
- `src/lib/machine/machineSession.ts: file load, file recheck, MDI, toolpath load`
- `src/lib/post/validate.ts: validateProgramFitsMachine`
- `src/lib/machine/machineEnvelope.ts: fitProgramToEnvelope`
- `src/lib/machine/simulatedController.ts`
- `src/lib/program/buildMachineProgram.ts: configured position legs checked against the soft envelope; the fact is stripped from wire moves`

## jogGoto

- `src/lib/machine/heldJog.ts`
- `src/lib/machine/machineSession.ts: installBackend jog wrapper, gotoWorkXYZero`
- `src/components/machine/ControlPage.tsx: attemptGoto`
- `src/lib/machine/pendantMachine.ts`
- `pendant/uccnc-bridge/Machine.cs: JogStart, held-jog watch`
- `pendant/linuxcnc-gateway/gateway.py: call_jogStart`

## homeSetterToolChange

- `src/types/index.ts: machineHomeConvention`
- `src/lib/machine/machineSession.ts: machineHomeForReader, toolSetterPlanContext, definitionMachineZMin/Max, runParkMove, guided park`
- `src/lib/machine/partProbeSearch.ts`
- `src/lib/machine/probeRoutineExpand.ts: pointOutsideEnvelope, planToolSetterMeasure`
- `src/components/machine/ProbingPanel.tsx`
- `src/components/machine/ProbeRoutinesTab.tsx`
- `src/components/machine/ProbeRoutineEditor.tsx`
- `src/lib/gcode/appCommand.ts: native machine-coordinate move translation`
- `src/lib/gcode/reader.ts: configured G28/G30 position legs retain their own boundary fact; intermediate moves use travel`

## otherSpanReaders

- `src/kernel/world/machine.ts: record projection (not a planning consumer)`
- `src/lib/machine/overviewFacts.ts`
- `src/ui2/machine/OverviewPage.tsx`
- `src/ui2/machine/overviewTiles.ts`
- `src/components/viewport/Viewport.tsx`
- `src/ui2/view/BedSceneSync.tsx`
- `src/ui2/view/bedScene.ts`
- `src/ui2/setup/setupWorkflow.ts`

## controllerImportExport

- `src/lib/machine/grbl/settings.ts`
- `src/lib/machine/uccncProfileImport.ts`
- `src/lib/machine/uccncProfileExport.ts`
- `src/lib/machine/machineDefinitionExport.ts`

## Controller writes

UCCNC applyMachineDefinition writes axes softLimitMin/Max and reads them back (Machine.cs maps them to SoftLimitN/P). Profile export also uses soft-limit fields. LinuxCNC gateway reads AXIS MIN_LIMIT/MAX_LIMIT and has no definition/soft-limit write API.
