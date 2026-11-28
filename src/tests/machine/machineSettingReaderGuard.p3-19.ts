import ts from 'typescript'
import path from 'node:path'

// Normalize paths before matching source boundaries on either host platform.
export function scanMachineSettingReaders(program: ts.Program, root: string, paths: Pick<typeof path, 'relative'> = path) {
  const checker = program.getTypeChecker()
  const bypasses: Record<string, string[]> = {}
  const visited: string[] = []
  for (const file of program.getSourceFiles()) {
    const name = paths.relative(root, file.fileName).replace(/\\/g, '/')
    if (!name.startsWith('src/') || name.includes('/tests/') || name === 'src/types/index.ts') continue
    visited.push(name)
    const visit = (node: ts.Node) => {
      if (ts.isPropertyAccessExpression(node) || ts.isBindingElement(node) || ts.isElementAccessExpression(node)) {
        const symbol = ts.isElementAccessExpression(node) ? (() => {
          const key = checker.getTypeAtLocation(node.argumentExpression)
          return key.isStringLiteral() ? checker.getTypeAtLocation(node.expression).getProperty(key.value) : undefined
        })() : ts.isBindingElement(node)
          ? checker.getTypeAtLocation(node.parent).getProperty((node.propertyName ?? node.name).getText(file))
          : checker.getSymbolAtLocation(node.name)
        if (symbol?.declarations?.some(d => ts.isInterfaceDeclaration(d.parent)
          && (d.parent.name.text === 'MachineConfig' || (d.parent.name.text === 'MachineCoolantCapability' && symbol.getName() === 'vacuum') || (d.parent.name.text === 'MachineActionConfig' && symbol.getName() === 'overrides') || (d.parent.name.text === 'ProfilePreviewTarget' && symbol.getName() === 'travel')))) {
          const field = symbol.declarations?.some(d => ts.isInterfaceDeclaration(d.parent) && d.parent.name.text === 'MachineActionConfig') ? 'actionOverrideCache' : symbol.getName()
          let owner: ts.Node | undefined = node
          while (owner && !ts.isFunctionDeclaration(owner)) owner = owner.parent
          if (field === 'travel' && name === 'src/lib/machine/uccncProfileImport.ts'
            && owner && ts.isFunctionDeclaration(owner) && ['profileTargetTravel', 'profileRecordFingerprint'].includes(owner.name?.text ?? '')) return
          if (ts.isBindingElement(node) && node.name.getText(file) === '_controllerDefinition'
            && name === 'src/components/machine/definition/useMachineDefinitionPanel.tsx') return
          // Restore validates the shape at its raw document boundary; it does
          // not read a numeric travel value from the stored container.
          if (field === 'travel' && name === 'src/lib/machine/restoreJobMachines.ts') return
          if (field === 'coolant' && name === 'src/store/index.ts') return
          if (field === 'grblSettings' && name === 'src/lib/machine/grbl/settings.ts') return
          if (field === 'actionOverrides' && name === 'src/components/machine/definition/useMachineDefinitionPanel.tsx') return // immutable edit merge, not a setting reader
          if (field === 'actionOverrideCache' && (name === 'src/store/machineActionsStore.ts'
            || (name === 'src/lib/machine/machineActions.ts' && owner && ts.isFunctionDeclaration(owner) && owner.name?.text === 'machineActionOverride'))) return
          ;(bypasses[field] ??= []).push(`${name}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(file)
  }
  return { bypasses, visited }
}
