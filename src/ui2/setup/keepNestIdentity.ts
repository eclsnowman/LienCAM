// Owner 2026-11-08: accepting an edit keeps the nest's name and identity.
import { useCamStore } from '../../store'
import type { NestRecord } from '../../types'

/** The form already removed the original and its owned seeds. Give the accepted candidate
 *  that identity, including its seed ownership and placed 3D links, without another undo step. */
export function keepNestIdentity(original: NestRecord, candidate: NestRecord): void {
  useCamStore.setState(s => ({
    project: {
      ...s.project,
      nests: s.project.nests?.map(n => n.id === candidate.id ? { ...n, id: original.id, name: original.name } : n),
      geometry: s.project.geometry.map(g => g.ownerNestId === candidate.id ? { ...g, ownerNestId: original.id } : g),
      setups: s.project.setups.map(setup => ({ ...setup,
        partLinks: setup.partLinks?.map(link => link.nestPlacement?.nestId === candidate.id
          ? { ...link, nestPlacement: { ...link.nestPlacement, nestId: original.id } } : link),
      })),
    },
  }))
  useCamStore.getState().setSelectedNest(original.id)
}
