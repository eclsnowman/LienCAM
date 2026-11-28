import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { textFor } from '../../i18n'
import { resolveMessage, type MessageKey } from '../../notices'

// WO-2321: both files read their words from this English catalog area, so a
// `tx('key')` lookup is checked as the English text the operator sees.
const tx = textFor('cam-operations-new-operation') as unknown as (key: string) => string
const english = (text: string) => text
  .replace(/^\{\s*tx\('([^']+)'\)\s*\}$/, (_, key: string) => JSON.stringify(tx(key)))
  .replace(/^\{\s*resolveMessage\('([^']+)'\)\s*\}$/, (_, key: string) => JSON.stringify(resolveMessage(key as MessageKey)))
  .replace(/tx\('([^']+)'/g, (_, key: string) => `tx(${JSON.stringify(tx(key))}`)

const SOURCE_FILES = [
  'components/modals/NewOperationModalBody.tsx',
]

interface AutoPlaceholderField {
  file: string
  line: number
  placeholder: string
  tooltip: string | undefined
}

function attributeSource(
  sourceFile: ts.SourceFile,
  attributes: ts.JsxAttributes,
  name: string,
  branch?: 'whenTrue' | 'whenFalse',
): string | undefined {
  const attribute = attributes.properties.find(
    (candidate): candidate is ts.JsxAttribute =>
      ts.isJsxAttribute(candidate) && candidate.name.getText(sourceFile) === name,
  )
  const initializer = attribute?.initializer
  const expression = initializer && ts.isJsxExpression(initializer) ? initializer.expression : undefined
  // WO-3254, f2dd0216da0: Surface spiral uses an explicit no-overrun
  // placeholder; Parallel retains auto. Audit matching branches together.
  const text = branch && expression && ts.isConditionalExpression(expression)
    ? `{${expression[branch].getText(sourceFile)}}`
    : initializer?.getText(sourceFile)
  return text === undefined ? undefined : english(text)
}

function autoPlaceholderFields(file: string): AutoPlaceholderField[] {
  const absolute = join(process.cwd(), 'src', file)
  const source = readFileSync(absolute, 'utf8')
  const sourceFile = ts.createSourceFile(absolute, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const fields: AutoPlaceholderField[] = []

  const visit = (node: ts.Node) => {
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      const placeholderAttribute = node.attributes.properties.find(
        (candidate): candidate is ts.JsxAttribute => ts.isJsxAttribute(candidate) && candidate.name.getText(sourceFile) === 'placeholder',
      )?.initializer
      const conditional = placeholderAttribute && ts.isJsxExpression(placeholderAttribute)
        && placeholderAttribute.expression && ts.isConditionalExpression(placeholderAttribute.expression)
      const branches: ('whenTrue' | 'whenFalse' | undefined)[] = conditional ? ['whenTrue', 'whenFalse'] : [undefined]
      for (const branch of branches) {
        const placeholder = attributeSource(sourceFile, node.attributes, 'placeholder', branch)
        if (placeholder?.toLowerCase().includes('auto')) {
          const tooltip = attributeSource(sourceFile, node.attributes, 'tooltip', branch)
            ?? attributeSource(sourceFile, node.attributes, 'data-tooltip', branch)
          fields.push({
            file,
            line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1,
            placeholder,
            tooltip,
          })
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return fields
}

describe('HELP-QA-7 auto placeholder disclosure', () => {
  it('keeps every auto placeholder readable and moves its full meaning to the input tooltip', () => {
    const fields = SOURCE_FILES.flatMap(autoPlaceholderFields)

    // Owner 11-26 / P7-24: Chamfer tip offset now has the same Auto field as its card.
    expect(fields, 'the live full editor retains five auto-value fields').toHaveLength(5)
    for (const field of fields) {
      expect(field.placeholder.toLowerCase(), `${field.file}:${field.line} placeholder`).toBe('"auto"')
      expect(field.tooltip, `${field.file}:${field.line} tooltip`).toBeDefined()
    }

    const tooltipText = fields.map(field => field.tooltip).join('\n')
    // Three since WO-1271: Edge overrun's auto IS the tool radius, and its
    // tooltip has to say so or the operator cannot know what "auto" means. Same
    // deliberate raise as the count above, same reason.
    expect(tooltipText.match(/tool radius/gi)).toHaveLength(2)
    expect(tooltipText.match(/selected circle/gi)).toHaveLength(1)
    expect(tooltipText.match(/autoStr/g)).toHaveLength(1)
  })
})
