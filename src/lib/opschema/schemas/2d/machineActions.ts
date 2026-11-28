// WO-3295: the machine actions in the operation list: Operator stop (its message) and Run macro
// (the macro, picked from the machine's program-callable macros by the card's macro slot). The
// name is the card's title field, as for every operation. Keys are fields of the stored action.
import { defineOpSchema, type ParamDecl } from '../..'
import { help, label } from './shared'

/** The macro field is drawn by the card (its choices are the machine's callable macros). */
export const RUN_MACRO_KEY = 'macroId'

const message: ParamDecl = {
  key: 'message', type: 'text', default: '', labelKey: label('stopMessage'), helpKey: help('stopMessage'), group: 'options',
}
const macro: ParamDecl = {
  key: RUN_MACRO_KEY, type: 'text', default: '', labelKey: label('macro'), helpKey: help('macro'), group: 'options',
}

export const OPERATOR_STOP_SCHEMA = defineOpSchema({ opType: 'operator_stop', params: [message] })
export const RUN_MACRO_SCHEMA = defineOpSchema({ opType: 'run_macro', params: [macro] })
