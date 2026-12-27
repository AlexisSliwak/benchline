import type { PauseState, Run } from '../shared/model'

// A requested pause never signals the child process. Only the next launch waits.
export class RunPause {
  state: PauseState = null
  waiting?: Promise<void>
  private wake?: () => void
  private started = 0

  constructor(private run: Run, signal: AbortSignal, private changed: (pause:PauseState)=>void) {
    signal.addEventListener('abort',()=>this.resume(),{once:true})
  }

  request(inFlight:boolean) {
    if (this.state || this.run.completed + Number(inFlight) >= this.run.total) return
    this.state={phase:'pending'}
    if (inFlight) this.changed(this.state)
    else this.betweenExecutions()
  }

  betweenExecutions() {
    if (this.state?.phase!=='pending') return
    this.started=performance.now()
    this.waiting=new Promise(resolve=>{ this.wake=resolve })
    this.state={phase:'paused',since:Date.now()}
    this.changed(this.state)
  }

  resume() {
    if (!this.state) return
    if (this.state.phase==='paused') {
      this.run.pausedMs=(this.run.pausedMs ?? 0)+Math.round(performance.now()-this.started)
      this.wake?.()
      this.wake=undefined
      this.waiting=undefined
    }
    this.state=null
    this.changed(null)
  }
}
