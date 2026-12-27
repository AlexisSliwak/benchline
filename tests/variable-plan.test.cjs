const test = require('node:test')
const assert = require('node:assert/strict')
const { defaults, variableReader } = require('../dist/shared/model')
const { groupByInput } = require('../dist/shared/stats')
const { listSummary, variablePlan } = require('../dist/shared/variablePlan')
const { appendRange, rangeEndsAt } = require('../dist/shared/numberRange')

const cycle = (key,value) => ({key,value,cycle:true})
const plan = (variables,iterations,warmups=0) => variablePlan({variables,options:{...defaults,iterations,warmups}})

test('cycling lists advance together and the shorter phase is a prefix, even when it is the measured one', () => {
  const lists = [cycle('size','1\n2'),{key:'fixed',value:'private'},cycle('shape','small\n\nlarge')]
  const result = plan(lists,4,8)
  assert.equal(result.period,6)
  assert.deepEqual(result.columns.map(({pair,length})=>[pair.key,length]),[['size',2],['shape',3]])
  assert.equal(result.measure.distinct,4)
  assert.equal(result.warmup.distinct,6)
  assert.equal(result.measure.empty,1)
  assert.equal(result.warmup.empty,3)
  assert.deepEqual(result.warmup.rows.map(r=>r.first),[1,2,3,4,5,6,1,2])
  assert.deepEqual(result.warmup.rows.map(r=>r.uses),[2,2,1,1,1,1,2,2])
  assert.deepEqual(result.measure.rows.map(r=>r.uses),[1,1,1,1])
  assert.deepEqual(result.measure.rows.map(r=>r.emptyColumn),[-1,1,-1,-1])
  assert.equal(plan([cycle('a','1\n2'),cycle('b','x\ny\nz\nw')],20).period,4)
})

test('equal values on different lines repeat before the line pattern wraps', () => {
  const values = 'A\r\n\r\nA\r\n \r\nA\r\n'
  assert.deepEqual(listSummary(values),{count:6,empty:2,firstEmpty:2,repeats:3,firstRepeat:3})
  assert.deepEqual(listSummary(''),{count:1,empty:1,firstEmpty:1,repeats:0,firstRepeat:0})
  assert.deepEqual(listSummary('a\rb\r\nb\r'),{count:2,empty:0,firstEmpty:0,repeats:0,firstRepeat:0})
  const result = plan([cycle('left',values),cycle('__proto__','z\nx')],7)
  assert.equal(result.period,6)
  assert.deepEqual(result.warmup,{distinct:0,empty:0,rows:[]})
  assert.equal(result.measure.distinct,3)
  assert.equal(result.measure.empty,2)
  assert.deepEqual(result.measure.rows.map(r=>r.first),[1,2,1,4,1,2,1])
  assert.deepEqual(result.measure.rows.map(r=>r.uses),[4,2,4,1,4,2,4])
})

test('later lists still flag empty inputs when the first list already separates every iteration', () => {
  const unique = cycle('size','1\n2\n3\n4\n5')
  for (const text of ['','\r','\r\na','a\n','a\n\r\nb','a\n\nb','a\nb\nc\nd\ne\n','\n\n']) {
    const later = cycle('path',text)
    const read = variableReader(later)
    const result = plan([unique,later,cycle('blank','')],5,2)
    assert.equal(result.measure.distinct,5)
    assert.equal(result.measure.empty,5)
    for (const row of result.measure.rows) assert.equal(row.emptyColumn,read(row.iteration)==='' ? 1 : 2)
  }
})

test('the preview agrees with results by input even for ambiguous separators, empty text and literal tokens', () => {
  const long = 'x'.repeat(30000)
  const pool = ['', 'a','a,b','b,c','c','\t','  ','\rvalue','"','{{phase}}','0','__proto__','🙂']
  for (let n=1; n<=23; n++) {
    const variables = [cycle('x','a,b\na'),cycle('y','c\nb,c'),cycle('long',long+'\r\n'+long),{key:'fixed',value:'literal'}]
    for (let j=0; j<n%7; j++) variables.push(cycle('v'+j,Array.from({length:j+1},(_,i)=>pool[(i*n+j)%pool.length]).join('\n')))
    const readers = variables.filter(v=>v.cycle).map(variableReader)
    const {measure} = plan(variables,4*n,12)
    const samples = measure.rows.map(({iteration})=>({iteration,processId:'p',warmup:false}))
    const {rows} = groupByInput(variables,samples)
    assert.equal(measure.distinct,rows.length)
    for (const {values,processes} of rows) {
      const group = processes.get('p')
      for (const {iteration} of group) {
        assert.deepEqual(values,readers.map(read=>read(iteration)))
        assert.deepEqual(measure.rows[iteration-1],{iteration,first:group[0].iteration,uses:group.length,emptyColumn:values.indexOf('')})
      }
    }
  }
})

test('the preview remains bounded by the plan, including large periods and the last allowed iteration', () => {
  const lists = Array.from({length:500},(_,i)=>cycle('v'+i,'a\nb'))
  lists[250] = cycle('middle','x\n'.repeat(100 * 101))
  lists[499] = cycle('last',Array.from({length:10000},(_,i)=>String(i)).join('\n'))
  const result = plan(lists,10000,1000)
  assert.equal(result.period,undefined)
  assert.equal(result.measure.distinct,10000)
  assert.equal(result.warmup.distinct,1000)
  assert.deepEqual(result.measure.rows.at(-1),{iteration:10000,first:10000,uses:1,emptyColumn:-1})
  assert.equal(plan([lists[499]],10000).period,10000)
  assert.equal(plan([cycle('x','\n'.repeat(65536))],1).columns[0].length,65537)
  for (const invalid of [-1,0,1.5,10001,Infinity,Number.MAX_SAFE_INTEGER]) assert.ok(plan(lists,invalid).issue)
  assert.ok(plan(lists,1,1001).issue)
  assert.ok(plan([cycle('x','x'.repeat(65537))],1).issue)
  assert.ok(plan([cycle('x','1'),cycle('x','2')],1).issue)
  assert.ok(plan([{key:'constant',value:'secret'}],1).issue)
})

test('appending a numeric range preserves every existing value and enforces the combined limits', () => {
  for (const current of ['a\nb','a\r\nb','a\n','a\r\n','a\r','a\r\nb\nc','a\r\nb\r']) {
    const original = current.split(/\r?\n/)
    const appended = appendRange(current,['1','2','3'])
    assert.equal(appended.count,original.length+3)
    assert.ok(appended.value.startsWith(current))
    assert.deepEqual(appended.value.split(/\r?\n/),[...original,'1','2','3'])
  }
  assert.equal(appendRange('a\r\nb',['1','2']).value,'a\r\nb\r\n1\r\n2')
  assert.equal(appendRange('x'.repeat(65534),['1']).value.length,65536)
  assert.match(appendRange('x'.repeat(65535),['1']).error,/too long/)
  assert.equal(appendRange('x\n'.repeat(9998),['1']).count,10000)
  assert.match(appendRange('x\n'.repeat(9999),['1']).error,/too long/)
  assert.equal(rangeEndsAt(['1','1.5'],' +001.500 '),true)
  assert.equal(rangeEndsAt(['1','0'],'-0.0'),true)
  assert.equal(rangeEndsAt(['9007199254740992'],'9007199254740993'),false)
})
