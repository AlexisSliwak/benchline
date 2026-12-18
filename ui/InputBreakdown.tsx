import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { selected, type Run, type Sample } from '../shared/model'
import { catalog, groupByInput, summarize, type Metric } from '../shared/stats'
import { Dot, IconButton, label, Select } from './kit'
import { metricLabel } from './Chart'
import type { ProcessActions } from './Processes'

const pageSize = 12
export function InputBreakdown({ run, inspect }: { run: Run; inspect: ProcessActions['inspect'] }) {
  const [metric, setMetric] = useState<Metric>('time')
  const [start, setStart] = useState(0)
  const { task, samples } = run
  const { names, rows } = useMemo(() => groupByInput(task.variables, samples), [task.variables, samples])
  const choices = catalog(task.measurements)
  const columns = selected(task)
  if (!rows.length) return null
  const end = Math.min(start + pageSize, rows.length)
  return <section className="panel input-breakdown" aria-label="Results by input">
    <div className="panel-heading">
      <h2>Results by input</h2>
      <span className="selection-count">{label(rows.length,'combination')}</span>
      <span className="grow"/>
      <Select label="Input breakdown metric" value={metric} set={setMetric}
        options={Object.fromEntries(Object.entries(choices).map(([k,v]) => [k, v.name])) as Record<Metric,string>}/>
    </div>
    <div className="input-scroll">
      <table style={{ minWidth:238 + columns.length * 164 }}>
        <thead><tr>
          <th scope="col" title={names.join(', ')}><span className="ellipsis">{names.join(', ')}</span></th>
          {columns.map(p => <th scope="col" key={p.id}><div className="row"><Dot color={p.color}/><span className="ellipsis" title={p.name}>{p.name}</span></div></th>)}
        </tr></thead>
        <tbody>{rows.slice(start,end).map(({values,processes},i) => <tr key={i + start}>
          <th scope="row">{values.map((value,j) =>
            <code className="ellipsis" title={names[j] + ' = ' + JSON.stringify(value)} key={j}>
              {names.length > 1 && <span>{names[j]} = </span>}{value || '""'}
            </code>)}</th>
          {columns.map(p => {
            const series: Sample[] = processes.get(p.id) ?? []
            if (!series.length) return <td key={p.id}>—</td>
            const failures = series.filter(s => s.errors.length)
            const mean = summarize(series,metric,task.options.units)?.mean
            const point = failures[0] || series[0]
            return <td key={p.id}>
              <button type="button" onClick={()=>inspect(p,point)} title={failures[0]?.errors[0] || 'Inspect sample'}>
                <b className="ellipsis">{mean == null ? '—' : metricLabel(mean, choices[metric])}</b>
                <small>{series.length - failures.length} passed{failures.length > 0 && <span className="red"> · {failures.length} failed</span>}</small>
              </button>
            </td>
          })}
        </tr>)}</tbody>
      </table>
    </div>
    <div className="row input-footer">
      <span>Means exclude warmups and failed executions. Select a value to inspect a sample.</span>
      {rows.length > pageSize && <><span className="grow"/>
        <span>{start + 1}–{end} of {rows.length}</span>
        <IconButton icon={ChevronLeft} label="Previous inputs" disabled={!start} onClick={()=>setStart(start - pageSize)}/>
        <IconButton icon={ChevronRight} label="Next inputs" disabled={end >= rows.length} onClick={()=>setStart(end)}/>
      </>}
    </div>
  </section>
}
