import { CreateGroup, ModifyGroup, ConstrainGroup, InsertGroup } from '../../ui2/sketch/ribbon'
import { SketchStrip } from '../../ui2/sketch/strip'
import { SketchToolCard } from '../../ui2/sketch/toolCard'
import type { TreeContextTarget, TreeMenuAction } from '../../lib/tree/treeContextMenu'
import { ContextMenuHost } from '../../ui2/context-menu/ContextMenuHost'
import { contextMenu } from '../../ui2/context-menu/menuState'
import type { MenuTarget } from '../../ui2/registry/types'
// WO-3463: existing behavior suites now mount the production New UI surfaces.
// The aliases keep fixture names stable; all markup and actions come from src/ui2.
import { useLayoutEffect, type ComponentProps } from 'react'
import type { Tool, ToolCoating, ToolType, Units, ImportedGeometry } from '../../types'
import { useCamStore } from '../../store'
import { PartCard } from '../../ui2/setup/cards'
import { ToolDrawing } from '../../ui2/tool-library/ToolDrawing'
import { StartWindow } from '../../ui2/home/StartWindow'
import { useProjectPicker } from '../../lib/projectOpen/picker'
import { WorkspaceTabs } from '../../ui2/shell/RibbonBand'
import { AppBar } from '../../ui2/shell/AppBar'
import { useShellPrefs } from '../../ui2/shell/prefs'
import { RegistryBrowserCard, RegistryPropertiesCard } from '../../ui2/shell/cards'
import { useActiveWorkspaceId } from '../../ui2/shell/workspaces'
import { AboutWindow } from '../../ui2/about/AboutWindow'
import { HelpWindow } from '../../ui2/help/HelpWindow'
import { PostCardSlot, PostWorkspaceHost } from '../../ui2/post/PostSlots'
import { NestHost } from '../../ui2/setup/NestHost'
import { NestCard } from '../../ui2/setup/NestCard'
import { useTooltipDelegate } from '../../components/kit/surfaces/tooltip'

export { SettingsWindow as SettingsModal } from '../../ui2/settings/SettingsWindow'
export { ToolLibraryWindow as ToolLibraryModal } from '../../ui2/tool-library/ToolLibraryWindow'
import { SetupDialog } from '../../ui2/setup/SetupDialog'
import { SetupFormCard } from '../../ui2/setup/SetupFormCard'
export { SetupCard as SetupPanel } from '../../ui2/setup/cards'

export { ImportStockChoiceDialog as ImportStockChoiceModal, MultiBodyImportDialog as MultiBodyImportModal } from '../../ui2/setup/imports'
export { GamepadJogSection as GamepadJogSettings } from '../../ui2/settings/GamepadJogSection'

export * from '../../components/panels/PropertiesPanel'
export * from '../../components/panels/DesignTree'
export * from '../../components/modals/AboutModal'
export * from '../../components/modals/HelpCenterModal'
export * from '../../components/modals/PostProcessModal'
export * from '../../components/modals/DemoExamplePickerModal'

export function TopToolbar(_props: { onAbout?(): void; showPartTab?: boolean } = {}) {
  return <AppBar prefs={useShellPrefs()} />
}
export function DesignTree() {
  return <RegistryBrowserCard workspace={useActiveWorkspaceId()} testId="ui2-browser" />
}
export function PropertiesPanel() {
  return <RegistryPropertiesCard workspace={useActiveWorkspaceId()} testId="ui2-properties" />
}
export function AboutModal({ isOpen, ...props }: Omit<ComponentProps<typeof AboutWindow>, 'open'> & { isOpen: boolean }) {
  return <AboutWindow open={isOpen} {...props} />
}
export function HelpCenterModal({ onAbout = () => {} }: { onAbout?(): void; aboutOpen?: boolean } = {}) {
  return <HelpWindow onAbout={onAbout} />
}
export function PostProcessModal() {
  return <><PostCardSlot /><PostWorkspaceHost /></>
}
export function NestModal() {
  return <><NestHost /><NestCard /></>
}
export function ThemedTooltip() {
  const tips = useTooltipDelegate()
  return <div {...tips.props}>{tips.tip}</div>
}

export function SetupModal() { return <><SetupDialog /><SetupFormCard /></> }

export function ModeTabStrip(_props: { showPartTab?: boolean } = {}) { return <WorkspaceTabs /> }
export function GeometryProperties({ geo }: { geo: ImportedGeometry }) {
  useLayoutEffect(() => { useCamStore.getState().setSelectedGeometry(geo.id) }, [geo.id])
  return <PartCard />
}
export type ToolDiagramProps = {
  type: ToolType; diameter: number; shankDiameter: number; overallLength: number; fluteLength: number;
  shoulderLength?: number; cornerRadius?: number; angleFromAxisDeg?: number; tipDiameter?: number;
  neckDiameter?: number; threadFormAngleDeg?: number; threadTeethCount?: number; threadPitch?: number;
  neckTransitionAngleDeg?: number; coating: ToolCoating; lengthBelowHolder?: number; units?: Units;
}
export function ToolDiagram(props: ToolDiagramProps) {
  const tool: Tool = { id: 'drawing', name: 'Drawing', numberOfFlutes: 2, material: 'carbide', notes: '', feedsAndSpeeds: { default: { rpm: 1000, feedRate: 100, plungeRate: 50, depthOfCut: 1, stepover: 1 } }, ...props }
  return <ToolDrawing tool={tool} />
}
export function ProjectStartupFlow() { return <StartWindow /> }
export function DemoExamplePickerModal({ initialSection = 'recent' }: { onDismiss?(): void; onOpened?(id: string): void; onExampleOpened?(id: string): void; initialSection?: 'recent' | 'examples' }) {
  useLayoutEffect(() => { useProjectPicker.getState().show(initialSection) }, [initialSection])
  return <StartWindow />
}

export function TreeContextMenu({ target, at }: { target: TreeContextTarget; at: { x: number; y: number }; onAction(action: TreeMenuAction): void; onExport?(): void; onClose(): void }) {
  useLayoutEffect(() => {
    let next: MenuTarget | null = null
    if (target.kind === 'geometry') next = { kind: 'part', partId: target.geoId, partKind: 'geometry' }
    else if (target.kind === 'layer') next = { kind: 'part-layer', geometryId: target.geoId, layerId: target.layerId }
    else if (target.kind === 'op') next = { kind: 'operation', setupId: target.setupId, operationId: target.opId }
    else if (target.kind === 'setup') next = { kind: 'setup', setupId: target.setupId }
    if (next) contextMenu.open(next, at)
    return () => contextMenu.close()
  }, [target, at])
  return <ContextMenuHost />
}

export function SketchToolbox() {
  return <><CreateGroup /><ModifyGroup /><ConstrainGroup /><InsertGroup /><SketchStrip /><SketchToolCard /></>
}

export * from '../../components/panels/sketch/SketchToolbox'
