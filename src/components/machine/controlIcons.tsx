// WO-3395 (C2, W5 prep miss list): the Control panels' icons. In the New UI each draws the matching
// chrome glyph (kit/actions/chromeGlyphs.ts: monochrome, the current colour, a 1.5 stroke on the 16
// grid), so Control shows one icon look with the other three workspaces. The Classic UI keeps the
// stock icons it has always drawn. Every Control file imports its icons from here, by the same names.
import {
  AlertTriangle as StockAlertTriangle,
  ArrowDown as StockArrowDown,
  ArrowDownToLine as StockArrowDownToLine,
  ArrowUp as StockArrowUp,
  ArrowUpToLine as StockArrowUpToLine,
  Check as StockCheck,
  ChevronDown as StockChevronDown,
  ChevronRight as StockChevronRight,
  ChevronUp as StockChevronUp,
  CircleCheck as StockCircleCheck,
  CircleHelp as StockCircleHelp,
  CircleOff as StockCircleOff,
  CirclePause as StockCirclePause,
  CirclePlay as StockCirclePlay,
  CircleStop as StockCircleStop,
  Copy as StockCopy,
  Cpu as StockCpu,
  Crosshair as StockCrosshair,
  Droplets as StockDroplets,
  Eye as StockEye,
  EyeOff as StockEyeOff,
  Fan as StockFan,
  FileSearch as StockFileSearch,
  FileUp as StockFileUp,
  FolderGit2 as StockFolderGit2,
  Gamepad2 as StockGamepad2,
  Home as StockHome,
  Hourglass as StockHourglass,
  Info as StockInfo,
  Link2 as StockLink2,
  Link2Off as StockLink2Off,
  MessageCircleQuestion as StockMessageCircleQuestion,
  Mountain as StockMountain,
  NotebookPen as StockNotebookPen,
  OctagonX as StockOctagonX,
  ParkingSquare as StockParkingSquare,
  Pencil as StockPencil,
  Plug as StockPlug,
  PlugZap as StockPlugZap,
  Plus as StockPlus,
  RefreshCw as StockRefreshCw,
  Replace as StockReplace,
  RotateCcw as StockRotateCcw,
  Scan as StockScan,
  Search as StockSearch,
  Settings as StockSettings,
  Settings2 as StockSettings2,
  SkipBack as StockSkipBack,
  SkipForward as StockSkipForward,
  Smartphone as StockSmartphone,
  SquareParking as StockSquareParking,
  SquarePen as StockSquarePen,
  Star as StockStar,
  Trash2 as StockTrash2,
  Unlock as StockUnlock,
  Upload as StockUpload,
  X as StockX,
} from 'lucide-react'
import { memo } from 'react'
import { newUiIcon } from '../ui/newUiIcon'

const controlIcon: typeof newUiIcon = (...args) => memo(newUiIcon(...args)) as ReturnType<typeof newUiIcon>

export const AlertTriangle = controlIcon((p, r) => <StockAlertTriangle ref={r} {...p} />, 'warn')
export const ArrowDown = controlIcon((p, r) => <StockArrowDown ref={r} {...p} />, 'arrow-down')
export const ArrowDownToLine = controlIcon((p, r) => <StockArrowDownToLine ref={r} {...p} />, 'to-bottom')
export const ArrowUp = controlIcon((p, r) => <StockArrowUp ref={r} {...p} />, 'arrow-up')
export const ArrowUpToLine = controlIcon((p, r) => <StockArrowUpToLine ref={r} {...p} />, 'to-top')
export const Check = controlIcon((p, r) => <StockCheck ref={r} {...p} />, 'check')
export const ChevronDown = controlIcon((p, r) => <StockChevronDown ref={r} {...p} />, 'down')
export const ChevronRight = controlIcon((p, r) => <StockChevronRight ref={r} {...p} />, 'right')
export const ChevronUp = controlIcon((p, r) => <StockChevronUp ref={r} {...p} />, 'up')
export const CircleCheck = controlIcon((p, r) => <StockCircleCheck ref={r} {...p} />, 'circle-check')
export const CircleHelp = controlIcon((p, r) => <StockCircleHelp ref={r} {...p} />, 'help')
export const CircleOff = controlIcon((p, r) => <StockCircleOff ref={r} {...p} />, 'circle-off')
export const CirclePause = controlIcon((p, r) => <StockCirclePause ref={r} {...p} />, 'circle-pause')
export const CirclePlay = controlIcon((p, r) => <StockCirclePlay ref={r} {...p} />, 'circle-play')
export const CircleStop = controlIcon((p, r) => <StockCircleStop ref={r} {...p} />, 'circle-stop')
export const Copy = controlIcon((p, r) => <StockCopy ref={r} {...p} />, 'copy')
export const Cpu = controlIcon((p, r) => <StockCpu ref={r} {...p} />, 'cpu')
export const Crosshair = controlIcon((p, r) => <StockCrosshair ref={r} {...p} />, 'crosshair')
// Architect 11-04: the spindle and coolant pairs each draw two different pictures in the New UI
export const SpindleCw = controlIcon((p, r) => <StockFan ref={r} {...p} />, 'spindle-cw')
export const SpindleCcw = controlIcon((p, r) => <StockFan ref={r} {...p} />, 'spindle-ccw')
export const CoolantMist = controlIcon((p, r) => <StockDroplets ref={r} {...p} />, 'mist')
export const CoolantFlood = controlIcon((p, r) => <StockDroplets ref={r} {...p} />, 'flood')
export const Droplets = controlIcon((p, r) => <StockDroplets ref={r} {...p} />, 'drops')
export const Eye = controlIcon((p, r) => <StockEye ref={r} {...p} />, 'eye')
export const EyeOff = controlIcon((p, r) => <StockEyeOff ref={r} {...p} />, 'eye-off')
export const Fan = controlIcon((p, r) => <StockFan ref={r} {...p} />, 'fan')
export const FileSearch = controlIcon((p, r) => <StockFileSearch ref={r} {...p} />, 'file-search')
export const FileUp = controlIcon((p, r) => <StockFileUp ref={r} {...p} />, 'file-open')
export const FolderGit2 = controlIcon((p, r) => <StockFolderGit2 ref={r} {...p} />, 'folder')
export const Gamepad2 = controlIcon((p, r) => <StockGamepad2 ref={r} {...p} />, 'gamepad')
export const Home = controlIcon((p, r) => <StockHome ref={r} {...p} />, 'home')
export const Hourglass = controlIcon((p, r) => <StockHourglass ref={r} {...p} />, 'hourglass')
export const Info = controlIcon((p, r) => <StockInfo ref={r} {...p} />, 'info')
export const Link2 = controlIcon((p, r) => <StockLink2 ref={r} {...p} />, 'link')
export const Link2Off = controlIcon((p, r) => <StockLink2Off ref={r} {...p} />, 'unlink')
export const MessageCircleQuestion = controlIcon((p, r) => <StockMessageCircleQuestion ref={r} {...p} />, 'ask')
export const Mountain = controlIcon((p, r) => <StockMountain ref={r} {...p} />, 'mountain')
export const NotebookPen = controlIcon((p, r) => <StockNotebookPen ref={r} {...p} />, 'notes')
export const OctagonX = controlIcon((p, r) => <StockOctagonX ref={r} {...p} />, 'octagon-x')
export const ParkingSquare = controlIcon((p, r) => <StockParkingSquare ref={r} {...p} />, 'park')
export const Pencil = controlIcon((p, r) => <StockPencil ref={r} {...p} />, 'edit')
export const Plug = controlIcon((p, r) => <StockPlug ref={r} {...p} />, 'plug')
export const PlugZap = controlIcon((p, r) => <StockPlugZap ref={r} {...p} />, 'plug-zap')
export const Plus = controlIcon((p, r) => <StockPlus ref={r} {...p} />, 'plus')
export const RefreshCw = controlIcon((p, r) => <StockRefreshCw ref={r} {...p} />, 'refresh')
export const Replace = controlIcon((p, r) => <StockReplace ref={r} {...p} />, 'swap')
export const RotateCcw = controlIcon((p, r) => <StockRotateCcw ref={r} {...p} />, 'reset')
export const Scan = controlIcon((p, r) => <StockScan ref={r} {...p} />, 'scan')
export const Search = controlIcon((p, r) => <StockSearch ref={r} {...p} />, 'search')
export const Settings = controlIcon((p, r) => <StockSettings ref={r} {...p} />, 'settings')
export const Settings2 = controlIcon((p, r) => <StockSettings2 ref={r} {...p} />, 'sliders')
export const SkipBack = controlIcon((p, r) => <StockSkipBack ref={r} {...p} />, 'skip-back')
export const SkipForward = controlIcon((p, r) => <StockSkipForward ref={r} {...p} />, 'skip-forward')
export const Smartphone = controlIcon((p, r) => <StockSmartphone ref={r} {...p} />, 'phone')
export const SquareParking = controlIcon((p, r) => <StockSquareParking ref={r} {...p} />, 'park')
export const SquarePen = controlIcon((p, r) => <StockSquarePen ref={r} {...p} />, 'edit-box')
export const Star = controlIcon((p, r) => <StockStar ref={r} {...p} />, 'star')
export const Trash2 = controlIcon((p, r) => <StockTrash2 ref={r} {...p} />, 'delete')
export const Unlock = controlIcon((p, r) => <StockUnlock ref={r} {...p} />, 'lock-open')
export const Upload = controlIcon((p, r) => <StockUpload ref={r} {...p} />, 'upload')
export const X = controlIcon((p, r) => <StockX ref={r} {...p} />, 'close')
/** The viewport's machine-settings button (ViewportOverlay, shared with Classic): a gear in the New UI. */
export const MachineSettingsIcon = controlIcon((p, r) => <StockSettings2 ref={r} {...p} />, 'settings')
