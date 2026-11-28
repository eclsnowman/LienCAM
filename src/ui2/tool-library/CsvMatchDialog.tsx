// P10-11: the "Match columns" dialog for a tool CSV whose columns are not ours. One row per CSV
// column: the header, its first value and a choice of tool field. Problems are a warning sign with
// hover words, never a caption.
import { Dialog, Select, Segmented } from '../../components/kit'
import { WarnSign } from '../../components/kit/inputs/WarnSign'
import { useText } from '../../i18n'
import { TOOL_CSV_FIELDS, type CsvUnits, type ToolCsvField } from './toolCsvImport'
import type { ToolLibraryVm } from './useToolLibrary'

const FIELD_KEY = {
  name: 'csvFieldName', type: 'csvFieldType', diameter: 'csvFieldDiameter', flutes: 'csvFieldFlutes', fluteLength: 'csvFieldFluteLength',
  shankDiameter: 'csvFieldShank', overallLength: 'csvFieldOverall', cornerRadius: 'csvFieldCorner', material: 'csvFieldMaterial',
  toolNumber: 'csvFieldNumber', vendor: 'csvFieldVendor', productId: 'csvFieldProduct', notes: 'csvFieldNotes', rpm: 'csvFieldRpm',
  feed: 'csvFieldFeed', plunge: 'csvFieldPlunge', depthOfCut: 'csvFieldDepth', stepover: 'csvFieldStepover', holder: 'csvFieldHolder',
} as const satisfies Record<ToolCsvField, string>

export function CsvMatchDialog({ vm }: { vm: ToolLibraryVm }) {
  const own = useText('ui2-tool-library.wo3302')
  const c = vm.csv
  if (!c) return null
  const options = [
    { value: '', label: own('csvSkip') },
    ...TOOL_CSV_FIELDS.map(f => ({ value: f, label: own(FIELD_KEY[f]) })),
  ]
  return (
    <Dialog
      open testId="tl-csv-dialog" title={own('csvTitle')} closeLabel={own('closeWindow')} onClose={vm.csvCancel}
      footer={{
        cancel: { label: own('cancel'), onPress: vm.csvCancel },
        primary: { label: own('csvImport', { count: c.ready }), onPress: vm.csvCommit },
      }}
    >
      <div className="tl-csv">
        <div className="tl-csv-head">
          <Segmented<CsvUnits>
            testId="tl-csv-units" ariaLabel={own('csvUnits')} value={c.units} onChange={vm.csvSetUnits}
            options={[{ value: 'mm', label: own('csvMm') }, { value: 'inch', label: own('csvInch') }]}
          />
          {c.problem !== null && <WarnSign testId="tl-csv-warning" text={own(c.problem.key, { count: c.problem.count, list: c.problem.list })} />}
          {c.unknownTypes !== null && <WarnSign testId="tl-csv-unknown-types" text={own('csvUnknownTypesAsk', c.unknownTypes)} />}
        </div>
        <div className="tl-csv-rows" data-testid="tl-csv-rows">
          {c.headers.map((h, i) => (
            <div className="tl-csv-row" key={i}>
              <span className="tl-csv-header">{h}</span>
              <span className="tl-csv-sample">{c.sample[i] ?? ''}</span>
              <Select<string>
                testId={`tl-csv-map-${i}`} inputTestId={`tl-csv-map-${i}-input`} ariaLabel={own('csvMatch', { column: h })}
                value={c.mapping[i] ?? ''} onChange={v => vm.csvSetField(i, v === '' ? null : v as ToolCsvField)} options={options}
              />
            </div>
          ))}
        </div>
      </div>
    </Dialog>
  )
}
