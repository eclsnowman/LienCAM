// Compatibility entry: shared motion semantics cross the kernel registry boundary.
export {
  motionRoleClass, STOCK_CUTTING_BY_ROLE, isStockCuttingRole, MOVE_MOTION_BY_ROLE,
  moveMotionForRole, effectiveMoveMotion, effectiveMoveRole, type MoveMotion,
} from '../cam/operationManifest'
