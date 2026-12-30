// Resolve a language only against macOS's local voice listing. A job never
// supplies the name passed to the renderer. No language fallback.
export function voiceFor(list,language){
  for(const line of list.split(/\r?\n/)){
    const match=/^([^\s-][^#]*?)\s+([a-z]{2,3})[_-](?:[A-Z]{2}|\d{3})\s+#/u.exec(line.trim())
    if(match && match[2]===language)return match[1]
  }
  throw Error('Install a local voice in the selected language first.')
}
