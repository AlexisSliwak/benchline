import { useEffect, useState } from 'react'
import { Check, Copy, CopyX } from 'lucide-react'
import { api, Button, IconButton } from './kit'

export function CopyResult({ text, name, compact }: { text: string; name: string; compact?: boolean }) {
  const [feedback, setFeedback] = useState<{text:string; copied:boolean}>()
  useEffect(() => {
    if (!feedback) return
    const timer = setTimeout(() => setFeedback(undefined),2000)
    return () => clearTimeout(timer)
  },[feedback])
  // The latest error can change while a clipboard write is in flight.
  const copied = feedback?.text === text ? feedback.copied : undefined
  const label = copied === undefined ? name : copied ? 'Copied' : 'Copy unavailable'
  const icon = copied === undefined ? Copy : copied ? Check : CopyX
  async function copy() {
    try { await api.copyText(text); setFeedback({text,copied:true}) }
    catch { setFeedback({text,copied:false}) }
  }
  return compact ? <IconButton label={label} icon={icon} size={15} aria-live="polite" onClick={copy}/>
    : <Button size="sm" look="quiet" icon={icon} aria-live="polite" onClick={copy}>{label}</Button>
}
