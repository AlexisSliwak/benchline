const test = require('node:test')
const assert = require('node:assert/strict')
const { parseCommandLine } = require('../dist/shared/pasteCommand')

test('paste splits only unquoted spaces and tabs and retains empty arguments', () => {
  assert.deepEqual(parseCommandLine(' \t"/opt/My Tools/show"   --name="two words"\t\'  a  b  \' "" \'\'  '),{
    command:'/opt/My Tools/show',args:['--name=two words','  a  b  ','','']
  })
  assert.deepEqual(parseCommandLine('printf "a\tb" x""y " "'),{command:'printf',args:['a\tb','xy',' ']})
  assert.deepEqual(parseCommandLine('  tool  '),{command:'tool',args:[]})
})

test('paste preserves ordinary backslashes, UNC paths and escaped quotes', () => {
  assert.deepEqual(parseCommandLine('"C:\\Program Files\\tool.exe" C:\\tmp\\new \\\\server\\share "a \\"quote\\"" it\\\'s'),{
    command:'C:\\Program Files\\tool.exe',args:['C:\\tmp\\new','\\\\server\\share','a "quote"',"it's"]
  })
  assert.deepEqual(parseCommandLine('tool "C:\\data\\\\" \'C:\\some folder\\\' \\n \\"word\\" tail\\'),{
    command:'tool',args:['C:\\data\\','C:\\some folder\\','\\n','"word"','tail\\']
  })
})

test('paste leaves variable references and quoted punctuation for the existing literal fields', () => {
  assert.deepEqual(parseCommandLine('{{node}} "{{examples}}/my file" --size={{size}} \\{{iteration}} $HOME %PATH% "a | b" \'*; $(cmd) >\''),
    {command:'{{node}}',args:['{{examples}}/my file','--size={{size}}','\\{{iteration}}','$HOME','%PATH%','a | b','*; $(cmd) >']})
})

test('incomplete, multiline and shell input cannot return a partial command', () => {
  for (const input of ['', '  ', '"" arg', '" tool " arg', 'tool "incomplete', "tool 'open", 'tool a\\ b',
    'tool\nnext','tool\r\n','tool "a\nb"','tool\u2028next','tool a\0b','X=1 tool','tool | other','tool&&other',
    'tool;next','tool > file','tool < file','tool $(next)','tool `next`','tool *.txt','tool # note']) {
    assert.deepEqual(Object.keys(parseCommandLine(input)),['error'],JSON.stringify(input))
  }
})

test('paste rejects direction controls anywhere, even inside quotes, without echoing the input', () => {
  const controls = [0x061c,0x200e,0x200f,0x202a,0x202b,0x202c,0x202d,0x202e,0x2066,0x2067,0x2068,0x2069]
  for (const code of controls) {
    const mark = String.fromCodePoint(code)
    for (const line of [mark+'tool','"tool'+mark+'.exe"','tool x'+mark,"tool 'x"+mark+"y'"]) {
      const result = parseCommandLine(line)
      assert.deepEqual(Object.keys(result),['error'],'U+'+code.toString(16))
      assert.match(result.error,/direction/i)
      assert.doesNotMatch(result.error,/\p{Bidi_Control}|tool/u)
    }
  }
  assert.match(parseCommandLine('x'.repeat(65535)+'\u202e').error,/direction/i)
})

test('paste keeps right-to-left letters, diacritics and joiners intact', () => {
  assert.deepEqual(parseCommandLine('طباعة "أهلًا بالعالم" "שלום עולם" می\u200cخواهم 👩\u200d💻'),{
    command:'طباعة',args:['أهلًا بالعالم','שלום עולם','می\u200cخواهم','👩\u200d💻']
  })
})

test('paste bounds the review before creating rows', () => {
  assert.equal(parseCommandLine('x'.repeat(65536)).command.length,65536)
  assert.match(parseCommandLine('x'.repeat(65537)).error,/long/i)
  assert.equal(parseCommandLine('tool'+' x'.repeat(4096)).args.length,4096)
  assert.match(parseCommandLine('tool'+' x'.repeat(4097)).error,/arguments/i)
})
