import { describe, expect, it } from 'vitest'
import { releasePreview } from './releases'
import { noExtras, releasePage } from './page'

const preview = releasePreview({ artist: 'Example & Co.', title: 'Harbour', link: 'https://soundcloud.com/demo/track',
  credits: 'Guitar by Q', tags: 'Dream pop' }, null)
const all = { credits: true, tags: true, link: true }

describe('shareable release page', () => {
  it('requires fresh consent and revalidates the visible local preview before exporting', () => {
    expect(() => releasePage(preview, false, all)).toThrow()
    for (const altered of [{ published: false }, { blocked: true }, { title: ' ' }, { artist: 'bad\u202evalue' },
      { tags: 'x'.repeat(97) }, { credits: '\n' }, { link: 'javascript:alert(0)' },
      { link: preview.link + '?user=me' }, { link: 'https://soundcloud.com.evil.invalid/demo/track' }])
      expect(() => releasePage({ ...preview, ...altered }, true, noExtras)).toThrow()
  })

  it('keeps the listening URL and optional text private until separately selected', () => {
    const extra = { ...preview, comments: ['private note'], following: true, reported: true,
      file: '/audio.wav', token: 'credential', src: 'https://private.invalid/pixel' }
    const html = releasePage(extra, true, noExtras)
    expect(html).toContain('Harbour')
    expect(html).toContain('Example &amp; Co.')
    expect(html).not.toMatch(/\bhref=|<a |https?:|SoundCloud|Guitar by Q|Dream pop/)
    const withCredit = releasePage(extra, true, { ...noExtras, credits: true })
    expect(withCredit).toContain('Guitar by Q')
    expect(withCredit).not.toMatch(/Dream pop|https?:/)
    const complete = releasePage(extra, true, all)
    expect(complete).toContain('Dream pop')
    expect(complete).toContain('href="' + preview.link + '"')
    expect(complete).toContain('Listen on SoundCloud')
    expect(complete).not.toMatch(/private|following|reported|comments|audio\.wav|credential/)
  })

  it('escapes every public text field and isolates the one approved link', () => {
    const link = 'https://www.youtube.com/watch?v=abCDef01-_9'
    const html = releasePage({ ...preview, link, artist: '</title><script>1</script>',
      title: '<img src="x">', credits: '</p><a href="bad">', tags: "'<svg>&lt;" }, true, all)
    expect(html).toContain('&lt;/title&gt;&lt;script&gt;1&lt;/script&gt;')
    expect(html).toContain('&lt;img src=&quot;x&quot;&gt;')
    expect(html).toContain('&lt;/p&gt;&lt;a href=&quot;bad&quot;&gt;')
    expect(html).toContain('&#39;&lt;svg&gt;&amp;lt;')
    expect(html.match(/<a /g)).toHaveLength(1)
    expect(html).toContain('href="' + link + '"')
    expect(html).toContain('Listen on YouTube')
    expect(html).toContain('referrerpolicy="no-referrer"')
    expect(html).toContain("default-src 'none'")
    expect(html).not.toMatch(/<(?:script|iframe|img|audio|video|svg|object|embed|form|link|base)\b|url\(/i)
  })
})
