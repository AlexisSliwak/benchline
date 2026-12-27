import { parentPort } from 'node:worker_threads'
import { matchPattern } from '../shared/outputChecks'

parentPort?.on('message', ({ pattern, flags, text, extract }) => {
  parentPort?.postMessage(matchPattern(pattern, flags, text, extract))
})
