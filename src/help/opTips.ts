import type { OperationType } from '../types'
import type { MessageKey } from '../notices/types'

// P11-11: a two-sentence hover tip for every operation (what it does, when to use it). The words
// live in src/i18n/locales/<lang>/op-tips.p11-11.ts; plain shop words, never other software.
export const OP_TIPS_AREA = 'op-tips.p11-11'

/** The message key of an operation type's hover tip. */
export const opTipKey = (opType: OperationType | string): MessageKey => `${OP_TIPS_AREA}:${opType}` as MessageKey
