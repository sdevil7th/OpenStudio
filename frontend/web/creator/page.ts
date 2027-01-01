import { metadata, type Preview } from './releases'

// Options are transient and reset after every export or change of release.
export type PageFields = { credits: boolean; tags: boolean; link: boolean }
export const noExtras: PageFields = { credits: false, tags: false, link: false }

const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')

// Only static CSS. The record, grooves and label require no fonts or media.
const styles = `
* { box-sizing: border-box }
body { margin: 0; padding: clamp(1rem, 6vw, 5rem); min-height: 100vh; display: grid; place-items: center;
  font: 1rem/1.55 system-ui, sans-serif; color: #edf5ff; background: #0d1219 }
main { width: min(100%, 56rem); min-width: 0; display: grid; grid-template-columns: 32% minmax(0,1fr);
  align-items: center; gap: clamp(1.5rem, 4vw, 3.5rem); padding: clamp(1.25rem, 4vw, 3.5rem);
  border-radius: 1rem; border: 1px solid #354657; background: linear-gradient(135deg,#1d2c3d,#14181f 72%);
  overflow-wrap: anywhere; box-shadow: 0 1.5rem 4rem #0005 }
.record { aspect-ratio: 1; border-radius: 50%; box-shadow: 0 .6rem 2rem #0009; border: 2px solid #394456;
  background: radial-gradient(circle,#0c1420 2%,#9bd9ff 2.5% 5%,#0078d4 5.5% 21%,#111820 21.5% 23%,transparent 23.5%),
    repeating-radial-gradient(circle,transparent 0 2px,#03090f70 2px 3px),
    conic-gradient(from 10deg,#060b12,#4a7593 14%,#0a1421 29% 46%,#396689 65%,#060b12 82%) }
h1, h2, p { margin: 0 }
h1 { font-size: clamp(2rem, 4vw, 3.75rem); line-height: 1.08; letter-spacing: -.03em }
.artist { color: #a8dcff; font-size: 1.25rem; margin-top: .5rem }
h2 { color: #bbcada; font-size: .875rem; margin-top: 1.25rem }
a { display: inline-block; margin-top: 1.75rem; padding: .8rem 1.2rem; border-radius: .5rem;
  background: #a8dcff; color: #071523; font-weight: 700; text-underline-offset: .2em }
a:focus-visible { outline: 3px solid #ffd75e; outline-offset: 5px }
@media (max-width: 38rem) {
  main { grid-template-columns: minmax(0,1fr) }
  .record { width: min(60%, 11rem); justify-self: center }
}
@media (forced-colors: active) { .record { display: none } main { grid-template-columns: minmax(0,1fr) } }
@media print {
  body, main, a { background: white; box-shadow: none; border: 0; padding: 0 }
  body, .artist, h2, a { color: black }
  .record { display: none }
  main { grid-template-columns: minmax(0,1fr) }
  a::after { content: " (" attr(href) ")"; font-weight: 400 }
}`

export function releasePage(preview: Preview, consent: boolean, include: PageFields) {
  if (consent !== true || preview.published !== true || preview.blocked !== false)
    throw Error('Review your visible release and confirm permission first.')
  // Revalidate even when a field is omitted. Never interpolate the source
  // object, serialized preview, listener state, local paths or storage keys.
  const release = metadata(preview)
  const title = escape(release.title), artist = escape(release.artist)
  const credits = include.credits === true && release.credits
    ? '<h2>Credits</h2><p dir="auto">' + escape(release.credits) + '</p>' : ''
  const tags = include.tags === true && release.tags
    ? '<h2>Tags</h2><p dir="auto">' + escape(release.tags) + '</p>' : ''
  const service = new URL(release.link).hostname.endsWith('soundcloud.com') ? 'SoundCloud' : 'YouTube'
  const listen = include.link === true
    ? '<a href="' + escape(release.link) + '" rel="external noopener noreferrer nofollow" referrerpolicy="no-referrer">' +
      'Listen on ' + service + ' <span aria-hidden="true">↗</span></a>' : ''
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<meta http-equiv="x-dns-prefetch-control" content="off">
<meta name="format-detection" content="telephone=no, email=no, address=no">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · ${artist}</title>
<style>${styles}</style>
</head>
<body>
<main>
<div class="record" aria-hidden="true"></div>
<div>
<h1 dir="auto">${title}</h1>
<p class="artist" dir="auto">${artist}</p>
${credits}
${tags}
${listen}
</div>
</main>
</body>
</html>
`
}
