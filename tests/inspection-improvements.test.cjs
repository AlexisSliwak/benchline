const test = require('node:test')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { firstDifference, formatPreview, outputsMatch, pairOutputs } = require('../dist/shared/outputComparison.js')
const { sampleFilter, sampleSearch } = require('../dist/shared/sampleSearch.js')

const capture = text => ({text, bytes:Buffer.byteLength(text), sha256:createHash('sha256').update(text).digest('hex'), binary:false, truncated:false})
const sample = (iteration, value, extra = {}) => ({
  processId:'one',iteration,warmup:false,errors:[],stdout:capture(value),stderr:null,file:null,code:0,...extra
})

test('pin an exact record, including a duplicated iteration outside the current filter', () => {
  const pinned = sample(1,'A',{code:1})
  const duplicate = sample(1,'B')
  const warmup = sample(1,'A',{warmup:true,code:1})
  const missing = sample(3,'B',{stdout:null,code:null})
  const entries = [warmup,duplicate,missing]
  const samples = [pinned,...entries]
  const result = pairOutputs(samples,pinned,entries,'stdout','stdout')
  assert.equal(result.matching(duplicate),pinned)
  assert.equal(result.matching(warmup),pinned)
  assert.deepEqual(result.differences,[1])
  assert.equal(result.compared,2)
  assert.deepEqual(pairOutputs(samples,pinned,entries,'exit','exit').differences,[1])
  assert.equal(pairOutputs(samples,pinned,entries,'exit','stdout').compared,0)
  assert.equal(pairOutputs(samples,pinned,entries,'file','stdout').compared,0)
})

test('find literal terms across visible error messages and output previews, with the matching source', () => {
  const item = sample(1,'tail [A].+ 🐈',{stderr:capture('More detail'),errors:['Exit code 1','More [a].+']})
  const find = (text,scope='all') => sampleSearch(text,scope,true,false)(item)
  assert.deepEqual(find('[a].+'),{field:'errors',text:'More [a].+',at:5})
  assert.deepEqual(find('[a].+','stdout'),{field:'stdout',text:item.stdout.text,at:5})
  assert.equal(find('tail [a].+ 🐈').field,'stdout')
  assert.equal(find('DETAIL').field,'stderr')
  assert.equal(find('detail','stdout'),undefined)
  assert.equal(find('tail .*'),undefined)
  assert.equal(find('detail','errors'),undefined)
})

test('find exact iteration and exit code, including zero, and cache each immutable sample for live updates', () => {
  let reads = 0
  const item = sample(12,'ok',{code:0})
  item.stdout = {bytes:2,get text() { reads++; return 'ok' }}
  const find = sampleSearch('ok','all',true,false)
  assert.equal(find(item).at,0)
  assert.equal(find(item).at,0)
  assert.equal(reads,1)
  assert.equal(sampleSearch('1','iteration',true,false)(item),undefined)
  assert.equal(sampleSearch('12','iteration',true,false)(item).field,'iteration')
  assert.equal(sampleSearch('0','exit',true,false)(item).field,'exit')
  assert.equal(sampleSearch('0','exit',true,false)({...item,code:10}),undefined)
  assert.equal(sampleSearch('0','exit',true,false)({...item,code:null}),undefined)
})

test('search never probes disabled, empty or inapplicable output previews', () => {
  const hidden = {bytes:12,get text() { throw Error('Read hidden preview') }}
  const empty = {bytes:0,get text() { throw Error('Read an empty capture') }}
  const item = sample(1,'',{stdout:hidden,stderr:hidden,file:hidden})
  for (const field of ['all','stdout','stderr','file'])
    assert.equal(sampleSearch('secret',field,false,true)(item),undefined)
  const noFile = {...item,stdout:null,stderr:empty}
  assert.equal(sampleSearch('secret','all',true,false)(noFile),undefined)
  assert.equal(sampleSearch('secret','file',true,false)(noFile),undefined)
  const file = {...noFile,file:capture('secret')}
  assert.equal(sampleSearch('secret','all',true,true)(file).field,'file')
  assert.equal(sampleSearch('secret','file',true,true)(file).field,'file')
  assert.equal(sampleSearch('broken','all',false,true)({...item,errors:['broken']}).field,'errors')
})

test('incomplete local captures have no false output matches, previews or search hits',()=>{
  const left={...capture('abc'),sha256:undefined}
  const right={...capture('xyz'),sha256:undefined}
  assert.equal(outputsMatch(left,right),null)
  assert.equal(outputsMatch({...left,sha256:''},right),null)
  assert.equal(outputsMatch({...left,bytes:undefined},capture('abc')),null)
  assert.equal(firstDifference(left,right,true),undefined)
  for (const text of [null,undefined,{},7]) {
    const broken={...capture('abc'),text}
    assert.equal(formatPreview(broken),undefined)
    assert.equal(firstDifference(broken,capture('xyz'),true),undefined)
    const find=sampleSearch('x','all',true,false)
    assert.equal(find(sample(1,'',{stdout:broken})),undefined)
    assert.equal(find(sample(2,'',{stdout:broken,stderr:capture('x')})).field,'stderr')
  }
})

test('extending a text search revisits only existing matches while new samples, exact numbers and Unicode remain searchable',()=>{
  const search=sampleFilter('all',true,false)
  const first=sample(1,'Alpha'), second=sample(10,'Beta'), later=sample(11,'Alphabet')
  let reads=0
  const output=second.stdout
  Object.defineProperty(second,'stdout',{get(){reads++;return output}})
  const samples=[first,second]
  assert.deepEqual(search(samples,'Al').entries,[first])
  const scanned=reads
  assert.deepEqual(search(samples,'Alpha').entries,[first])
  assert.equal(reads,scanned,'The previous miss cannot match an extended literal query')
  assert.deepEqual(search([...samples,later],'Alphabet').entries,[later])
  assert.deepEqual(search(samples,'a').entries,samples)
  assert.deepEqual(search(samples,'bet').entries,[second])
  assert.equal(search(samples,undefined).entries,samples)
  const numeric=sampleFilter('iteration',true,false)
  assert.deepEqual(numeric(samples,'1').entries,[first])
  assert.deepEqual(numeric(samples,'10').entries,[second])
  const unicode=[sample(1,'🐈')]
  assert.deepEqual(search(unicode,'\ud83d').entries,[])
  assert.deepEqual(search(unicode,'🐈').entries,unicode)
})

test('literal preview search handles long repeated hex prefixes and Unicode folding',()=>{
  const text='0'.repeat(8188)+'aBcD'
  const binary=sample(1,'',{stdout:{binary:true,bytes:4096,text}})
  const search=query=>sampleSearch(query,'stdout',true,false)(binary)
  assert.equal(search('0'.repeat(511)+'B'),undefined)
  assert.equal(search('0'.repeat(511)+'A').at,8188-511)
  assert.equal(search('bcD').at,8189)
  assert.equal(sampleSearch('K','stdout',true,false)(sample(2,'İ K')).at,2)
})

test('short and long literal queries keep offsets, case folding and the first matching field',()=>{
  for (const size of [1,9,10,11,12,511]) {
    const token='a'.repeat(size-1)+'K'
    const text='..'+token.toLowerCase()+' '+token
    const find=sampleSearch(token,'all',true,false)
    assert.deepEqual(find(sample(1,text,{stderr:capture(token)})),{field:'stdout',text,at:2})
    const unicode='İ 🐈 '+token.slice(0,-1)+'K'
    assert.deepEqual(find(sample(2,unicode)),{field:'stdout',text:unicode,at:5})
    assert.equal(find(sample(3,'b'.repeat(size))),undefined)
  }
})

test('show escaped whitespace and number binary rows from one without modifying captures', () => {
  const text = capture(' "ok"\\\t\r\n\u202e\u200b')
  const escaped = formatPreview(text)
  assert.equal(escaped,'"\\u0020\\"ok\\"\\\\\\t\\r\\n\\u202e\\u200b"')
  assert.equal(JSON.parse(escaped),text.text)
  const binary = {binary:true,text:'4100ff2e0a0d213942',bytes:9,truncated:false}
  const rows = formatPreview(binary).split('\n')
  assert.match(rows[0],/^   1  41 00 ff 2e 0a 0d 21 39  A··\.··!9$/)
  assert.match(rows[1],/^   9  42 +B$/)
  assert.equal(formatPreview({...binary,text:'00GG'}),undefined)
  assert.equal(formatPreview({...binary,bytes:8}),undefined)
  const full = formatPreview({binary:true,text:'ab'.repeat(4096),bytes:65536,truncated:true})
  assert.equal(full.split('\n').length,512)
  assert.match(full.split('\n').at(-1),/^4089  ab/)
})
