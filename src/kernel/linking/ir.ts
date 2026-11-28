// WO-3026 (alpha.3 A3-12): the 3D lane's move record as the kernel linkers emit it.
// A structural copy of src/cam3d/ir/types.ts IrMove / IrMoveRole (the kernel may not
// import cam3d); the parity test pins the two together, field for field.
import type { LiftReason } from '../../types'

/** The 3D lane's 8 roles (the IR roles today's 3D linkers emit). */
export type IrMoveRole =
  | 'rapid'
  | 'cut'
  | 'plunge'
  | 'ramp'
  | 'lead_in'
  | 'lead_out'
  | 'link'
  | 'stepover'
  | 'finish'

export type IrMove = {
  t: 'rapid' | 'feed' | 'arc'
  x: number
  y: number
  z: number
  f?: number
  i?: number
  j?: number
  cw?: boolean
  role?: IrMoveRole
  preserveLinkGeometry?: true
  /** Unchecked Minimize Z travel: a floor chord proved clear with the full side gap stays down. */
  floorStayDown?: true
  /** An arrival whose pass start is already in material (a sub-cell rim the stock grid
   *  cannot resolve): the leg is the pass's side entry and is published as a cutting link. */
  entersMaterial?: true
  /** Proved non-cutting wall transition; the intervening flight retains the stock gap. */
  linkPhase?: 'departure' | 'arrival'
  /** Spec L6: why a rising travel move lifts (tags only; never geometry). */
  liftReason?: LiftReason
  liftReasonDetail?: string
  /** Spec S1/L6: the stock grid cell (mm) the linker proved this lift's link on (data only). */
  liftProofCellMm?: number
}
