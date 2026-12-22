import { parentPort } from 'node:worker_threads'

// Isolate user patterns so pathological backtracking cannot freeze the app. Each request compiles a fresh RegExp.
parentPort?.on('message', ({ pattern, flags, text, extract }) => {
  const regex = new RegExp(pattern, flags)
  if (!extract) return parentPort?.postMessage(regex.test(text))
  const match = regex.exec(text)
  parentPort?.postMessage(match ? (match[1] ?? match[0]) : null)
})
