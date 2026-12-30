import { useEffect, useRef, useState } from 'react'
import { checkFeedback, writeArtist } from './artistStorage'
import { Copy, Download, Import, LocateFixed } from 'lucide-react'
import {
  kitContent, libraryKey, previewKey, restoreLibrary, restorePreview, type Preview, type Release,
} from './releases'
import {
  addResponse, byTime, feedbackBytes, feedbackKey, hidden, inboxLimit, kitDigest, makeFeedback, mayReply,
  parseFeedback, perRelease, readTiming, restoreInbox, sections, startLink, strengths, suggestions, timeLabel, timeSummary,
  type Choices, type Feedback, type Response,
} from './feedback'

type Notice = (text: string, error?: boolean) => void
export type ExportFeedback = (payload: string) => Promise<void>

function useDigest(release: Release) {
  const [digest, setDigest] = useState('')
  const [error, setError] = useState(false)
  useEffect(() => {
    let alive = true
    void kitDigest(release).then(id => { if (alive) setDigest(id) })
      .catch(() => { if (alive) setError(true) })
    return () => { alive = false }
  }, [release])
  return { digest, error }
}

export interface TimelineTarget {
  seconds: number
  jump(seconds: number):void
}

function Summary({ value }: { value: Feedback }) {
  return <p><strong>{value.section}</strong>{value.timing && <span className="artist-tags tabular-nums"> · {timeSummary(value.timing)}</span>}
    <br/>Highlight · {value.strength}<br/>{value.suggestion}</p>
}

export function Reply({ release, save, notify }: {
  release: Release; save: ExportFeedback; notify: Notice
}) {
  const { digest, error } = useDigest(release)
  const [choices, setChoices] = useState<Partial<Choices>>({ section: 'Whole track' })
  const [approved, setApproved] = useState(false)
  const [saving, setSaving] = useState(false)
  const [mode, setMode] = useState('None')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const timing = mode === 'None' ? undefined : readTiming(start, mode === 'Range' ? end : undefined)
  const complete = choices.section && choices.strength && choices.suggestion && timing !== null ?
    { ...choices as Choices, ...(timing && { timing }) } : null

  function timeField(label: string, value: string, change: (text: string) => void) {
    return <label className="min-w-0 flex-1">{label}
      <input aria-label={label} autoComplete="off" spellCheck={false}
        placeholder={label === 'Start time' ? '1:24' : '1:30'} maxLength={5} value={value}
        disabled={saving} type="text" onChange={e => {
          setApproved(false)
          change(e.target.value)
        }}/>
    </label>
  }

  function select(key: keyof Choices, label: string, options: readonly string[]) {
    return <label>{label}
      <select aria-label={label} value={choices[key] ?? ''} disabled={saving} onChange={event => {
        setApproved(false)
        setChoices({ ...choices, [key]: event.target.value })
      }}>
        <option value="" disabled>Choose one</option>
        {options.map(option => <option key={option}>{option}</option>)}
      </select>
    </label>
  }

  async function send() {
    if (!digest || !complete || !approved || saving) return
    setApproved(false)
    setSaving(true)
    try {
      const lib = restoreLibrary(localStorage.getItem(libraryKey))
      if (!mayReply(lib, release)) throw Error()
      await save(makeFeedback(digest, complete, approved))
    } catch {
      notify('No feedback exported. Check that the kit is still visible in Discover and retry.', true)
    } finally { setSaving(false) }
  }

  return <details onToggle={event => { if (!event.currentTarget.open) setApproved(false) }}>
    <summary>Give feedback</summary>
    <div className="artist-stack">
      <p className="artist-small">Choose a highlight and a suggestion. Share the downloaded JSON file with the artist yourself. Your private comments stay here.</p>
      {select('section', 'Track section', sections)}
      <div>
        <p className="artist-small">Timing (optional)</p>
        <div className="artist-row" role="group" aria-label="Feedback timing">
          {['None', 'Moment', 'Range'].map(m => <button type="button" key={m} disabled={saving} aria-pressed={mode === m}
            onClick={() => { setMode(m); setApproved(false) }}>{m}</button>)}
        </div>
        {mode !== 'None' && <>
          <div className="mt-2 flex gap-2">
            {timeField('Start time', start, setStart)}
            {mode === 'Range' && timeField('End time', end, setEnd)}
          </div>
          <p className="artist-small">Use minutes and seconds (1:24) or whole seconds (84). Start before 30:00.{mode === 'Range' && ' End later, up to 30:00.'}</p>
          {timing === null && (start || end) && <p className="artist-error" role="status">Check the time{mode === 'Range' ? 's' : ''} before sharing.</p>}
        </>}
      </div>
      {select('strength', 'What stood out?', strengths)}
      {select('suggestion', 'What would you change?', suggestions)}
      {complete && <div className="artist-review artist-card">
        <Summary value={complete}/>
        <p className="artist-small">Includes these choices{timing && ' and the time shown'}, a release fingerprint and a random response ID. No name, contact details or listener profile. Sharing the file may identify you.</p>
        <label className="artist-consent">
          <input type="checkbox" checked={approved} disabled={saving} onChange={event => setApproved(event.target.checked)}/>
          I want to share these choices.
        </label>
      </div>}
      {error && <p role="alert" className="artist-error">Feedback requires a secure browser context.</p>}
      <button type="button" className="artist-primary" disabled={!digest || !complete || !approved || saving}
        onClick={() => void send()}><Download size={15}/>Export feedback</button>
    </div>
  </details>
}

function currentInbox() {
  try { return restoreInbox(localStorage.getItem(feedbackKey)) }
  catch { throw Error('Feedback unavailable. Check local storage or clear feedback in Safety.') }
}

function verifyPreview(reviewed: Preview) {
  const current = restorePreview(localStorage.getItem(previewKey))
  const library = restoreLibrary(localStorage.getItem(libraryKey))
  if (!current?.published || current.blocked || current.reported || hidden(library, current) ||
      kitContent(current) !== kitContent(reviewed)) throw Error('Release changed. Reopen Artist & releases before importing.')
}

const failure = (e: unknown) => e instanceof Error && !(e instanceof DOMException || e instanceof SyntaxError)
  ? e.message : 'Feedback unavailable. Check the chosen file and local storage.'

export function Inbox({ preview, notify, timeline }: { preview: Preview; notify: Notice; timeline?: TimelineTarget }) {
  const { digest, error } = useDigest(preview)
  const [inbox, setInbox] = useState<Response[]>([])
  const [pending, setPending] = useState<{reply:Response;baseline:string|null} | null>(null)
  const generation = useRef(0)
  const [writing,setWriting] = useState(false)
  const [reading, setReading] = useState(false)
  const [unavailable, setUnavailable] = useState('')
  const [order, setOrder] = useState('recent')
  const [manual, setManual] = useState<{ id: string; text: string }>()
  const picker = useRef<HTMLInputElement>(null)

  useEffect(() => {
    function refresh() {
      generation.current++
      setReading(false)
      try { verifyPreview(preview); setInbox(currentInbox()); setUnavailable('') }
      catch (e) { setInbox([]); setUnavailable(failure(e)) }
      setPending(null)
      setManual(undefined)
    }
    function update(event: StorageEvent) {
      if (!event.key || [feedbackKey, previewKey, libraryKey].includes(event.key)) refresh()
    }
    refresh()
    window.addEventListener('storage', update)
    return () => {
      generation.current++
      window.removeEventListener('storage', update)
    }
  }, [preview])

  async function read(file: File) {
    if (writing || !digest) return
    const owner = ++generation.current
    setPending(null)
    setReading(true)
    try {
      if (!file.size || file.size > feedbackBytes) throw Error('Choose a feedback JSON file up to 1 KiB.')
      const baseline = localStorage.getItem(feedbackKey)
      const bytes = await file.arrayBuffer()
      if (!picker.current || owner !== generation.current) return
      checkFeedback(localStorage, baseline)
      verifyPreview(preview)
      const value = parseFeedback(new TextDecoder('utf-8', { fatal: true }).decode(bytes), digest)
      addResponse(currentInbox(), value)
      setPending({reply:value,baseline})
      notify('Review these choices before saving.')
    } catch (e) { if (picker.current && owner === generation.current) notify(failure(e), true) }
    finally { if (owner === generation.current) setReading(false) }
  }

  // Verify again at the moment of the action. A different tab can replace
  // the release, block it, or delete a response between render and click.
  function checked(reply: Response) {
    verifyPreview(preview)
    if (!digest || reply.kit !== digest) throw Error('Release changed. Review this file again.')
    const active = currentInbox()
    if (!active.some(item => JSON.stringify(item) === JSON.stringify(reply)))
      throw Error('Feedback changed. Review the current list before trying again.')
    return active
  }

  async function copy(reply: Response) {
    try {
      if (!reply.timing) return
      checked(reply)
      const link = startLink(preview, reply.timing)
      const text = link ?? timeSummary(reply.timing)
      setManual(undefined)
      try {
        await navigator.clipboard.writeText(text)
        notify(link ? 'Start link copied. The link sets the start only.' : 'Timing copied.')
      } catch {
        checked(reply)
        setManual({ id: reply.id, text })
        notify('Select the displayed text to copy it manually.')
      }
    } catch (e) { notify(failure(e), true) }
  }

  function jump(reply: Response) {
    try {
      if (!reply.timing || !timeline || reply.timing.start >= timeline.seconds) return
      checked(reply)
      timeline.jump(reply.timing.start)
    } catch (e) { notify(failure(e), true) }
  }

  async function change(reply: Response, remove = false) {
    if (writing || reading) return
    const owner = generation.current
    setWriting(true)
    try {
      await writeArtist(() => {
        if (!picker.current || owner !== generation.current) return
        verifyPreview(preview)
        if (!digest || reply.kit !== digest) throw Error('Release changed. Review this file again.')
        if (!remove) {
          if (pending?.reply !== reply) throw Error('Choose the feedback file again.')
          checkFeedback(localStorage, pending.baseline)
        }
        const saved = remove ? checked(reply) : currentInbox()
        const next = remove ? saved.filter(row => row.id !== reply.id || row.kit !== digest) : addResponse(saved, reply)
        if (next.length) localStorage.setItem(feedbackKey, JSON.stringify(next))
        else localStorage.removeItem(feedbackKey)
        setInbox(next)
        setPending(null)
        setManual(undefined)
        notify(remove ? 'Feedback deleted from this device.' : 'Feedback saved on this device.')
      })
    } catch (e) {
      if (picker.current && owner === generation.current) notify(failure(e), true)
    } finally { setWriting(false) }
  }

  if (error || unavailable) return <p role="alert" className="artist-error">{unavailable || 'Feedback requires a secure browser context.'}</p>
  const current = inbox.filter(row => row.kit === digest)
  const visible = order === 'time' ? byTime(current) : current
  const timed = visible.some(row => !!row.timing)
  const totals = suggestions.map(text => ({ text, count: visible.filter(row => row.suggestion === text).length }))
    .filter(row => row.count > 0).sort((a, b) => b.count - a.count)
  return <details>
    <summary>Listener feedback ({visible.length})</summary>
    <div className="artist-stack" inert={writing}>
      <p className="artist-small">Open a feedback JSON from someone who received this exact kit. These files are unsigned. One listener can send several files.</p>
      <input hidden type="file" ref={picker} aria-label="Choose listener feedback" accept=".json,application/json"
        onChange={event => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) void read(file)
        }}/>
      <button type="button" disabled={!digest || reading || !!pending} onClick={() => picker.current?.click()}>
        <Import size={15}/>{reading ? 'Reading…' : 'Import feedback'}
      </button>
      {pending && <article className="artist-card artist-review">
        <h3>Review listener feedback</h3>
        <Summary value={pending.reply}/>
        <div className="artist-row">
          <button type="button" className="artist-primary" onClick={() => void change(pending.reply)}>Save feedback</button>
          <button type="button" onClick={() => { setPending(null); notify('Feedback import cancelled.') }}>Cancel</button>
        </div>
      </article>}
      {!!visible.length && <div>
        <h3>Suggestions</h3>
        {totals.map(({ text, count }) => <p key={text}>{count} × {text}</p>)}
      </div>}
      {timed && <div>
        <label>Feedback order
          <select value={order} onChange={e => setOrder(e.target.value)}>
            <option value="recent">Newest first</option>
            <option value="time">Track time</option>
          </select>
        </label>
        {timeline && <p className="artist-small">Move the playhead only if the open project matches this release. Studio cannot check the alignment.</p>}
      </div>}
      {visible.map((reply, i) => <article key={reply.id} className="border-t border-zinc-700 pt-2">
        <div className="artist-row artist-comment">
          <Summary value={reply}/>
          <button type="button" aria-label={'Delete feedback ' + (i + 1)} disabled={!!pending || reading}
            onClick={() => change(reply, true)}>Delete</button>
        </div>
        {reply.timing && <>
          <div className="artist-row">
            {timeline && reply.timing.start < timeline.seconds &&
              <button type="button" disabled={!!pending || reading} onClick={() => jump(reply)}>
                <LocateFixed size={14}/>Move playhead to {timeLabel(reply.timing.start)}
              </button>}
            <button type="button" disabled={!!pending || reading} onClick={() => void copy(reply)}>
              <Copy size={14}/>{startLink(preview, reply.timing) ? 'Copy start link' : 'Copy timing'}
            </button>
          </div>
          {timeline && reply.timing.start >= timeline.seconds && <p className="artist-small">Outside the open project.</p>}
          {manual?.id === reply.id && <p className="artist-url">{manual.text}</p>}
        </>}
      </article>)}
      <p className="artist-small">{visible.length}/{perRelease} for this kit · {inbox.length}/{inboxLimit} across kits on this device. Clear all in Safety.</p>
    </div>
  </details>
}

export function ClearFeedback({ notify }: { notify: Notice }) {
  const [confirm, setConfirm] = useState<string | null>()
  const [writing, setWriting] = useState(false)
  async function clear(button:HTMLButtonElement) {
    if (confirm === undefined || writing) return
    setWriting(true)
    try {
      await writeArtist(() => {
        if (!button.isConnected) return
        checkFeedback(localStorage, confirm)
        localStorage.removeItem(feedbackKey)
        notify('All saved feedback removed from this device.')
      })
    } catch(e) { if (button.isConnected) notify(failure(e), true) }
    finally { setWriting(false); setConfirm(undefined) }
  }
  return <>
    <h3>Listener feedback</h3>
    <p className="artist-small">Delete saved responses for every kit on this device, including earlier and hidden releases.</p>
    {confirm !== undefined ? <div className="artist-row">
      <button type="button" disabled={writing} onClick={() => setConfirm(undefined)}>Cancel</button>
      <button type="button" disabled={writing} className="artist-danger" onClick={e=>void clear(e.currentTarget)}>Confirm feedback deletion</button>
    </div> : <button type="button" onClick={() => {
      try { setConfirm(localStorage.getItem(feedbackKey)) }
      catch { notify('Cannot review feedback. Check local storage.',true) }
    }}>Clear all feedback</button>}
  </>
}
