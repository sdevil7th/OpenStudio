import { useEffect, useRef, useState } from 'react'
import { Ban, Check, Download, Flag, Headphones, UserPlus, X } from 'lucide-react'
import { android, androidExport } from './android'
import { noExtras, releasePage, type PageFields } from './creator/page'
import { Collection, Cover } from './creator/Library'
import type { ListeningSource } from './creator/listeningSource'
import { ListeningDesk } from './creator/ListeningDesk'
import { localActivity } from './creator/localActivity'
import { PrivateRoom, roomEnabled } from './creator/PrivateRoom'
import { SplitSheet } from './creator/SplitSheet'
import { Inbox, type TimelineTarget } from './creator/FeedbackPanel'
import { hidden } from './creator/feedback'
import {
  emptyLibrary, kitContent, libraryKey, makeKit, previewKey, releasePreview, restoreLibrary, restorePreview, updatePreview,
  type Action, type Library, type Preview, type Release,
} from './creator/releases'
import { ReleaseHistory } from './ReleaseHistory'
import { ArtistConflict, checkPreview, commitPreview, eraseArtist, writeArtist } from './creator/artistStorage'
import './artist.css'

export { releasePreview, restorePreview, updatePreview } from './creator/releases'

const blank: Release = { artist: '', title: '', link: '', credits: '', tags: '' }

function draftFields(preview: Preview | null) {
  return { artist: preview?.artist ?? '', title: preview?.title ?? '', link: preview?.link ?? '',
    credits: preview?.credits ?? '', tags: preview?.tags ?? '' }
}

function loadArtist() {
  let raw: string | null | undefined
  let preview: Preview | null = null
  let library: Library | null = null
  let warning = ''
  try { raw = localStorage.getItem(previewKey); preview = restorePreview(raw) }
  catch { warning = 'Local preview unavailable. Save a new preview to retry.' }
  try { library = restoreLibrary(localStorage.getItem(libraryKey)) }
  catch { warning = 'Local library unavailable. Review browser storage or clear artist data in Safety.' }
  return { preview, raw, library, warning }
}

async function downloadRelease(payload: string | Blob, name: string, type: string) {
  const blob = new Blob([payload], { type })
  if (android) return androidExport(blob, name)
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  document.body.appendChild(link)
  try { link.click() } finally {
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
  }
}

export default function Artist({ onClose, timeline, listening }: { onClose: () => void; timeline?: TimelineTarget; listening?: ListeningSource }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [initial] = useState(loadArtist)
  const [preview, setPreview] = useState(initial.preview)
  const [library, setLibrary] = useState(initial.library)
  const [message, setMessage] = useState({ text: initial.warning, error: !!initial.warning })
  const [tab, setTab] = useState('My release')
  const privateRoom = roomEnabled()
  const [page, setPage] = useState(false)
  const [include, setInclude] = useState(noExtras)
  const [consent, setConsent] = useState(false)
  const [modified, setModified] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [draft, setDraft] = useState<Release>(() => draftFields(preview))
  const [baseline, setBaseline] = useState(initial.raw)
  const [changed, setChanged] = useState(false)
  const [saving, setSaving] = useState(false)

  function invalidate() {
    resetApproval()
    setPreview(null)
    if (!modified) setDraft(blank)
    setChanged(true)
  }

  function reloadPreview() {
    try {
      const raw = localStorage.getItem(previewKey)
      let latest: Preview | null
      try { latest = restorePreview(raw) }
      catch {
        // The exact unreadable bytes are still the expected version for a
        // deliberate replacement or removal. Never revive the stale card.
        setBaseline(raw)
        setChanged(false)
        feedback('This preview is unreadable. Save a new preview to replace it or delete artist data in Safety.', true)
        return
      }
      resetApproval()
      setPreview(latest)
      setBaseline(raw)
      setChanged(false)
      if (!modified) setDraft(draftFields(latest))
      feedback(modified ? 'Your draft is still in the form. Compare it with the saved preview before saving.' :
        latest ? 'Latest preview loaded.' : 'The preview was deleted.')
    } catch { feedback('Cannot load this preview. Check browser storage.', true) }
  }

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  useEffect(() => {
    // Hide newly blocked kits even if the listener is reviewing a reply
    // in a different tab. Keep the artist's unsaved form intact.
    function refresh(event: StorageEvent) {
      if (event.key === previewKey || event.key === null) {
        try { checkPreview(localStorage, baseline) }
        catch { invalidate() }
      }
      if (event.key && event.key !== libraryKey) return
      try { setLibrary(restoreLibrary(localStorage.getItem(libraryKey))) }
      catch { setLibrary(null) }
    }
    window.addEventListener('storage', refresh)
    return () => window.removeEventListener('storage', refresh)
  }, [baseline, modified])

  function close() {
    dialog.current?.close()
    onClose()
  }

  function feedback(text: string, error = false) { setMessage({ text, error }) }

  function resetApproval() {
    setConsent(false)
    setInclude(noExtras)
  }

  async function save(action: () => void, failure: string) {
    if (saving || changed) return
    resetApproval()
    setSaving(true)
    try {
      await writeArtist(() => {
        if (dialog.current?.open) action()
      })
    } catch (error) {
      if (error instanceof ArtistConflict) {
        try { checkPreview(localStorage, baseline) } catch { invalidate() }
        feedback(error.message, true)
      } else feedback(failure, true)
    } finally { setSaving(false) }
  }

  function commit(next: Preview | null, status: string, updateDraft = false) {
    void save(() => {
      setBaseline(commitPreview(localStorage, baseline, next))
      setPreview(next)
      if (updateDraft) {
        setModified(false)
        setDraft(draftFields(next))
      }
      feedback(status)
    }, 'Browser storage unavailable. The saved copy could not be changed.')
  }

  function act(action: Action) {
    if (!preview) return
    const next = updatePreview(preview, action)
    commit(next, {
      follow: next.following ? 'Following in this preview.' : 'Unfollowed in this preview.',
      block: next.blocked ? 'Artist hidden from this listener.' : 'Artist visible again.',
      report: 'Report marked locally. Nothing was sent.',
      unpublish: 'Preview hidden. Your draft stays here. Copies already shared cannot be recalled.',
    }[action])
  }

  function removeAll(snapshot: readonly (string | null)[]) {
    void save(() => {
      eraseArtist(localStorage, baseline, snapshot)
      setBaseline(null)
      setLibrary(emptyLibrary())
      setPreview(null)
      resetApproval()
      setModified(false)
      setDraft(blank)
      setTab('My release')
      feedback('Artist data deleted from this browser.')
    }, 'Could not finish clearing artist data. Check browser storage and retry.')
  }

  async function saveFeedback(payload: string) {
    if (exporting) throw Error('Export busy.')
    setExporting(true)
    try {
      await downloadRelease(payload, 'openstudio-feedback.json', 'application/json')
      feedback(android ? 'Feedback file saved.' : 'Download requested. Share openstudio-feedback.json with the artist yourself.')
    } catch (error) { feedback(error instanceof Error ? error.message : 'Feedback export failed.', true) }
    finally { setExporting(false) }
  }

  function reviewedExport(reviewed: Preview) {
    // A second tab can clear, block or edit a release while this card is open.
    try { checkPreview(localStorage, baseline) }
    catch (error) { invalidate(); throw error }
    const current = restorePreview(baseline ?? null)
    if (!current || kitContent(current) !== kitContent(reviewed))
      throw Error('This release changed. Reopen Artist & releases to review it.')
    return page ? releasePage(current, consent, include) : makeKit(current, consent)
  }

  async function exportRelease() {
    if (!preview || modified || exporting || !consent) return
    setExporting(true)
    resetApproval()
    try {
      const name = page ? 'openstudio-release.html' : 'openstudio-release.json'
      const payload = reviewedExport(preview)
      await downloadRelease(payload, name, page ? 'text/html' : 'application/json')
      feedback(android ? (page ? 'Release page saved.' : 'Release kit saved.') :
        'Download requested. Check your downloads for ' + name + '.')
    } catch (error) { feedback(error instanceof Error ? error.message : 'Export failed.', true) }
    finally { setExporting(false) }
  }

  function option(field: keyof PageFields, label: string) {
    return <label className="artist-consent">
      <input type="checkbox" checked={include[field]} disabled={exporting} onChange={event => {
        setConsent(false)
        setInclude({ ...include, [field]: event.target.checked })
      }}/>
      {label}
    </label>
  }

  function input(name: keyof Release, label: string, placeholder: string, length: number, optional = false) {
    return <label>{label}
      <input type={name === 'link' ? 'url' : 'text'} required={!optional} maxLength={length} spellCheck={false}
        value={draft[name]} placeholder={placeholder} onChange={event => {
          setModified(true)
          resetApproval()
          setDraft({ ...draft, [name]: event.target.value })
        }}/>
    </label>
  }

  return <dialog ref={dialog} aria-labelledby="artist-heading" aria-describedby="artist-explanation"
    className="artist-preview m-auto rounded-xl border border-white/15 text-neutral-100 shadow-2xl"
    onCancel={event => { event.preventDefault(); if (!exporting && !saving) close() }} onKeyDown={event => event.stopPropagation()}>
    <header>
      <div className="artist-row">
        <h2 id="artist-heading">Artist &amp; releases</h2>
        <span className="artist-badge">{tab==='Room'?'Private':'On device'}</span>
        <button type="button" aria-label="Close artist preview" disabled={exporting || saving} onClick={close}><X size={18}/></button>
      </div>
      <nav aria-label="Release tools">
        {['My release', 'Discover', ...(listening?['Listen']:[]), 'Safety', ...(privateRoom?['Room']:[])].map(name => <button type="button" key={name} aria-pressed={tab === name}
          disabled={exporting || saving} onClick={() => { setTab(name); resetApproval(); feedback(''); dialog.current?.scrollTo(0, 0) }}>
          {name}
        </button>)}
      </nav>
      {message.text && <p role={message.error ? 'alert' : 'status'} className={message.error ? 'artist-error' : 'artist-notice'}>{message.text}</p>}
    </header>
    <div className="artist-body" inert={saving}>
      {changed && <div className="artist-stack" role="alert">
        <p>The saved preview changed in another window. {modified && 'Your edits are still here.'}</p>
        <button type="button" onClick={reloadPreview}>Review latest preview</button>
      </div>}
      <p className="artist-description" id="artist-explanation">{tab==='Listen' ? 'Private listening · encrypted excerpts and timed feedback. Nothing is uploaded.' : tab==='Room' ? 'Private artist community' :
        'Export a release kit for other Studio users or a web page to share yourself. Nothing is uploaded.'}</p>
      {tab==='Safety' && <p className="artist-small">Deleting artist data also clears all local release versions.</p>}
      {tab==='Listen' && listening ? <ListeningDesk source={listening} lock={setExporting}/> :
      tab==='Room' && privateRoom ?
        <PrivateRoom local={listening&&localActivity(listening)} preview={modified?null:preview} download={body=>downloadRelease(body,'studio-room-data.json','application/json')}/> :
      tab === 'My release' ? <div className="artist-columns">
        <form className="artist-stack" autoComplete="off" onSubmit={event => {
          event.preventDefault()
          try {
            const next = releasePreview(draft, preview)
            commit(next, 'Preview saved on this device.', true)
          } catch (error) { feedback(error instanceof Error ? error.message : 'Check your release details.', true) }
        }}>
          {input('artist', 'Artist name', 'Stage name', 60)}
          {input('title', 'Release title', 'Single or track name', 100)}
          {input('link', 'Public listening link', 'https://soundcloud.com/artist/song', 256)}
          <p className="artist-small">Use a public SoundCloud track or YouTube video. Check its visibility yourself. Remove tracking parameters.</p>
          {input('credits', 'Credits (optional)', 'Artists, writers or producers', 240, true)}
          {input('tags', 'Tags (optional)', 'Ambient, acoustic', 96, true)}
          <div className="artist-row">
            <button type="submit" disabled={changed || saving} className="artist-primary">{preview?.published ? 'Update preview' : 'Save preview'}</button>
            {preview && <button type="button" onClick={() => {
              commit(null, 'Demo cleared from this browser.', true)
            }}>Clear demo</button>}
          </div>
          <fieldset className="min-w-0" disabled={exporting || saving || changed}>
            <ReleaseHistory source={listening} draft={draft} modified={modified} report={feedback} restore={next=>{
              resetApproval()
              setModified(true)
              setDraft({...blank,...next})
              feedback('Opened as a draft. Review the details and save the preview before export.')
            }}/>
          </fieldset>
        </form>
        <section className="artist-card artist-stack" aria-label="Listener preview">
          <h3><Headphones size={16}/>Listener preview</h3>
          {preview?.published && !preview.blocked ? <Cover release={preview}/> :
            <p className="artist-empty">{preview?.published ? 'Artist blocked.' : preview ? 'Unpublished. Your draft is private.' : 'Save a preview to see your release here.'}</p>}
          {preview?.published && <>
            <div className="artist-row">
              {!preview.blocked && <>
                <button type="button" aria-pressed={preview.following} onClick={() => act('follow')}>
                  {preview.following ? <Check size={14}/> : <UserPlus size={14}/>}{preview.following ? 'Following' : 'Follow'}
                </button>
                <button type="button" disabled={preview.reported} onClick={() => act('report')}>
                  <Flag size={14}/>{preview.reported ? 'Reported' : 'Report'}
                </button>
              </>}
              <button type="button" onClick={() => act('block')}><Ban size={14}/>{preview.blocked ? 'Unblock' : 'Block'}</button>
            </div>
            <p className="artist-small">Listener controls here affect this preview only.</p>
            {!preview.blocked && (modified ? <p className="artist-notice">Update the preview to review your edits before export.</p> : <>
              <label>Export format
                <select aria-label="Export format" value={page ? 'page' : 'kit'} disabled={exporting}
                  onChange={e => { setPage(e.target.value === 'page'); resetApproval(); feedback('') }}>
                  <option value="kit">Release kit (.json)</option>
                  <option value="page">Web page (.html)</option>
                </select>
              </label>
              {page && <fieldset className="artist-includes">
                <legend>Public page</legend>
                <p className="artist-small">Starts with the artist name and release title. Choose what else to include.</p>
                {preview.credits && option('credits', 'Include credits')}
                {preview.tags && option('tags', 'Include tags')}
                {option('link', 'Add the external listening link')}
                {include.link && <p className="artist-small">Check that the link is public. Listeners leave the page when they open it.</p>}
              </fieldset>}
              <label className="artist-consent">
                <input type="checkbox" checked={consent} disabled={exporting} onChange={event => setConsent(event.target.checked)}/>
                {page ? 'I can share the artist name, title and selected details publicly.' :
                  'I can share the details above and confirm the link is public.'}
              </label>
              <button type="button" className="artist-primary" disabled={!consent || exporting} onClick={() => void exportRelease()}>
                <Download size={16}/>{exporting ? 'Exporting…' : page ? 'Export web page' : 'Export release kit'}
              </button>
              <p className="artist-small">{page ? 'Open the HTML file in a browser. It works offline without audio, scripts or tracking.' :
                'JSON contains only the details above. Audio, projects and listener activity stay private.'}</p>
            </>)}
            {!modified && !preview.blocked && !preview.reported && library && !hidden(library, preview) &&
              <Inbox key={kitContent(preview)} preview={preview} notify={feedback} timeline={timeline}/>}
            <button type="button" onClick={() => act('unpublish')}>Unpublish preview</button>
          </>}
          <SplitSheet artist={draft.artist} title={draft.title}
            saveZip={payload=>downloadRelease(payload,'openstudio-delivery.zip','application/zip')}
            saveCsv={payload=>downloadRelease(payload,'openstudio-splits.csv','text/csv')}
            save={payload=>downloadRelease(payload,'openstudio-splits.json','application/json')}/>
        </section>
      </div> : (!library && tab === 'Discover') ? <p role="alert">Cannot read this library. Check browser storage or remove artist data in Safety.</p> :
        <Collection key={tab + String(changed)} saveFeedback={saveFeedback} library={library ?? emptyLibrary()} update={setLibrary} feedback={feedback} safety={tab === 'Safety'} removeAll={changed ? undefined : removeAll}/>}
    </div>
  </dialog>
}
