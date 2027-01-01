interface AndroidReply {
  postMessage(message: string): void
  onmessage: ((e: MessageEvent<string>) => void) | null
}
declare global { interface Window { OpenStudioGoogleDrive?: AndroidReply } }

// Only a foreground user action may start authorization. Jobs can use the
// existing session but cannot present Google UI or request new privileges.
export function androidCode(channel:AndroidReply, recover=false, timeout=180000) {
  return new Promise<string>((resolve,reject) => {
    if (channel.onmessage) return reject(Error('Finish the previous Drive request first.'))
    const id = crypto.randomUUID()
    function finish(reason?:string) {
      clearTimeout(timer)
      channel.onmessage = null
      if (reason) reject(Error(reason))
    }
    const timer = setTimeout(() => {
      finish('Google sign-in timed out. Try connecting again.')
      try { channel.postMessage(id+':cancel') } catch { /* The Activity may already be gone. */ }
    },timeout)
    channel.onmessage = event => {
      const data=event.data
      if (typeof data!=='string' || !data.startsWith(id+':')) return
      const result=data.slice(id.length+1)
      if (result.startsWith('code:') && /^[!-~]{1,2048}$/.test(result.slice(5))) {
        finish()
        resolve(result.slice(5))
      } else if (result==='disabled') finish('Drive is disabled in this APK. Local saves remain available.')
      else if (result==='cancelled') finish('Google sign-in cancelled.')
      else if (result==='busy') finish('Return to the editor and close other dialogs before connecting.')
      else finish('Could not authorize Drive. Check Google Play services and your account.')
    }
    try { channel.postMessage(id+(recover ? ':recover' : ':connect')) }
    catch { finish('Google Play services unavailable.') }
  })
}
