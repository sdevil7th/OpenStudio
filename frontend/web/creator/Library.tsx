import { useLayoutEffect, useRef, useState } from 'react'
import { artistSnapshot, currentLibrary, visibleKit, writeArtist } from './artistStorage'
import { ClearFeedback, Reply, type ExportFeedback } from './FeedbackPanel'
import { Ban, Check, Flag, Globe, Headphones, Import, ListMusic, UserPlus } from 'lucide-react'
import {
  artistId, discover, kitContent, kitLimit, libraryKey, parseKit, reports, restoreLibrary, updateLibrary,
  type Change, type Filter, type FollowChoice, type Item, type Library, type Reason, type Release,
} from './releases'

export function Cover({ release }: { release: Release }) {
  return <div className="artist-cover">
    <div className="artist-record" aria-hidden="true" />
    <div>
      <h4>{release.title}</h4>
      <p>{release.artist}</p>
      {release.credits && <p className="artist-small">Credits · {release.credits}</p>}
      {release.tags && <p className="artist-tags">{release.tags}</p>}
      <p className="artist-url"><Globe size={14} />{release.link}</p>
    </div>
  </div>
}

type Edit = (change: Change, message: string) => Promise<boolean>

function Card({ item, label, following, shared, edit, saveFeedback, notify }: {
  item: Item; label: string; following: boolean; shared: boolean; edit: Edit; saveFeedback: ExportFeedback; notify: (text: string, error?: boolean) => void
}) {
  const { release, saved, comments } = item
  const { link, artist } = release
  const [copy, setCopy] = useState('')
  const [reason, setReason] = useState<Reason>('Spam')

  return <article className="artist-card" aria-label={label}>
    <Cover release={release}/>
    {shared && <p className="artist-small">Several releases use this name. Check each link before following or blocking the name.</p>}
    <div className="artist-row">
      <button type="button" aria-pressed={following} onClick={() => edit({ type: 'follow', artist },
        following ? 'Artist unfollowed.' : 'Following on this device.')}>
        {following ? <Check size={15}/> : <UserPlus size={15}/>}{following ? 'Following' : 'Follow'}{(shared || item.follow) && ' artist name'}
      </button>
      <button type="button" aria-pressed={saved} onClick={() => edit({ type: 'playlist', link },
        saved ? 'Removed from playlist.' : 'Added to playlist.')}>
        <ListMusic size={15}/>{saved ? 'In playlist' : 'Add to playlist'}
      </button>
      <button type="button" onClick={async () => {
        try {
          visibleKit(localStorage,release)
          try { await navigator.clipboard.writeText(link); setCopy('Link copied.') }
          catch {
            visibleKit(localStorage,release)
            setCopy('Select the link above to copy it manually.')
          }
        } catch { setCopy(''); notify('Cannot copy. Check that this release is still visible in Discover.',true) }
      }}>Copy link</button>
    </div>
    {copy && <p role="status" className="artist-small">{copy}</p>}
    <details>
      <summary>Only this release{item.follow==='include'?' · Included in Following':item.follow==='exclude'?' · Excluded from Following':''}</summary>
      <label>Show in Following
        <select className="max-w-full truncate" value={item.follow??'normal'} onChange={event=>{
          const choice=event.target.value as FollowChoice
          void edit({type:'follow-link',link,choice},choice==='normal'?'Using the artist name setting.':
            choice==='include'?'Included this release in Following.':'Excluded this release from Following.')
        }}>
          <option value="normal">Use artist name setting</option>
          <option value="include">Always include</option>
          <option value="exclude">Always exclude</option>
        </select>
      </label>
      <p className="artist-small">Hiding removes this link from all lists and feedback here. Your choices and comments stay on this device.</p>
      <button type="button" onClick={()=>edit({type:'hide',link},'Release hidden. Unhide it in Safety.')}>Hide only this release</button>
    </details>
    <details>
      <summary>Comments ({comments.length})</summary>
      <p className="artist-small">Private notes on this device. The artist cannot see them.</p>
      {comments.map((comment, index) => <div className="artist-row artist-comment" key={index}>
        <p>{comment}</p>
        <button type="button" aria-label={'Remove comment ' + (index + 1)}
          onClick={() => edit({ type: 'delete-comment', index, link }, 'Comment removed.')}>Remove</button>
      </div>)}
      <form className="artist-row" onSubmit={async event => {
        event.preventDefault()
        const form = event.currentTarget
        const text = String(new FormData(form).get('text') || '')
        if (await edit({ type: 'comment', text, link }, 'Comment saved here.') &&
          form.isConnected && new FormData(form).get('text') === text) form.reset()
      }}>
        <input aria-label="Local comment" name="text" required maxLength={280} autoComplete="off" placeholder="Write a private comment"/>
        <button className="artist-primary">Add comment</button>
      </form>
    </details>
    <Reply release={release} save={saveFeedback} notify={notify}/>
    <details>
      <summary>Report, block or remove</summary>
      <p className="artist-small">Reports hide this item in Safety. Blocking hides all kits using this artist name.</p>
      <div className="artist-row">
        <select aria-label="Report reason" value={reason} onChange={event => setReason(event.target.value as Reason)}>
          {reports.map(label => <option key={label}>{label}</option>)}
        </select>
        <button type="button" onClick={() => edit({ type: 'report', reason, link }, 'Hidden for local review in Safety.')}>
          <Flag size={14}/>Report
        </button>
        <button type="button" onClick={() => edit({ type: 'block', artist }, 'Blocked on this device. Review in Safety.')}>
          <Ban size={14}/>Block
        </button>
        <button type="button" onClick={() => edit({ type: 'remove', link }, 'Kit and its comments removed.')}>Remove kit</button>
      </div>
    </details>
  </article>
}

export function Collection({ library, update, safety, removeAll, feedback, saveFeedback }: {
  saveFeedback: ExportFeedback
  library: Library; update: (lib: Library) => void; safety: boolean; removeAll?: (snapshot: ReturnType<typeof artistSnapshot>) => void
  feedback: (text: string, error?: boolean) => void
}) {
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(5)
  const [filter, setFilter] = useState<Filter>('All')
  const [pending, setPending] = useState<Release | null>(null)
  const [reading, setReading] = useState(false)
  const [confirm, setConfirm] = useState<ReturnType<typeof artistSnapshot>>()
  const filePicker = useRef<HTMLInputElement>(null)

  const generation = useRef(0)
  const [writing,setWriting] = useState(false)
  useLayoutEffect(() => {
    // Retire pending imports if another tab edits or clears this collection.
    setPending(null)
    setReading(false)
    return () => { generation.current++ }
  }, [library])

  const edit: Edit = async (change, status) => {
    if (writing) return false
    const owner = generation.current
    setWriting(true)
    try {
      return await writeArtist(() => {
        if (owner !== generation.current) return false
        const saved = currentLibrary(localStorage, library)
        const next = updateLibrary(saved, change)
        localStorage.setItem(libraryKey, JSON.stringify(next))
        update(next)
        feedback(status)
        return true
      })
    } catch (error) {
      if (owner !== generation.current) return false
      try {
        const saved = restoreLibrary(localStorage.getItem(libraryKey))
        if (JSON.stringify(saved) !== JSON.stringify(library)) update(saved)
      } catch { /* Never overwrite unreadable data. */ }
      feedback(error instanceof Error && !(error instanceof DOMException || error instanceof SyntaxError)
        ? error.message : 'Could not save changes. Check available browser storage.', true)
      return false
    } finally { setWriting(false) }
  }

  // Unverified kits can share an artist name and title. Give each
  // duplicate a distinct accessible name in both Discover and Safety.
  const titles=new Set<string>(),duplicates=new Set<string>()
  for(const {release} of library.items){
    const title=release.title.normalize('NFKC').toLowerCase()
    if(titles.has(title))duplicates.add(title)
    titles.add(title)
  }
  const cardLabel=(release:Release)=>duplicates.has(release.title.normalize('NFKC').toLowerCase())
    ?release.title+' · '+release.link:release.title

  if (safety) return <section className="artist-stack" aria-label="Local safety" inert={writing}>
    <h3>Reported releases</h3>
    <p className="artist-small">Review on this device only. No report was sent to an artist, moderator or hosting service.</p>
    {!library.items.some(i => i.report) && <p>No releases to review.</p>}
    {library.items.filter(i => i.report).map(({ release, report }) => <article key={release.link} className="artist-card" aria-label={cardLabel(release)}>
      <p>{release.title} · {release.artist}</p>
      <p className="artist-url">{release.link}</p>
      <p className="artist-small">{report}</p>
      <div className="artist-row">
        <button type="button" onClick={() => edit({ type: 'restore', link: release.link }, 'Report dismissed. Artist blocks still apply.')}>Dismiss report</button>
        <button type="button" onClick={() => edit({ type: 'remove', link: release.link }, 'Kit and its comments removed.')}>Remove kit</button>
      </div>
    </article>)}
    <h3>Hidden releases</h3>
    {!library.items.some(i=>i.hidden)&&<p>No hidden releases.</p>}
    {library.items.filter(i=>i.hidden).map(({release})=><article key={release.link} className="artist-card" aria-label={cardLabel(release)}>
      <p>{release.title} · {release.artist}</p>
      <p className="artist-url">{release.link}</p>
      <div className="artist-row">
        <button type="button" onClick={()=>edit({type:'unhide',link:release.link},'Release unhidden. Blocks and reports still apply.')}>Unhide release</button>
        <button type="button" onClick={()=>edit({type:'remove',link:release.link},'Kit and its comments removed.')}>Remove kit</button>
      </div>
    </article>)}
    <h3>Blocked artists</h3>
    {!!library.blocks.length&&<p className="artist-small">A block hides every release using that name. Individual release choices still apply after unblocking.</p>}
    {library.blocks.length === 0 && <p>No blocked artists.</p>}
    {library.blocks.map(artist => <div className="artist-row artist-comment" key={artist}>
      <p>{artist}</p><button type="button" onClick={() => edit({ type: 'unblock', artist }, 'Artist unblocked.')}>Unblock</button>
    </div>)}
    <ClearFeedback notify={feedback}/>
    <h3>Remove artist data</h3>
    <p className="artist-small">Erase this draft, all private split sheets, imported kits, comments, feedback, follows, playlist, blocks and reports in this browser. Sessions, recordings and exported copies stay untouched.</p>
    {!removeAll ? <p className="artist-notice">Review the latest preview before deleting artist data.</p> :
      confirm ? <div className="artist-row">
      <button type="button" onClick={() => setConfirm(undefined)}>Cancel</button>
      <button type="button" className="artist-danger" onClick={() => { setConfirm(undefined); removeAll(confirm) }}>Confirm deletion</button>
    </div> : <button type="button" onClick={() => {
      try { setConfirm(artistSnapshot(localStorage)) }
      catch { feedback('Cannot review artist data. Check browser storage and retry.', true) }
    }}>Delete artist data</button>}
  </section>

  const items = discover(library, filter, query)
  const seen=new Set<string>(),shared=new Set<string>()
  for(const item of discover(library,'All','')){
    const id=artistId(item.release.artist)
    if(seen.has(id))shared.add(id)
    seen.add(id)
  }
  return <section className="artist-stack" aria-label="Discover releases" inert={writing}>
    <div className="artist-row">
      <h3><Headphones size={16}/>Local library · {library.items.length}/50</h3>
      <input hidden ref={filePicker} type="file" aria-label="Choose release kit" accept=".json,application/json"
        onChange={async event => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (!file || writing) return
          const owner = ++generation.current
          setPending(null)
          setReading(true)
          try {
            if (!file.size || file.size > kitLimit) throw Error()
            const raw = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
            if (!filePicker.current || owner !== generation.current) return
            const release = parseKit(raw)
            updateLibrary(currentLibrary(localStorage, library), { type: 'import', release })
            setPending(release)
            feedback('Review the imported details before adding them.')
          } catch {
            if (filePicker.current && owner === generation.current) feedback('Cannot import this kit. Check the format, 8 KiB limit, duplicate links, blocks and library space.', true)
          } finally { if (owner === generation.current) setReading(false) }
        }}/>
      <button type="button" disabled={reading} className="artist-primary" onClick={() => filePicker.current?.click()}>
        <Import size={15}/>{reading ? 'Reading…' : 'Import kit'}
      </button>
    </div>
    <p className="artist-small">Import a shared release JSON. Names are unverified. Follow and Block apply to an artist name. Choose Only this release for a single link. Links never load automatically.</p>
    {pending && <article className="artist-card artist-review">
      <h3>Review shared release</h3>
      <Cover release={pending}/>
      <div className="artist-row">
        <button type="button" className="artist-primary" onClick={async () => {
          if (await edit({ type: 'import', release: pending }, 'Release added to this device.')) {
            setPending(null); setFilter('All'); setQuery(''); setLimit(5)
          }
        }}>Add to library</button>
        <button type="button" onClick={() => { setPending(null); feedback('Import cancelled.') }}>Cancel</button>
      </div>
    </article>}
    <input type="search" aria-label="Search releases" placeholder="Search titles, artists, credits or tags"
      value={query} onChange={event => { setQuery(event.target.value); setLimit(5) }} maxLength={100} />
    <div className="artist-row" role="group" aria-label="Filter releases">
      {(['All', 'Following', 'Playlist'] as const).map(name => <button type="button" key={name} aria-pressed={name === filter}
        onClick={() => { setFilter(name); setLimit(5) }}>{name}</button>)}
    </div>
    {!items.length && <p className="artist-empty">{
      filter === 'Playlist' ? 'Choose Add to playlist on a release to save its listening link.' :
      filter === 'Following' ? 'Follow an artist name or choose Always include under Only this release.' :
      library.items.length ? 'No matching releases. Check your search or Safety.' : 'Kits you add will appear here, newest first.'
    }</p>}
    {items.slice(0, limit).map(item => <Card key={kitContent(item.release)} item={item} label={cardLabel(item.release)} saveFeedback={saveFeedback} notify={feedback}
      shared={shared.has(artistId(item.release.artist))}
      following={library.follows.includes(artistId(item.release.artist))} edit={edit}/>)}
    {items.length > limit && <button type="button" onClick={() => setLimit(limit + 5)}>Show more</button>}
  </section>
}
