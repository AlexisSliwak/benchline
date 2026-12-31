import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CircleCheck, Copy, CopyX } from 'lucide-react'
import type { Run } from '../shared/model'
import { displayShortcut } from '../shared/preferences'
import { comparisonPreview, defaultSummaryColumns, prepareSummary, summaryMetrics, summaryPreview, type ComparisonSummary } from '../shared/runMarkdown'
import { metrics, statistics } from '../shared/stats'
import { SwitchRow } from './Editors'
import { api, Button, Checkbox, dateTime, Modal, Select } from './kit'
import './share-run.css'

const optionalColumns = [['median','Median'],['p95','95th percentile'],['range','Min–max'],['variation','Variation']] as const
const formats = {markdown:'Markdown',tsv:'Spreadsheet (TSV)'}

const SpreadsheetPreview = memo(function SpreadsheetPreview({ text }: { text: string }) {
  // Read the exact clipboard text. Escaped names can never add a tab or newline.
  const [head,...rows] = text.split('\n').map(line => line.split('\t'))
  const baseline = head.indexOf('Baseline')
  return <div className="summary-sheet" tabIndex={0} role="region" aria-label="Spreadsheet preview">
    <table>
      <thead><tr>{head.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{rows.map((row,i) => <tr key={i} aria-current={row[baseline] === 'Yes' || undefined}>
        <th scope="row" title={row[baseline] === 'Yes' ? 'Baseline' : undefined}>{row[0]}</th>
        {row.slice(1).map((value,j) => <td key={head[j+1]}>{value}</td>)}
      </tr>)}</tbody>
    </table>
  </div>
})

type Source = {run?:Run; error?:string; comparison?:never} | {comparison:ComparisonSummary; run?:never; error?:never}

export function ShareRun({ run, comparison, error, close }: Source & { close: () => void }) {
  const [names, setNames] = useState(false)
  const [columns, setColumns] = useState(defaultSummaryColumns)
  const [metric, setMetric] = useState('time')
  const [baseline, setBaseline] = useState('auto')
  const [format, setFormat] = useState<keyof typeof formats>('markdown')
  const [plain, setPlain] = useState(false)
  const [outcome, setOutcome] = useState<{ text: string; copied: boolean }>()
  const preview = useRef<HTMLTextAreaElement>(null)
  const choices = useMemo(() => run ? summaryMetrics(run) : [], [run])
  const key = choices.find(k => k === metric) ?? 'time'
  const spreadsheet = format === 'tsv'
  const table = spreadsheet && !plain
  const data = useMemo(() => run && prepareSummary(run,key),[run,key])
  const summary = useMemo(() => data && summaryPreview(data,names,columns,format,baseline),
    [data,names,columns,format,baseline])
  const text = useMemo(()=>comparison ? comparisonPreview(comparison,names,format) : summary?.text ?? '',[comparison,names,format,summary])
  const title = comparison ? 'Share comparison' : spreadsheet ? 'Share spreadsheet summary' : 'Share Markdown summary'
  const subtitle = comparison ? statistics[comparison.statistic]+' · '+metrics[comparison.metric].name+' · '+comparison.scope :
    run && run.name + ' · ' + (run.example ? 'Example run' : dateTime(run.startedAt, true))

  async function copy() {
    setOutcome(undefined)
    let copied = true
    try { await api.copyText(text) } catch { copied = false }
    if (preview.current?.value !== text) return
    if (!copied && spreadsheet) setPlain(true)
    setOutcome({ text, copied })
  }
  useLayoutEffect(() => {
    if (!outcome) return
    if (outcome.text !== text) setOutcome(undefined)
    else if (!outcome.copied) {
      // Wait for the plain text to be visible before selecting it for a manual copy.
      preview.current?.focus()
      preview.current?.select()
    }
  },[outcome,text])
  return <Modal title={title} className="share-run" width={900} close={close} subtitle={subtitle}
    footer={<><span role="status" className="grow">{outcome && (outcome.copied ? <><CircleCheck size={16} className="good"/>Copied</> :
        <><CopyX size={16}/><span>Benchline can’t reach the clipboard. The text is selected. Press <kbd>{displayShortcut('Mod+C',navigator.platform.startsWith('Mac'))}</kbd> to copy it.</span></>)}</span>
      <Button look="quiet" onClick={close}>Done</Button>
      <Button look="primary" icon={Copy} disabled={!text} onClick={copy}>{spreadsheet ? 'Copy TSV' : 'Copy Markdown'}</Button></>}>
    {!text ? <div className="modal-body" role={error ? 'alert' : 'status'}>{error || 'Opening report…'}</div> :
    <div className="modal-body">
      <p className="note">Only the preview is copied. Commands, inputs, output text and custom metrics stay private.</p>
      {!comparison && <div className="summary-columns" role="group" aria-label="Optional columns">
        <strong className="field-title">Optional columns</strong>
        {optionalColumns.map(([key,label]) => <label key={key}>
          <Checkbox label={label} value={columns[key]} onChange={value => setColumns({...columns,[key]:value})}/>
          {label}
        </label>)}
        {spreadsheet && <span className="hint">Blank if unavailable</span>}
      </div>}
      <SwitchRow label="Include process names" value={names} set={setNames}
        info={comparison ? 'Names can reveal private work. Numbers follow the original comparison order. Renamed processes use the name in B.' :
          'Names can reveal private work. When off, rows use numbers in saved order.'}/>
      <div className={'summary-options'+(comparison ? ' comparison-options' : '')}>
        {summary && <>
          <span className="field-title">Metric</span>
          <Select<string> label="Summary metric" value={key} set={setMetric} disabled={choices.length < 2}
            options={Object.fromEntries(choices.map(k => [k,metrics[k].name]))}/>
        </>}
        <span className="field-title">Format</span>
        <Select label="Summary format" value={format} set={setFormat} options={formats}/>
        {summary && <>
          <span className="field-title">Baseline</span>
          <Select<string> label="Summary baseline" value={summary.baseline} set={setBaseline}
            options={summary.baselines} disabled={!summary.canCompare}/>
        </>}
        {spreadsheet && <Button size="sm" onClick={() => { setPlain(!plain); setOutcome(undefined) }}>{plain ? 'View table' : 'View text'}</Button>}
      </div>
      {table && <SpreadsheetPreview text={text}/>}
      <textarea ref={preview} readOnly hidden={table} className="mono" aria-label={spreadsheet ? 'TSV summary' : 'Markdown summary'} value={text}
        onCopy={({ currentTarget: box }) => {
          if (box.selectionEnd - box.selectionStart === text.length) setOutcome({ text, copied: true })
        }}/>
    </div>}
  </Modal>
}
