import { useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowDownUp, ArrowUp, ChevronLeft, ChevronRight, Expand, Search, X } from 'lucide-react'
import { shortValue } from '../shared/command'
import { selected, type Run, type Sample } from '../shared/model'
import { processLabels } from '../shared/processLabels'
import { catalog, groupByInput, metric as reading, statistics, summarize, type Metric, type Statistic } from '../shared/stats'
import { Button, Dot, IconButton, Json, label, Modal, Select } from './kit'
import { metricLabel } from './Chart'
import type { ProcessActions } from './Processes'

const pageSize = 12, inputWidth = 238
export function InputBreakdown({ run, inspect }: { run: Run; inspect: ProcessActions['inspect'] }) {
  const [metric, setMetric] = useState<Metric>('time')
  const [statistic, setStatistic] = useState<Statistic>('mean')
  const [sort, setSort] = useState<{id:string; descending:boolean}>()
  const [start, setStart] = useState(0)
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState('')
  const [review, setReview] = useState<string[]>()
  const [failedOnly, setFailedOnly] = useState(false)
  const search = useRef<HTMLInputElement>(null)
  const { task, samples } = run
  const { names, rows } = useMemo(() => groupByInput(task.variables, samples), [task.variables, samples])
  const ordered = useMemo(() => {
    if (!sort) return rows
    // Compute each key once, across all pages. Gaps and overflows stay last in both directions.
    return rows.map(row => {
      const series = row.processes.get(sort.id)
      const value = series && summarize(series,metric,task.options.units)?.[statistic]
      return {row,value:Number.isFinite(value) ? value : undefined}
    }).sort((a,b) => {
      if (a.value === undefined) return b.value === undefined ? 0 : 1
      if (b.value === undefined) return -1
      return sort.descending ? b.value - a.value : a.value - b.value
    }).map(item => item.row)
  }, [rows,sort,metric,statistic,task.options.units])
  const failingRows = useMemo(() => run.failed ? ordered.filter(row =>
    [...row.processes.values()].some(series => series.some(s => s.errors.length))) : [], [ordered,run.failed])
  const source = failedOnly ? failingRows : ordered
  const term = query.toLowerCase()
  const results = useMemo(() => {
    if (!term) return source
    // Different combinations can reuse the same long variable value thousands of times.
    const found = new Map<string,boolean>()
    function matches(value: string) {
      const cached = found.get(value)
      if (cached !== undefined) return cached
      const match = value.toLowerCase().includes(term)
      found.set(value,match)
      return match
    }
    const column = names.indexOf(scope)
    return source.filter(row => column === -1 ? row.values.some(matches) : matches(row.values[column]))
  }, [source,term,names,scope])
  const choices = catalog(task.measurements)
  const columns = selected(task)
  const labels = processLabels(columns.map(p => p.name),(name,n) => name + ' · Process ' + n)
  if (!rows.length) return null
  const end = Math.min(start + pageSize, results.length)
  function find(value: string) {
    setQuery(value)
    setStart(0)
  }
  function clear() {
    find('')
    search.current?.focus()
  }
  return <section className="panel input-breakdown" aria-label="Results by input">
    <div className="panel-heading">
      <h2>Results by input</h2>
      <span className="selection-count" role="status">{(term || failedOnly) && results.length + ' of '}{label(rows.length,'combination')}</span>
      <span className="grow"/>
      <div className="row input-filters">
        {rows.length > 1 && <div className="search-field"><Search size={16}/>
          <input ref={search} aria-label="Find input values" placeholder="Find values…" value={query} onChange={e => find(e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) clear() }}/>
          {query && <IconButton label="Clear input search" icon={X} size={15} onClick={clear}/>}
        </div>}
        {rows.length > 1 && names.length > 1 && <Select label="Search within variable" value={scope}
          set={key => { setScope(key); setStart(0) }}
          options={{'':'All variables',...Object.fromEntries(names.map(name => [name,name]))}}/>}
        {rows.length > 1 && failingRows.length > 0 && <Button size="sm" aria-pressed={failedOnly}
          onClick={() => { setFailedOnly(!failedOnly); setStart(0) }}>With failures</Button>}
        <Select label="Input breakdown statistic" value={statistic} set={key => { setStatistic(key); if (sort) setStart(0) }} options={statistics}/>
        <Select label="Input breakdown metric" value={metric} set={key => { setMetric(key); if (sort) setStart(0) }}
          options={Object.fromEntries(Object.entries(choices).map(([k,v]) => [k, v.name])) as Record<Metric,string>}/>
      </div>
    </div>
    {!results.length ? <div className="row no-inputs">
      <span>No matching inputs.</span>
      <Button size="sm" onClick={() => { clear(); setScope(''); setFailedOnly(false) }}>Clear input filters</Button>
    </div> : <div className="input-scroll" style={{scrollPaddingLeft:inputWidth}}>
      <table style={{ minWidth:inputWidth + columns.length * 164 }} aria-label={statistics[statistic] + ' by input'}
        onFocus={e => {
          // A partially visible header or reading can be behind the sticky input column.
          if (e.target.matches(':focus-visible') && !e.target.closest('th:first-child'))
            e.target.scrollIntoView({block:'nearest',inline:'nearest'})
        }}>
        <thead><tr>
          <th scope="col" title={names.join(', ')}><span className="ellipsis">{names.join(', ')}</span></th>
          {columns.map((p,i) => {
            const active = sort?.id === p.id ? sort : undefined
            const next = !active ? {id:p.id,descending:true} : active.descending ? {id:p.id,descending:false} : undefined
            const Icon = !active ? ArrowDownUp : active.descending ? ArrowDown : ArrowUp
            const header = <span className="row"><Dot color={p.color}/><span className="ellipsis" title={labels[i]}>{labels[i]}</span></span>
            return <th scope="col" key={p.id} aria-sort={active ? active.descending ? 'descending' : 'ascending' : undefined}>
              {rows.length > 1 ? <button type="button" aria-label={'Sort inputs by ' + labels[i]}
                title={labels[i] + ' · ' + (next ? next.descending ? 'Sort descending' : 'Sort ascending' : 'Restore input order')}
                onClick={() => { setSort(next); setStart(0) }}>{header}<Icon size={14} aria-hidden/></button> : header}
            </th>
          })}
        </tr></thead>
        <tbody>{results.slice(start,end).map(({values,processes},i) => <tr key={i + start}>
          <th scope="row"><button type="button" aria-haspopup="dialog" title="Review full input values" onClick={() => setReview(values)}>
            <span>{values.map((value,j) =>
              <code className="ellipsis" title={names[j] + ' = ' + JSON.stringify(shortValue(value,256))} key={j}>
                {names.length > 1 && <span>{names[j]} = </span>}{shortValue(value) || '""'}
              </code>)}</span><Expand size={14} aria-hidden/>
          </button></th>
          {columns.map(p => {
            const series: Sample[] = processes.get(p.id) ?? []
            if (!series.length) return <td key={p.id}>—</td>
            const failures = series.filter(s => s.errors.length)
            const passed = series.length - failures.length
            const summary = summarize(series,metric,task.options.units)
            const count = summary?.count ?? 0
            const point = failures[0] ?? series.find(s => reading(s,metric,task.options.units) !== null) ?? series[0]
            return <td key={p.id}>
              <button type="button" onClick={()=>inspect(p,point,metric)} title={failures[0]?.errors[0] || 'Inspect sample'}>
                <b className="ellipsis">{summary && Number.isFinite(summary[statistic]) ? metricLabel(summary[statistic], choices[metric]) : '—'}</b>
                <small>{count < passed ? count + '/' + passed + ' readings' : passed + ' passed'}
                  {failures.length > 0 && <span className="red"> · {failures.length} failed</span>}</small>
              </button>
            </td>
          })}
        </tr>)}</tbody>
      </table>
    </div>}
    <div className="row input-footer">
      <span>{statistics[statistic]}s use successful measured readings. Select a value to inspect a sample.</span>
      {results.length > pageSize && <><span className="grow"/>
        <span>{start + 1}–{end} of {results.length}</span>
        <IconButton icon={ChevronLeft} label="Previous inputs" disabled={!start} onClick={()=>setStart(start - pageSize)}/>
        <IconButton icon={ChevronRight} label="Next inputs" disabled={end >= results.length} onClick={()=>setStart(end)}/>
      </>}
    </div>
    {review && <Modal title="Input values" subtitle="Cycling variables for this combination" width={620}
      close={() => setReview(undefined)} footer={<><span className="grow"/><Button onClick={() => setReview(undefined)}>Done</Button></>}>
      <div className="modal-body"><Json value={Object.fromEntries(names.map((name,i) => [name,review[i]]))}/></div>
    </Modal>}
  </section>
}
