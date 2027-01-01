// Persist the pause with the local project grant. Never save exception text,
// URLs or provider responses, and never propagate a pause to another project.
export type CloudHold = {kind:'access'|'review'} | {kind:'wait'; until:number}

const maximum = 86400000
export function cloudHold(error:{blocked?:boolean;reconnect?:boolean;delay?:number}, now=Date.now()):CloudHold {
  if (error.blocked) return {kind:error.reconnect ? 'access' : 'review'}
  const delay=Number.isFinite(error.delay) ? Math.ceil(error.delay!) : 60000
  return {kind:'wait',until:now+Math.max(3000,Math.min(maximum,delay))}
}

export function cloudWait(hold?:CloudHold, now=Date.now()) {
  if (!hold) return 0
  if (hold.kind!=='wait') return Infinity
  // A clock rollback or a damaged local timestamp must not strand a project
  // indefinitely. An out-of-bounds wait requires an explicit user retry.
  if (!Number.isSafeInteger(hold.until) || hold.until-now>maximum) return Infinity
  return Math.max(0,hold.until-now)
}

export function pauseMessage(hold:CloudHold, wait:number) {
  if (hold.kind==='access') return 'Sign in again to continue. Your project is saved locally.'
  if (hold.kind==='wait' && wait!==Infinity) return 'Saved here · sync queued'
  return 'Sync paused · review cloud storage and use Retry. Your project is saved locally.'
}

// A provider may give a delay in seconds or an absolute HTTP-date. Never
// persist the header, only the bounded wait used by the project scheduler.
// Avoid Date.parse interpreting malformed numbers as local calendar years.
export function retryDelay(after:string|null, fallback=60000, now=Date.now()) {
  const value=after?.trim()??''
  let delay=0
  if (/^\d+$/.test(value)) delay=Number(value)*1000
  else if (/^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(value)) {
    delay=Date.parse(value)-now
  }
  return Math.min(maximum,delay>0?delay:fallback)
}

// Keep each client's existing minimum cooldown. A longer server pause wins,
// bounded by the same one-day limit as project retries.
export function signInWait(header:string|null, minimum=300000, now=Date.now()) {
  return Math.max(minimum,retryDelay(header,minimum,now))
}
