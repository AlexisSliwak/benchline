const { test } = require('node:test')
const assert = require('node:assert/strict')
const { newTask, newProcess } = require('../dist/shared/model')
const { matchesHistoryStatus, previousRuns, configurationChanges } = require('../dist/shared/history')

test('history filters follow the badge and still find stopped runs with errors', () => {
  const matching = run => ['passed','failed','stopped','interrupted','examples']
    .filter(status => matchesHistoryStatus(run,status))
  assert.deepEqual(matching({state:'completed',example:true}),['passed','examples'])
  assert.deepEqual(matching({state:'completed',failed:1}),['failed'])
  assert.deepEqual(matching({state:'completed',error:'Write failed'}),['failed','interrupted'])
  assert.deepEqual(matching({state:'stopped',error:'Write failed'}),['failed','stopped'])
  assert.deepEqual(matching({state:'interrupted'}),['interrupted'])
})

test('previous means strictly earlier on the same task, excluding examples and preserving list order', () => {
  const run = (id,startedAt,taskId='sort') => ({id,taskId,startedAt})
  const history = [run('newest',5),run('other',4,'json'),run('first',1),run('second',2),
    {...run('example',3),example:true},run('copy',2)]
  const original = structuredClone(history)
  const previous = previousRuns(history)
  assert.deepEqual(history,original)
  assert.equal(previous.size,3)
  assert.equal(previous.get('second').id,'first')
  assert.equal(previous.get('copy').id,'first')
  assert.equal(previous.get('newest').startedAt,2)
})

function setup() {
  const task = newTask('Fixture')
  task.processes = [newProcess(0),newProcess(1)]
  const machine = {platform:'linux',arch:'x64',cpu:'Original',cores:4,ram:1024,native:true,version:'0.1.2'}
  return {task,machine,previews:true}
}

test('removing the last custom metric restores the original setup', () => {
  const a = setup(), b = structuredClone(a)
  b.task.measurements = []
  assert.deepEqual(configurationChanges(a,b),[])
  assert.deepEqual(configurationChanges(b,a),[])
  b.task.measurements.push({id:'size',name:'Size',source:'stdout',format:'number',unit:'B',selector:'',min:'',max:''})
  assert.deepEqual(configurationChanges(a,b),[['Task','Custom metrics']])
  assert.equal(a.task.measurements,undefined)
})

test('comparison lists the recorded options in A to B order and swaps exactly', () => {
  const a = setup(), b = structuredClone(a)
  b.task.options = {iterations:10,warmups:0,delayMs:25,timeoutMs:1000,order:'grouped',keep:'errors',units:0.5}
  b.previews = false
  assert.deepEqual(Object.fromEntries(configurationChanges(a,b)),{
    Iterations:'20 → 10', Warmups:'2 → 0', Delay:'0 ms → 25 ms', Timeout:'30000 ms → 1000 ms',
    'Execution order':'Round robin → Group by process', 'Retain full output':'Never → On failure',
    'Work units':'1 → 0.5', 'Output previews':'On → Off'
  })
  assert.deepEqual(configurationChanges(b,a),configurationChanges(a,b).map(([name,detail]) =>
    [name,detail.split(' → ').reverse().join(' → ')]))
})

test('comparison aligns by process ID and reports moves separately from additions and removals', () => {
  const a = setup(), b = structuredClone(a)
  b.task.processes.reverse()
  assert.deepEqual(configurationChanges(a,b),[['Process order','Reordered']])
  b.task.processes[0].args.push('private')
  assert.deepEqual(configurationChanges(a,b)[0],['Process 2 → 1','Arguments'])
  b.task.processes[1] = {...newProcess(2),selected:false}
  assert.deepEqual(Object.fromEntries(configurationChanges(a,b)),{
    'Process 2 → 1':'Arguments','Process 2 in B':'Added, unselected','Process 1 in A':'Removed, selected in A'
  })
})

test('comparison ignores object key order and keeps long inputs, paths, credentials and imported text private', () => {
  const a = setup()
  a.task.input = {type:'text',value:'A'.repeat(4_000_000)}
  const b = structuredClone(a)
  b.task = Object.fromEntries(Object.entries(b.task).reverse())
  assert.deepEqual(configurationChanges(a,b),[])
  b.task.input.value = b.task.input.value.slice(0,-1) + 'B'
  b.task.cwd = '/private-home'
  b.task.variables.push({key:'private_input',value:'private-value'})
  b.task['private-property'] = 'private-data'
  b.machine.version = 'private-version'
  Object.assign(b.task.processes[0],{command:'private-command',name:'private-name',selected:false,
    env:[{key:'private_key',value:'private-value'}],checks:[{value:'private-check'}]})
  const changes = Object.fromEntries(configurationChanges(a,b))
  assert.match(changes.Task,/Shared input/)
  assert.match(changes.Task,/Working directory/)
  assert.match(changes.Task,/Variables/)
  assert.match(changes.Task,/Other saved fields/)
  assert.match(changes['Process 1'],/Executable/)
  assert.match(changes['Process 1'],/Deselected in B/)
  assert.match(changes['Process 1'],/Environment/)
  assert.match(changes['Process 1'],/Checks/)
  assert.equal(changes.Machine,'App version')
  assert.doesNotMatch(JSON.stringify(changes),/private|AAAA/)
})
