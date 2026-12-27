// A run has at most 10,000 iterations and a variable at most 65,536 characters.
const maxValues = 10000, maxLength = 65536
const limits = 'A list holds up to 10,000 values and 65,536 characters.'

// Exact integers with a decimal scale. Binary fractions would turn 0.1 + 0.2 into 0.30000000000000004.
function decimal(text:string) {
  // Check the length first. A long paste would make the pattern backtrack for seconds.
  const match = text.length <= 100 && /^([+-]?)(\d*)\.?(\d*)$/.exec(text.trim())
  if (!match) return
  const [, sign, whole, fraction] = match
  if (!whole && !fraction) return
  // A factor's scale accumulates on every multiplication. Ignore insignificant zeros.
  const decimals = fraction.replace(/0+$/,'')
  return {digits:BigInt(sign + (whole || '0') + decimals), places:decimals.length}
}
const power = (places:number) => 10n ** BigInt(places)
function plain(digits:bigint, places:number) {
  const text = String(digits < 0n ? -digits : digits).padStart(places + 1,'0')
  const whole = text.slice(0,text.length - places)
  const fraction = text.slice(text.length - places).replace(/0+$/,'')
  return (digits < 0n ? '-' : '') + whole + (fraction && '.' + fraction)
}

export function rangeEndsAt(values:string[],end:string) {
  const last = decimal(end)
  return !!last && values.at(-1)===plain(last.digits,last.places)
}

export function appendRange(current:string,values:string[]) {
  const error = 'The combined list is too long. '+limits
  if (current.length>maxLength) return {error}
  const count = (current.match(/\n/g)?.length ?? 0)+1+values.length
  // Preserve existing lines, including a final empty value or literal CR.
  const separator = current.includes('\r\n') && !/(^|[^\r])\n/.test(current) ? '\r\n' : '\n'
  const value = current + (current.endsWith('\r') ? '\r\n' : separator) + values.join(separator)
  return count>maxValues || value.length>maxLength ? {error} : {value,count}
}

// Lists the values from start through end, adding or multiplying by the same amount each time.
export function numberRange({start, end, by, multiply}:{start:string; end:string; by:string; multiply:boolean}): {values:string[]} | {error:string} {
  const first = decimal(start), last = decimal(end), change = decimal(by)
  if (!first || !last || !change) {
    const name = !first ? 'start' : !last ? 'end' : multiply ? 'factor' : 'step'
    return {error:'Enter the '+name+' as a plain number of up to 100 characters, such as 1024 or 0.5.'}
  }

  let places = Math.max(first.places,last.places,multiply ? 0 : change.places)
  let value = first.digits * power(places - first.places)
  let limit = last.digits * power(places - last.places)
  const down = limit < value
  const one = power(change.places)
  let step = 0n
  if (multiply) {
    if (value <= 0n || limit <= 0n) return {error:'Use a start and end above 0 to multiply.'}
    if (change.digits <= 0n || change.digits === one) return {error:'Use a factor above 0 other than 1, such as 2.'}
    if (value !== limit && (change.digits < one) !== down)
      return {error:down ? 'Use a factor below 1 to count down, such as 0.5.' : 'Use a factor above 1 to count up, such as 2.'}
  } else {
    step = change.digits * power(places - change.places)
    if (!step) return {error:'Use a step other than 0.'}
    if (value < limit && step < 0n) return {error:'Use a step above 0 to count up.'}
    // A lower end already says to count down.
    if (down && step > 0n) step = -step
  }
  if (value === limit) return {values:[plain(value,places)]}

  const values:string[] = []
  let length = -1
  while (down ? value >= limit : value <= limit) {
    const text = plain(value,places)
    length += text.length + 1
    if (values.length === maxValues || length > maxLength) return {error:'This range is too long. '+limits}
    values.push(text)
    if (multiply) {
      // Scale the end too, so fractions stay exact without a rounded division.
      value *= change.digits
      limit *= one
      places += change.places
    } else value += step
  }
  return {values}
}
