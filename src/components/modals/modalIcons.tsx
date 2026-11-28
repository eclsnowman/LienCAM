// Icon audit item 4 (11-04): the icons of the dialogs both UIs show (src/components/modals, and the
// Form, Relief and reference image palettes). In the New UI each draws its chrome glyph (one icon look
// with the rest of the New UI: monochrome, the current colour, a 1.5 stroke on the 16 grid); Classic
// keeps the stock icon it has always drawn (ui/newUiIcon.tsx). Same names as the stock set.
import {
  AlertTriangle as StockAlertTriangle,
  ArrowDown as StockArrowDown,
  Ban as StockBan,
  Box as StockBox,
  BoxSelect as StockBoxSelect,
  Boxes as StockBoxes,
  Bug as StockBug,
  Camera as StockCamera,
  Check as StockCheck,
  CheckCircle2 as StockCheckCircle2,
  ChevronDown as StockChevronDown,
  ChevronRight as StockChevronRight,
  ChevronUp as StockChevronUp,
  Circle as StockCircle,
  CircleDot as StockCircleDot,
  CircleHelp as StockCircleHelp,
  Combine as StockCombine,
  Copy as StockCopy,
  Cpu as StockCpu,
  Crosshair as StockCrosshair,
  Download as StockDownload,
  ExternalLink as StockExternalLink,
  FileDown as StockFileDown,
  FilePlus as StockFilePlus,
  FilePlus2 as StockFilePlus2,
  FolderOpen as StockFolderOpen,
  Gauge as StockGauge,
  Hand as StockHand,
  HelpCircle as StockHelpCircle,
  Image as StockImage,
  Keyboard as StockKeyboard,
  Layers as StockLayers,
  LayoutGrid as StockLayoutGrid,
  Library as StockLibrary,
  Link2 as StockLink2,
  ListChecks as StockListChecks,
  Loader2 as StockLoader2,
  Lock as StockLock,
  MapPin as StockMapPin,
  Maximize2 as StockMaximize2,
  Mountain as StockMountain,
  MousePointer2 as StockMousePointer2,
  Move3d as StockMove3d,
  PenTool as StockPenTool,
  Pencil as StockPencil,
  Plus as StockPlus,
  RefreshCw as StockRefreshCw,
  Ruler as StockRuler,
  Scissors as StockScissors,
  Search as StockSearch,
  Settings as StockSettings,
  SlidersHorizontal as StockSlidersHorizontal,
  Sparkles as StockSparkles,
  Spline as StockSpline,
  Square as StockSquare,
  Star as StockStar,
  Target as StockTarget,
  Tornado as StockTornado,
  Trash2 as StockTrash2,
  TriangleRight as StockTriangleRight,
  Unlock as StockUnlock,
  Upload as StockUpload,
  Waves as StockWaves,
  Waypoints as StockWaypoints,
  Wrench as StockWrench,
  X as StockX,
} from 'lucide-react'
import { newUiIcon } from '../ui/newUiIcon'

export const AlertTriangle = newUiIcon((p, r) => <StockAlertTriangle ref={r} {...p} />, 'warn')
export const ArrowDown = newUiIcon((p, r) => <StockArrowDown ref={r} {...p} />, 'arrow-down')
export const Ban = newUiIcon((p, r) => <StockBan ref={r} {...p} />, 'ban')
export const Box = newUiIcon((p, r) => <StockBox ref={r} {...p} />, 'cube')
export const BoxSelect = newUiIcon((p, r) => <StockBoxSelect ref={r} {...p} />, 'box-select')
export const Boxes = newUiIcon((p, r) => <StockBoxes ref={r} {...p} />, 'boxes')
export const Bug = newUiIcon((p, r) => <StockBug ref={r} {...p} />, 'bug')
export const Camera = newUiIcon((p, r) => <StockCamera ref={r} {...p} />, 'camera')
export const Check = newUiIcon((p, r) => <StockCheck ref={r} {...p} />, 'check')
export const CheckCircle2 = newUiIcon((p, r) => <StockCheckCircle2 ref={r} {...p} />, 'circle-check')
export const ChevronDown = newUiIcon((p, r) => <StockChevronDown ref={r} {...p} />, 'down')
export const ChevronRight = newUiIcon((p, r) => <StockChevronRight ref={r} {...p} />, 'right')
export const ChevronUp = newUiIcon((p, r) => <StockChevronUp ref={r} {...p} />, 'up')
export const Circle = newUiIcon((p, r) => <StockCircle ref={r} {...p} />, 'circle')
export const CircleDot = newUiIcon((p, r) => <StockCircleDot ref={r} {...p} />, 'circle-dot')
export const CircleHelp = newUiIcon((p, r) => <StockCircleHelp ref={r} {...p} />, 'help')
export const Combine = newUiIcon((p, r) => <StockCombine ref={r} {...p} />, 'combine')
export const Copy = newUiIcon((p, r) => <StockCopy ref={r} {...p} />, 'copy')
export const Cpu = newUiIcon((p, r) => <StockCpu ref={r} {...p} />, 'cpu')
export const Crosshair = newUiIcon((p, r) => <StockCrosshair ref={r} {...p} />, 'crosshair')
export const Download = newUiIcon((p, r) => <StockDownload ref={r} {...p} />, 'download')
export const ExternalLink = newUiIcon((p, r) => <StockExternalLink ref={r} {...p} />, 'external')
export const FileDown = newUiIcon((p, r) => <StockFileDown ref={r} {...p} />, 'download')
export const FilePlus = newUiIcon((p, r) => <StockFilePlus ref={r} {...p} />, 'file-new')
export const FilePlus2 = newUiIcon((p, r) => <StockFilePlus2 ref={r} {...p} />, 'file-new')
export const FolderOpen = newUiIcon((p, r) => <StockFolderOpen ref={r} {...p} />, 'folder')
export const Gauge = newUiIcon((p, r) => <StockGauge ref={r} {...p} />, 'gauge')
export const Hand = newUiIcon((p, r) => <StockHand ref={r} {...p} />, 'hand')
export const HelpCircle = newUiIcon((p, r) => <StockHelpCircle ref={r} {...p} />, 'help')
export const Image = newUiIcon((p, r) => <StockImage ref={r} {...p} />, 'image')
export const Keyboard = newUiIcon((p, r) => <StockKeyboard ref={r} {...p} />, 'keyboard')
export const Layers = newUiIcon((p, r) => <StockLayers ref={r} {...p} />, 'layers')
export const LayoutGrid = newUiIcon((p, r) => <StockLayoutGrid ref={r} {...p} />, 'grid')
export const Library = newUiIcon((p, r) => <StockLibrary ref={r} {...p} />, 'library')
export const Link2 = newUiIcon((p, r) => <StockLink2 ref={r} {...p} />, 'link')
export const ListChecks = newUiIcon((p, r) => <StockListChecks ref={r} {...p} />, 'list-checks')
export const Loader2 = newUiIcon((p, r) => <StockLoader2 ref={r} {...p} />, 'loader')
export const Lock = newUiIcon((p, r) => <StockLock ref={r} {...p} />, 'lock')
export const MapPin = newUiIcon((p, r) => <StockMapPin ref={r} {...p} />, 'map-pin')
export const Maximize2 = newUiIcon((p, r) => <StockMaximize2 ref={r} {...p} />, 'expand')
export const Mountain = newUiIcon((p, r) => <StockMountain ref={r} {...p} />, 'mountain')
export const MousePointer2 = newUiIcon((p, r) => <StockMousePointer2 ref={r} {...p} />, 'pointer')
export const Move3d = newUiIcon((p, r) => <StockMove3d ref={r} {...p} />, 'move-3d')
export const PenTool = newUiIcon((p, r) => <StockPenTool ref={r} {...p} />, 'pen-tool')
export const Pencil = newUiIcon((p, r) => <StockPencil ref={r} {...p} />, 'edit')
export const Plus = newUiIcon((p, r) => <StockPlus ref={r} {...p} />, 'plus')
export const RefreshCw = newUiIcon((p, r) => <StockRefreshCw ref={r} {...p} />, 'refresh')
export const Ruler = newUiIcon((p, r) => <StockRuler ref={r} {...p} />, 'ruler')
export const Scissors = newUiIcon((p, r) => <StockScissors ref={r} {...p} />, 'scissors')
export const Search = newUiIcon((p, r) => <StockSearch ref={r} {...p} />, 'search')
export const Settings = newUiIcon((p, r) => <StockSettings ref={r} {...p} />, 'settings')
export const SlidersHorizontal = newUiIcon((p, r) => <StockSlidersHorizontal ref={r} {...p} />, 'sliders')
export const Sparkles = newUiIcon((p, r) => <StockSparkles ref={r} {...p} />, 'assistant')
export const Spline = newUiIcon((p, r) => <StockSpline ref={r} {...p} />, 'spline')
export const Square = newUiIcon((p, r) => <StockSquare ref={r} {...p} />, 'square')
export const Star = newUiIcon((p, r) => <StockStar ref={r} {...p} />, 'star')
export const Target = newUiIcon((p, r) => <StockTarget ref={r} {...p} />, 'target')
export const Tornado = newUiIcon((p, r) => <StockTornado ref={r} {...p} />, 'tornado')
export const Trash2 = newUiIcon((p, r) => <StockTrash2 ref={r} {...p} />, 'delete')
export const TriangleRight = newUiIcon((p, r) => <StockTriangleRight ref={r} {...p} />, 'triangle-right')
export const Unlock = newUiIcon((p, r) => <StockUnlock ref={r} {...p} />, 'lock-open')
export const Upload = newUiIcon((p, r) => <StockUpload ref={r} {...p} />, 'upload')
export const Waves = newUiIcon((p, r) => <StockWaves ref={r} {...p} />, 'waves')
export const Waypoints = newUiIcon((p, r) => <StockWaypoints ref={r} {...p} />, 'waypoints')
export const Wrench = newUiIcon((p, r) => <StockWrench ref={r} {...p} />, 'tool')
export const X = newUiIcon((p, r) => <StockX ref={r} {...p} />, 'close')
