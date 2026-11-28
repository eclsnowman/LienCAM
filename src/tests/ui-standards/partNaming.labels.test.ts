// PART NAMING (spec v1.1, WO-3382: "Every part is a part, never a 'model'"), 11-05: the New UI labels
// that named the part a model now say part, in every locale. The Show card's row is "Parts".
import { describe, expect, it } from 'vitest'
import enShell from '../../i18n/locales/en/ui2-shell.wo3285'
import deShell from '../../i18n/locales/de/ui2-shell.wo3285'
import esShell from '../../i18n/locales/es/ui2-shell.wo3285'
import frShell from '../../i18n/locales/fr/ui2-shell.wo3285'
import enModel from '../../i18n/locales/en/ui2-model.wo3310'
import deModel from '../../i18n/locales/de/ui2-model.wo3310'
import esModel from '../../i18n/locales/es/ui2-model.wo3310'
import frModel from '../../i18n/locales/fr/ui2-model.wo3310'
import enSim from '../../i18n/locales/en/ui2-simulate-view.wo3297'
import deSim from '../../i18n/locales/de/ui2-simulate-view.wo3297'
import esSim from '../../i18n/locales/es/ui2-simulate-view.wo3297'
import frSim from '../../i18n/locales/fr/ui2-simulate-view.wo3297'

// groupModel is NOT here: the Design ribbon group caption names the Model mode (spec line 316), not
// the part, so it stays "Model" (Architect ruling 11-05).
const SHELL = ['showParts', 'showModel', 'actNewModel'] as const
const MODEL = ['searchBrowser', 'modelMenu', 'switchModel', 'chipRollHint'] as const
const SIM = ['showModel', 'tbModel'] as const
const MODEL_WORD = /\b(model|models|modell|modelle|modelo|modelos|modèle|modèles)\b/i

describe('part naming: a part is never a model in the New UI labels', () => {
  it('the Design ribbon group caption names the Model mode and keeps that word', () => {
    expect([enShell.groupModel, deShell.groupModel, esShell.groupModel, frShell.groupModel]).toEqual(['Model', 'Modell', 'Modelo', 'Modèle'])
  })

  it('the Show card row is "Parts" (Teile, Piezas, Pièces)', () => {
    expect([enShell.showParts, deShell.showParts, esShell.showParts, frShell.showParts]).toEqual(['Parts', 'Teile', 'Piezas', 'Pièces'])
  })

  it('no renamed label says model, in any locale', () => {
    const said: string[] = []
    for (const [name, table, keys] of [
      ['shell', [enShell, deShell, esShell, frShell], SHELL],
      ['model', [enModel, deModel, esModel, frModel], MODEL],
      ['simulate', [enSim, deSim, esSim, frSim], SIM],
    ] as const) {
      for (const t of table) for (const k of keys) {
        const v = (t as Record<string, unknown>)[k]
        expect(typeof v, `${name}.${k}`).toBe('string')
        if (MODEL_WORD.test(v as string)) said.push(`${name}.${k}: ${v as string}`)
      }
    }
    expect(said).toEqual([])
  })
})
