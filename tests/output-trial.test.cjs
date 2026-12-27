const test = require('node:test')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { CheckCache, Patterns, extractMetrics, verify } = require('../dist/desktop/checks')
const { newRule } = require('../dist/shared/model')
const { fieldLimit, maxChecks, maxMetrics } = require('../dist/shared/validate')
const { prepareTrial, evaluateTrial } = require('../dist/shared/outputTrial')

const rule = (kind, value = '', extra = '', source = 'result') => ({ ...newRule(kind), value, extra, source })
const metric = (format, selector = '', source = 'result', min = '', max = '') =>
  ({ id:'score', name:'Score', unit:'pts', format, selector, source, min, max })
const trial = (settings, samples) => evaluateTrial(prepareTrial(settings, samples))

test('sample output preserves whitespace, uses UTF-8 byte counts and digests, and keeps sources separate', async () => {
  const result = '  café 📐\r\n'
  const bytes = String(Buffer.byteLength(result))
  const digest = createHash('sha256').update(result).digest('hex').toUpperCase()
  const rules = [
    rule('exact',result),rule('trim','café 📐'),rule('contains',' '),rule('excludes','bad'),
    rule('bytes',bytes,bytes),rule('sha256',digest),rule('nonempty'),rule('empty','','','stderr'),
    rule('regex','^  CAFÉ','i'),rule('number','42','0.25','stdout'),
    rule('exact',result.replace('\r','')),rule('empty'),rule('nonempty','','','stderr'),
    rule('bytes','0','1'),rule('number','42','0.249','stdout'),rule('regex','missing'),
    rule('sha256','0'.repeat(64)),rule('contains','café')
  ]
  const results = await trial({rules},{result,stderr:'',stdout:' 42.25\n'})
  assert.deepEqual(results.slice(0,10).map(r=>r.status),Array(10).fill('Passed'))
  assert.deepEqual(results.slice(10,17).map(r=>r.status),Array(7).fill('Failed'))
  assert.match(results[10].detail,/Mismatch at character .*\\r\\n/)
  assert.match(results[13].detail,new RegExp('received '+bytes))
  assert.match(results[14].detail,/42.25/)
  assert.match(results[15].detail,/No match/)
  assert.match(results[16].detail,new RegExp(digest,'i'))
  assert.equal(results[17].status,'Passed')
})

test('JSON comparisons and metric extraction use the same pointer and numeric semantics as execution', async () => {
  const result = '{"a/b":{"~":[-0,"1.50"]},"x":true}'
  const rules = [
    rule('json','{"x":true,"a/b":{"~":[0,"1.50"]}}'),
    rule('pointer','0','/a~1b/~0/0'),rule('pointer','0','/a~1b/~0/00'),
    rule('pointer','0','/toString'),rule('pointer','invalid','/x'),rule('pointer','true','/x')
  ]
  const checks = await trial({rules},{result})
  assert.deepEqual(checks.map(r=>r.status),['Passed','Passed','Failed','Failed','Failed','Passed'])
  assert.match(checks[2].detail,/Missing JSON value/)
  assert.match(checks[4].detail,/valid JSON/)
  const metrics = [
    metric('pointer','/a~1b/~0/1','result','1.5','1.5'),metric('pointer','/x'),
    metric('number','','stdout','2'),metric('regex','^score=([0-9.]+)','stderr','','5'),
    metric('regex','[0-9.]+','stderr'),metric('regex','missing','stderr'),
    metric('regex','('),metric('pointer','missing'),metric('number','','stdout','3','2'),
    metric('number','','stdout')
  ]
  const rows = await trial({metrics},{result,stdout:' 0\n',stderr:'log\nscore=7.25'})
  assert.deepEqual(rows.map(r=>r.status),['Passed','Failed','Failed','Failed','Passed','Failed','Failed','Failed','Failed','Passed'])
  assert.deepEqual(rows.map(r=>r.value),[1.5,undefined,0,7.25,7.25,undefined,undefined,undefined,undefined,0])
  assert.match(rows[2].detail,/at least 2/)
  assert.match(rows[3].detail,/at most 5/)
  for (const text of ['', ' ', 'NaN', '1e400', '12 ms']) {
    const [invalid] = await trial({metrics:[metric('number')]},{result:text})
    assert.equal(invalid.status,'Failed')
    assert.match(invalid.detail,/finite number/)
  }
})

test('preparing a trial excludes external data, command arguments and expanded expectations', async () => {
  const secret = 'never transfer this'
  const rules = [
    { ...rule('custom',secret), args:[secret] },rule('reference',secret),rule('same'),
    rule('maxTime','1'),rule('maxMemory','1'),{ ...rule('exact',secret),expand:true },
    { ...rule('exact','{{input}}',secret),args:[secret],unused:secret },rule('nonempty',secret,secret)
  ]
  const before = structuredClone(rules)
  const request = prepareTrial({rules},{result:'{{input}}',stderr:secret})
  assert.ok(!JSON.stringify(request).includes(secret))
  const rows = await evaluateTrial(request)
  assert.ok(rows.slice(0,6).every(r=>r.status==='Skipped' && r.detail))
  assert.ok(rows.slice(6).every(r=>r.status==='Passed'))
  const numbers = prepareTrial({metrics:[metric('number',secret)]},{result:'12'})
  assert.ok(!JSON.stringify(numbers).includes(secret))
  assert.deepEqual(rules,before)
})

test('trials reject oversized source text and lists, cap transferred expectations and isolate invalid rows', async () => {
  const text = 'x'.repeat(fieldLimit)
  const rules = [
    rule('exact',text),rule('exact',text+'x'),rule('regex','x'.repeat(4097)),rule('regex','['),
    rule('bytes','3','1'),rule('pointer','1','bad'),rule('exact','short'),rule('nonempty')
  ]
  const rows = await trial({rules},{result:text})
  assert.deepEqual(rows.map(r=>r.status),['Passed','Skipped','Skipped','Failed','Failed','Failed','Failed','Passed'])
  assert.ok(rows[6].detail.length < 500)
  assert.throws(()=>prepareTrial({rules},{result:text+'x'}),/65,536/)
  assert.throws(()=>prepareTrial({rules:[rule('empty','','','__proto__')]},{}),/source/)
  assert.throws(()=>prepareTrial({rules:Array(maxChecks+1).fill(rule('empty'))},{result:''}),/checks/)
  assert.throws(()=>prepareTrial({metrics:Array(maxMetrics+1).fill(metric('number'))},{result:'1'}),/metrics/)
  const [invalid,valid] = await trial({rules:[rule('json','{}'),rule('contains','ok')]},{result:'ok'})
  assert.equal(invalid.status,'Failed')
  assert.equal(valid.status,'Passed')
})

test('the desktop verifier and sample trials agree on values, failed bounds and mismatch details', async t => {
  const samples = { result:'{"score":4}\n', stdout:'score=3', stderr:'12' }
  const data = Object.fromEntries(Object.entries(samples).map(([source,text])=>{
    const body = Buffer.from(text)
    return [source,{body,view:{bytes:body.length,sha256:createHash('sha256').update(body).digest('hex')}}]
  }))
  const rules = [
    rule('pointer','3','/score'),rule('regex','^score=\\d+$','','stdout'),
    rule('bytes','0','1'),rule('exact',samples.result.trim()),rule('sha256',data.stdout.view.sha256,'','stdout')
  ]
  const metrics = [
    metric('pointer','/score','result','','3'),metric('regex','score=(\\d+)','stdout'),
    metric('number','','stderr'),metric('regex','missing')
  ].map((item,index)=>({...item,id:'key'+index}))
  const patterns = new Patterns()
  t.after(()=>patterns.stop())
  const sample = { errors:[] }
  const context = { data, sample, patterns, cache:new CheckCache(), launch:{signal:new AbortController().signal} }
  await extractMetrics(metrics,context)
  await verify(rules,context)
  const readings = await trial({metrics},samples)
  const checks = await trial({rules},samples)
  assert.deepEqual(readings.map(row=>row.value),[4,3,12,undefined])
  assert.deepEqual(metrics.map(item=>sample.reported[item.id]),readings.map(row=>row.value))
  assert.deepEqual(sample.errors.map(error=>error.split(' · ')[1]),
    [...readings,...checks].filter(row=>row.status==='Failed').map(row=>row.detail))
})
