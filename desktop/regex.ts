import { parentPort, workerData } from 'node:worker_threads'

// Isolate the user pattern so pathological backtracking cannot freeze the app.
const { pattern, flags, text, extract } = workerData
const regex = new RegExp(pattern, flags)
if (extract) {
  const match = regex.exec(text)
  parentPort?.postMessage(match ? (match[1] ?? match[0]) : null)
} else parentPort?.postMessage(regex.test(text))
