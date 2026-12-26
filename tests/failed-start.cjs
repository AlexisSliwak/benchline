// Isolated Electron entry point. Hold recovery until Chromium has painted and
// close the window while startup is failing, before an updater exists.
const {app,BrowserWindow}=require('electron')
const {once}=require('node:events')
const assert=require('node:assert/strict')

app.setPath('userData',process.env.BENCHLINE_DATA_DIR)
const {Storage}=require('../dist/desktop/storage')
const {startApp}=require('../dist/desktop/main')

globalThis.checkStartup=async ()=>{
  const prevent=event=>event.preventDefault()
  app.on('before-quit',prevent)
  const failure=Error('Workspace unavailable')
  const {promise,reject}=Promise.withResolvers()
  Storage.prototype.initialize=()=>promise
  const signal=AbortSignal.timeout(10000)
  const created=once(app,'browser-window-created',{signal})
  try {
    const failed=assert.rejects(startApp({build:{version:app.getVersion(),channel:'stable'}}),failure)
    const [,win]=await created
    let shown=false
    win.on('show',()=>{shown=true})
    await once(win,'ready-to-show',{signal})
    const closed=Promise.race([once(win,'closed',{signal}),
      once(process,'unhandledRejection',{signal}).then(([error])=>{throw error})])
    win.close()
    reject(failure)
    await failed
    await closed
    assert.equal(shown,false)
    return 'closed'
  } finally {
    for (const win of BrowserWindow.getAllWindows()) win.destroy()
    app.off('before-quit',prevent)
  }
}
