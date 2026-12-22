const { test } = require('node:test')
const assert = require('node:assert/strict')
const { newTask, newProcess } = require('../dist/shared/model')
const { same } = require('../dist/shared/taskChanges')

// Compare runs warns when the recorded task or machine differs between two reports.
const machine = { platform:'Linux', arch:'x64', cpu:'Example CPU', cores:8, ram:8 * 1024 ** 3, native:true, version:'0.1.2' }
function recorded() {
  const task = newTask('Sort')
  task.input = { type:'text', value:'3\n1\n2' }
  task.measurements = [{ id:'n', name:'Count', unit:'items', format:'number', source:'stdout', selector:'', min:'', max:'' }]
  task.processes = ['a','b'].map((id,i) => ({
    ...newProcess(i), id, name:id, command:'sort', args:['--first','--second'], env:[{ key:'LC_ALL', value:'C' }]
  }))
  return JSON.parse(JSON.stringify({ task, machine }))
}
const reverse = value => Object.fromEntries(Object.entries(value).reverse())
const warns = (a,b) => ({ task:!same(a.task,b.task), machine:!same(a.machine,b.machine) })

test('reports with reordered keys at every level match', () => {
  const a = recorded()
  const b = structuredClone(a)
  b.task = reverse(b.task)
  b.task.options = reverse(b.task.options)
  b.task.input = reverse(b.task.input)
  b.task.measurements = b.task.measurements.map(reverse)
  b.task.processes = b.task.processes.map(p => reverse({ ...p, stdin:reverse(p.stdin), env:p.env.map(reverse) }))
  b.machine = reverse(b.machine)
  const copy = JSON.parse(JSON.stringify(b))
  assert.deepEqual(copy,a)
  // The previous check compared serialized text, which depends on key order.
  assert.notEqual(JSON.stringify(copy.task),JSON.stringify(a.task))
  assert.notEqual(JSON.stringify(copy.machine),JSON.stringify(a.machine))
  assert.deepEqual(warns(a,copy),{ task:false, machine:false })
  assert.deepEqual(warns(copy,a),{ task:false, machine:false })
})

test('every recorded difference is reported in both directions', () => {
  const a = recorded()
  const task = [
    b => { b.task.name = 'Renamed' },
    b => { b.task.processes[1].name = 'Renamed' },
    b => { b.task.processes[0].args.reverse() },
    b => { b.task.processes.reverse() },
    b => { b.task.processes.pop() },
    b => { b.task.options.units = { ...b.task.options.units, time:'s' } },
    b => { b.task.measurements[0].unit = 'lines' },
    b => { b.task.input.value += '\n' },
    b => { b.task.processes[0].env[0].value = 'en_US' },
    b => { b.task.processes[0].stdin = null },
    b => { b.task.processes[0].exitCodes = [0,1] },
    b => { b.task.label = 'Extra key' },
    b => { b.task.cwd = 0 },
  ]
  const recordedMachine = [
    b => { b.machine.platform = 'Different OS' },
    b => { b.machine.version = '0.1.3' },
    b => { b.machine.cores = '8' },
    b => { b.machine.native = false },
    b => { b.machine.gpu = null },
    b => { delete b.machine.arch },
    b => { b.machine = null },
  ]
  for (const [changes,expected] of [[task,{ task:true, machine:false }],[recordedMachine,{ task:false, machine:true }]]) {
    for (const change of changes) {
      const b = structuredClone(a)
      change(b)
      assert.deepEqual(warns(a,b),expected,change.toString())
      assert.deepEqual(warns(b,a),expected,change.toString())
    }
  }
})

test('missing and undefined values match like their saved JSON, nulls match only nulls', () => {
  const a = recorded()
  const b = structuredClone(a)
  b.task.label = undefined
  b.machine.extra = undefined
  assert.deepEqual(warns(a,b),{ task:false, machine:false })
  assert.equal(same(null,null),true)
  assert.equal(same(undefined,undefined),true)
  for (const [x,y] of [[null,{}],[null,undefined],[null,0],[[],{}],[{},[]],[[null],[]],[{ a:null },{}],['1',1]]) {
    assert.equal(same(x,y),false,JSON.stringify([x,y]))
    assert.equal(same(y,x),false,JSON.stringify([y,x]))
  }
})

test('a large task input is compared exactly', () => {
  const a = recorded()
  a.task.input.value = 'A'.repeat(4_000_000)
  const b = JSON.parse(JSON.stringify(a))
  assert.equal(same(a.task,b.task),true)
  b.task.input.value = b.task.input.value.slice(0,-1) + 'B'
  assert.equal(same(a.task,b.task),false)
})
