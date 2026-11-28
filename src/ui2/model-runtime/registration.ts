// WO-3300 (UI M2 W2-7a): the Model tools as command-registry commands, declared in the app's registry
// so the Model ribbon and cards (WO-3310) and command search find them. The commands themselves, and
// what each one does, are the scene runtime's (components/model3d/runtime/modelRuntimeCommands.ts).
import type { WorkspaceRegistration } from '../registry'
import { MODEL_IMAGE_COMMAND, MODEL_INSPECT_COMMANDS, MODEL_TOOL_COMMANDS } from '../../components/model3d/runtime/modelRuntimeCommands'

export const registration: WorkspaceRegistration = {
  owner: 'model-runtime',
  // Design tree gaps (11-01): and the Inspect tools (Measure, Section, Mass, Appearance, Parameters)
  commands: [...MODEL_TOOL_COMMANDS, ...MODEL_INSPECT_COMMANDS, MODEL_IMAGE_COMMAND],
}
