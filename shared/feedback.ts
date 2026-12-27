import { channels, projectUrl, type Build, type Feedback, type LogEntry } from './services'

export function formatLog(lines:LogEntry[]) {
  return lines.map(l=>new Date(l.at).toISOString()+'  '+l.event+(l.detail?' · '+l.detail:'')).join('\n')
}
function scrub(value:string) {
  return value
    .replace(/\b(?:gh[pousr]_|github_pat_|sk-(?:proj-)?|xox[baprs]-)[A-Za-z0-9_-]{8,}\b/gi,'[redacted]')
    .replace(/\b(?:Bearer|Basic)\s+[^\s]+/gi,'[redacted]')
    .replace(/((?:token|password|passwd|secret|api[_-]?key|authorization)\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi,'$1[redacted]')
    .replace(/(https?:\/\/)[^\s/@]+@/gi,'$1[redacted]@')
}

export const draftUrlLimit=2000
export function issueDraft(input:Feedback, build:Build, platform:string, logs:LogEntry[]) {
  if (!input || !['bug','suggestion'].includes(input.kind) || typeof input.title!=='string' ||
      typeof input.details!=='string' || typeof input.includeLogs!=='boolean' ||
      !input.title.trim() || !input.details.trim() || input.title.length>100 || input.details.length>1200)
    throw Error('Add a short title and a description before opening GitHub.')
  const title = (input.kind==='bug'?'[Bug] ':'[Suggestion] ') + scrub(input.title.trim().replace(/[\r\n]+/g,' '))
  const body = [scrub(input.details.trim()),'Benchline '+build.version+' · '+channels[build.channel]+' · '+platform,
    input.includeLogs && logs.length ? 'Recent local diagnostics\n\n'+formatLog(logs.slice(0,4)) : ''].filter(Boolean).join('\n\n')
  const url = new URL(projectUrl + '/issues/new')
  url.searchParams.set('title',title)
  url.searchParams.set('body',body)
  return {url:url.href, title, body, tooLong:url.href.length>draftUrlLimit}
}
