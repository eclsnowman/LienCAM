// The New UI reuses the inverter editor's controls and commit boundaries in field rows.
// Classic consumers keep their original tables. No settings or actions are copied here.
import { Children, createContext, isValidElement, useContext, type HTMLAttributes, type ReactElement, type ReactNode } from 'react'
import { PropRow } from '../../kit'
import { SectionHead } from './DefinitionFields'
import { VFD_READ_FUNCTIONS, VFD_WRITE_FUNCTIONS, type VfdProtocol, type VfdSerialLink } from '../../../lib/machine/vfd/vfdDefinition'

// Fixed choices use their stored values; numeric choices still commit through the existing parser.
const choices = {
  'link.parity': ['none', 'even', 'odd'] satisfies VfdSerialLink['parity'][],
  'link.rs485': ['two-wire', 'four-wire', 'none'] satisfies VfdSerialLink['rs485'][],
  'link.dataBits': [7, 8] satisfies VfdSerialLink['dataBits'][],
  'link.stopBits': [1, 2] satisfies VfdSerialLink['stopBits'][],
  'protocol.wordOrder': ['high-first', 'low-first'] satisfies VfdProtocol['wordOrder'][],
  'protocol.readFunction': VFD_READ_FUNCTIONS,
  'protocol.writeFunction': VFD_WRITE_FUNCTIONS,
}
export function vfdFieldChoices(path: string): readonly (string | number)[] | undefined {
  return choices[path as keyof typeof choices]
}

export const VfdFieldLayout = createContext(false)
export const VfdTableCell = createContext(false)

export function VfdHeading(props: Parameters<typeof SectionHead>[0]) {
  const rows = useContext(VfdFieldLayout)
  return rows ? null : <SectionHead {...props} />
}

type Cell = ReactElement<HTMLAttributes<HTMLElement> & { 'data-testid'?: string }>
function elements(children: ReactNode): Cell[] {
  return Children.toArray(children).filter(isValidElement) as Cell[]
}

/** Render the same cells as labelled fields without duplicating their edit handlers. */
export function VfdTable({ label, children, ...props }: HTMLAttributes<HTMLTableElement> & { label: string }) {
  const rows = useContext(VfdFieldLayout)
  if (!rows) return <table {...props}>{children}</table>
  const sections = elements(children)
  const headings = elements(elements(sections.find(s => s.type === 'thead')?.props.children)[0]?.props.children)
  const records = elements(sections.find(s => s.type === 'tbody')?.props.children)
  return (
    <div data-testid={(props as { 'data-testid'?: string })['data-testid']} className="ui2-machine-rows">
      <VfdTableCell.Provider value>
        {records.map((record, index) => {
          const cells = elements(record.props.children)
          const first = cells[0]?.props.children
          const identity = isValidElement<{ value?: string }>(first) && typeof first.type !== 'string' ? first.props.value : undefined
          const prefix = typeof first === 'string' ? first
            : identity && !/^\d+$/.test(identity) ? identity
              : records.length === 1 ? label : `${label} ${index + 1}`
          return (
            <div key={record.key ?? index} data-testid={record.props['data-testid']} className="ui2-machine-rows">
              {cells.map((cell, column) => {
                if (column === 0 && typeof first === 'string') return null
                const heading = headings[column]?.props.children
                const fieldLabel = typeof heading === 'string' ? `${prefix} - ${heading}` : prefix
                return (
                  <PropRow key={cell.key ?? column} label={fieldLabel.charAt(0).toUpperCase() + fieldLabel.slice(1)}>
                    <div {...cell.props} style={undefined}>{cell.props.children}</div>
                  </PropRow>
                )
              })}
            </div>
          )
        })}
      </VfdTableCell.Provider>
    </div>
  )
}
