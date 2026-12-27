import { evaluateTrial, type TrialRequest } from '../shared/outputTrial'

self.onmessage = async ({ data }: MessageEvent<TrialRequest>) => {
  self.postMessage(await evaluateTrial(data))
}
