const test=require('node:test')
const assert=require('node:assert/strict')

test('both channels publish Windows setup and native Linux packages with stable download names',async()=>{
  const {installerInfo}=await import('../scripts/installers.mjs')
  for (const version of ['0.1.1','0.1.2-nightly.20261218.1']) {
    const prefix='Benchline-'+version
    const windows=installerInfo(version,'win32','x64')
    const linux=installerInfo(version,'linux','x64')
    assert.deepEqual(windows.names,[prefix+'-windows-x64-setup.exe'])
    assert.deepEqual(linux.names,[prefix+'-linux-x64.deb',prefix+'-linux-x64.rpm'])
    assert.equal(windows.windowsVersion,version.includes('-')?'0.1.2.0':'0.1.1.0')
    assert.equal(linux.linuxVersion,version.includes('-')?'0.1.2~nightly.20261218.1':'0.1.1')
  }
})
test('installer builds reject malformed versions and unsupported targets',async()=>{
  const {installerInfo}=await import('../scripts/installers.mjs')
  for(const version of ['0.1','v0.1.0','0.1.2-alpha.1','../0.1.0','0.1.2-nightly.20261218.1\nRelease: 2'])
    assert.throws(()=>installerInfo(version,'win32','x64'),/version/)
  assert.throws(()=>installerInfo('0.1.0','linux','arm64'),/x64/)
  assert.throws(()=>installerInfo('0.1.0','darwin','x64'),/x64/)
})
