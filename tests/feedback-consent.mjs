import assert from 'node:assert/strict'
import { exercise } from './app-driver.mjs'

export function verifyFeedbackConsent() {
  return exercise(async ({app,page})=>{
    const links=()=>app.evaluate(()=>globalThis.testLinks)
    const review=()=>page.evaluate(async()=>{
      const logs=await window.benchline.diagnostics()
      return logs.slice(0,4).map(line=>new Date(line.at).toISOString()+'  '+line.event+(line.detail?' · '+line.detail:'')).join('\n')
    })
    const send=draft=>page.evaluate(value=>window.benchline.feedback(value),draft)
    const draft={kind:'bug',title:'Check review',details:'Local test only',includeLogs:true,reviewedLog:await review()}
    // A new event can arrive after the user read the diagnostic excerpt.
    await page.evaluate(()=>window.benchline.getRun('absent').catch(()=>{}))
    const latest=await review()
    assert.notEqual(latest,draft.reviewedLog)
    await assert.rejects(send(draft),/diagnostics.*changed/i)
    await assert.rejects(send({...draft,reviewedLog:undefined}),/diagnostics.*changed/i)
    assert.deepEqual(await links(),[])
    assert.equal(await review(),latest,'Declining an outdated preview must not change the log')
    await send({...draft,reviewedLog:latest})
    await send({...draft,includeLogs:false})
    const opened=await links()
    assert.equal(opened.length,2)
    assert.equal(new URL(opened[0]).searchParams.get('body').split('Recent local diagnostics\n\n')[1],latest)
    assert.doesNotMatch(new URL(opened[1]).searchParams.get('body'),/Recent local diagnostics/)
    console.log('Feedback sends only the exact reviewed diagnostics and honors withdrawal')
  },{isolatedReleases:true})
}
