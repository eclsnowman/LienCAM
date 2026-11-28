// Icon audit (one look per surface): the icons of the shared parts the New UI shows outside Control:
// the Post card and its G-code view, the themed select, the standard disclosure and the part editor's
// feature dialogs. Kit glyphs in the
// New UI, the stock icons in Classic (newUiIcon.tsx).
import {
  Check as StockCheck,
  ChevronDown as StockChevronDown,
  ChevronRight as StockChevronRight,
  Download as StockDownload,
  FileCode2 as StockFileCode2,
  FilePen as StockFilePen,
  GripVertical as StockGripVertical,
  Maximize2 as StockMaximize2,
  RefreshCw as StockRefreshCw,
  Send as StockSend,
  X as StockX,
} from 'lucide-react'
import { newUiIcon } from './newUiIcon'

export const Check = newUiIcon((p, r) => <StockCheck ref={r} {...p} />, 'check')
export const ChevronDown = newUiIcon((p, r) => <StockChevronDown ref={r} {...p} />, 'down')
export const ChevronRight = newUiIcon((p, r) => <StockChevronRight ref={r} {...p} />, 'right')
export const Download = newUiIcon((p, r) => <StockDownload ref={r} {...p} />, 'download')
export const FileCode2 = newUiIcon((p, r) => <StockFileCode2 ref={r} {...p} />, 'file-code')
export const FilePen = newUiIcon((p, r) => <StockFilePen ref={r} {...p} />, 'edit-box')
export const GripVertical = newUiIcon((p, r) => <StockGripVertical ref={r} {...p} />, 'grip')
export const Maximize2 = newUiIcon((p, r) => <StockMaximize2 ref={r} {...p} />, 'expand')
export const RefreshCw = newUiIcon((p, r) => <StockRefreshCw ref={r} {...p} />, 'refresh')
export const Send = newUiIcon((p, r) => <StockSend ref={r} {...p} />, 'send')
export const X = newUiIcon((p, r) => <StockX ref={r} {...p} />, 'close')
