// W4: the workflow steps with explicit targets, each through the code a press runs. Import reads
// the given file through the importer the file picker feeds; New operation fills the Operation
// card's draft and presses its Create; Post posts the setup the way Control's Load ▸ Setup posts it
// (the machine's own controller, one program per setup); Send to Control hands Control the setup.
import { useCamStore } from '../../store'
import { linkPartToSetup } from '../../store/slices/setup'
import { importPartFile } from '../setup/importFile'
import {
  cancelOperationCreate, createFromDraft, editLiveDraft, requestOperationCreate, selectLiveDraftLoops, useOperationCreateTarget,
} from '../operation-card/createTarget'
import { CREATE_TYPES } from '../operation-card/commands'
import { postProject, extForConfig } from '../../lib/post'
import { resolveDeclaredController } from '../../lib/machine/machineChoice'
import { safeFilenameComponent, saveFile } from '../../lib/saveFile'
import { namedOperation, namedPart, namedSetup } from './targets'

/** Imports the file as the picker's choice would, into `setupId` when one is named: that setup is
 *  made active first (a new part goes where the person is working), and a setup that lists its
 *  parts gets the new ones linked. Returns the ids of the parts the import added. */
export async function importFileInto(file: File, setupId?: string): Promise<string[]> {
  if (setupId !== undefined) {
    namedSetup(setupId)
    useCamStore.getState().setActiveSetup(setupId)
  }
  const before = new Set(useCamStore.getState().project.geometry.map(g => g.id))
  await importPartFile(file)
  const added = useCamStore.getState().project.geometry.filter(g => !before.has(g.id)).map(g => g.id)
  if (setupId !== undefined) {
    const setup = namedSetup(setupId)
    // a setup with no saved list shows every part already; one with a list gets the new parts
    if (setup.partLinks) for (const partId of added) {
      if (!setup.partLinks.some(l => l.partId === partId)) linkPartToSetup(setupId, { partId, partKind: 'geometry' })
    }
  }
  return added
}

export interface NewOperationInput {
  readonly setupId: string
  readonly opType: string
  readonly toolId?: string
  readonly partId?: string
  readonly loopIds?: readonly string[]
}

/** Makes an operation as the Operation card does when the person picks the type, the tool, the
 *  part and its loops and presses Create. Returns its id. Throws (and closes the card) when Create
 *  would not store it, with the card's reason. */
export function createOperation(input: NewOperationInput): string {
  namedSetup(input.setupId)
  if (!CREATE_TYPES.includes(input.opType)) throw new Error(`${input.opType} is not an operation type the card creates`)
  if (input.toolId !== undefined && !useCamStore.getState().toolLibrary.some(t => t.id === input.toolId)) {
    throw new Error(`no tool with id ${input.toolId}`)
  }
  if (input.partId !== undefined) namedPart(input.partId)
  useCamStore.getState().setActiveSetup(input.setupId)
  requestOperationCreate(input.opType)
  if (input.toolId !== undefined) editLiveDraft('toolId', input.toolId)
  if (input.partId !== undefined) editLiveDraft('params.geometryId', input.partId)
  if (input.loopIds !== undefined) selectLiveDraftLoops(input.loopIds)
  const target = useOperationCreateTarget.getState()
  if (!target) throw new Error('the operation could not be started')
  const result = createFromDraft(target)
  if (!result.ok) {
    cancelOperationCreate()
    throw new Error(result.reason || 'the operation could not be created')
  }
  return result.id
}

/** Regenerates one named operation and waits for it. */
export async function generateOperation(setupId: string, operationId: string): Promise<void> {
  namedOperation(setupId, operationId)
  await useCamStore.getState().computeOperationToolpath(setupId, operationId)
}

export interface PostedProgram {
  readonly filename: string
  readonly gcode: string
}

/** Posts one setup as its own program with the machine's controller, as Control's Load ▸ Setup
 *  does. Throws with the post's own words when it refuses. */
export function postSetupProgram(setupId: string): PostedProgram {
  const setup = namedSetup(setupId)
  const state = useCamStore.getState()
  const project = { ...state.project, toolLibrary: state.toolLibrary }
  const resolution = resolveDeclaredController(project.machine)
  if (!resolution.ok) throw new Error(resolution.reason)
  const ext = extForConfig(resolution.dialect)
  const posted = postProject(project, [setup], resolution.dialect, {
    mode: 'combined', pauseBetweenSetups: false, baseName: setup.name, ext,
    modelRefsVerifiedSinceLoad: state.modelRefsVerifiedSinceLoad,
  })
  const errors = posted.diagnostics.filter(d => d.level === 'error')
  if (!posted.ok || !posted.combined || errors.length > 0) {
    throw new Error(errors.map(d => d.message).join(' ') || 'the setup could not be posted')
  }
  return { filename: `${safeFilenameComponent(setup.name, 'program')}.${ext}`, gcode: posted.combined.gcode }
}

/** Posts the setup and saves the program (the save dialog where the app has one). */
export async function exportSetupProgram(setupId: string): Promise<void> {
  // WO-2332, late QA 11-27: check a reopened project's model references first, as Post does
  if (useCamStore.getState().modelRefsVerifiedSinceLoad !== true) await useCamStore.getState().verifyModelReferences()
  const program = postSetupProgram(setupId)
  await saveFile(program.filename, program.gcode, 'text/plain')
}
