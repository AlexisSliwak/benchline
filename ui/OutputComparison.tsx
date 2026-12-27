import { firstDifference, outputsMatch, type OutputValue } from '../shared/outputComparison'
import { label } from './kit'
import './output-comparison.css'

function size(value: OutputValue) {
  if (value === null) return 'No data'
  if (typeof value === 'number') return 'Exit code ' + value
  return Number.isSafeInteger(value.bytes) && value.bytes>=0 ? label(value.bytes,'byte') : 'Size unavailable'
}

export function OutputComparison({ left, right, previews, leftLabel, rightLabel }: {
  left: OutputValue; right: OutputValue; previews: boolean; leftLabel: string; rightLabel: string
}) {
  const match = outputsMatch(left,right)
  const streams = left !== null && right !== null && typeof left !== 'number' && typeof right !== 'number'
  const difference = streams ? firstDifference(left,right,previews) : undefined
  const message = match === null ? left === null || right === null ?
    'Missing output for this sample.' : streams ? 'Size or SHA-256 unavailable.' : 'Choose two exit codes or two captured outputs.' :
    streams ? match ? 'Size and SHA-256 match' : 'Size or SHA-256 differs' :
      match ? 'Exit codes match' : 'Exit codes differ'
  return <div className="output-comparison">
    <div role="status">
      <strong className={match === null ? 'muted' : match ? 'good' : 'red'}>{message}</strong>
      {difference ? <span>First difference · {difference.location}</span> :
        streams && match===false && <span>{previews ? 'No difference visible in the available previews.' : 'Output previews were disabled.'}</span>}
    </div>
    {([[leftLabel,left,difference?.left],[rightLabel,right,difference?.right]] as const).map(([name,value,excerpt],i) =>
      <div key={i} className="output-side">
        <span className="ellipsis" title={name}>{name}</span><span>{size(value)}</span>
        {excerpt && <code dir="ltr">{excerpt.before}<mark>{excerpt.value}</mark>{excerpt.after}</code>}
      </div>)}
  </div>
}
