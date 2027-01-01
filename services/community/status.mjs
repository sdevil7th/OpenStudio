// Read-only operator report. Never initialize or serve the room from this command.
import { DatabaseSync } from 'node:sqlite'
import { isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import { limits, independentReviewer } from './room.mjs'
import { appealAccess } from './appeals.mjs'
import { limits as review, reviewAccess } from './moderation.mjs'

class RetiredRoom extends Error {}

function meter(used,limit) {
  return {used,limit,remaining:Math.max(0,limit-used)}
}

export function roomStatus(path,now=Date.now()) {
  if(!isAbsolute(path)||!path.endsWith('.sqlite')||!Number.isSafeInteger(now)||now<0)
    throw Error('Choose an existing private room database.')
  const today=Math.floor(now/86400000)
  const db=new DatabaseSync(path,{readOnly:true})
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; BEGIN')
    const scalar=(sql,...args)=>db.prepare(sql).get(...args).n
    if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='room_host'").get() &&
      scalar('SELECT COALESCE(MAX(active),0) AS n FROM room_host WHERE slot=1')!==1)
      throw new RetiredRoom('This room is retired or incomplete. Use the active host.')
    const future=scalar('SELECT COUNT(*) AS n FROM budget WHERE day>?',today)
      || scalar('SELECT COUNT(*) AS n FROM moderation_budget WHERE day>?',today)
    if(future) throw Error('Check the room clock before interpreting request limits.')
    const requests=name=>scalar('SELECT COALESCE(MAX(n),0) AS n FROM budget WHERE key=? AND day=?',name,today)
    const used=requests('all')
    const reviewed=scalar('SELECT COALESCE(MAX(requests),0) AS n FROM moderation_budget WHERE singleton=1 AND day=?',today)
    const reviewers=db.prepare("SELECT id FROM artists WHERE role='moderator'").all()
    const moderators=reviewers.length
    const eligible=reviewAccess(db,independentReviewer(db))
    const subjects=db.prepare('SELECT DISTINCT release FROM moderation_cases WHERE decision IS NULL').all()
    const needsIndependentReviewer=subjects.filter(({release})=>!reviewers.some(r=>eligible(r.id,release))).length
    const pending=scalar('SELECT COUNT(*) AS n FROM moderation_cases WHERE decision IS NULL')
    const overdue=scalar('SELECT COUNT(*) AS n FROM moderation_cases WHERE decision IS NULL AND opened_day<?',today-1)
    // Earlier rooms may not have been opened by the updated host yet.
    const appeals={pending:0,overdue:0,needsIndependentReviewer:0}
    if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='appeals'").get()) {
      const allowed=appealAccess(db,independentReviewer(db))
      for(const row of db.prepare('SELECT release,opened_day FROM appeals WHERE decision IS NULL').all()) {
        appeals.pending++
        if(row.opened_day<today-1) appeals.overdue++
        if(!reviewers.some(r=>allowed(r.id,row.release))) appeals.needsIndependentReviewer++
      }
    }
    const capacity={
      artists:meter(scalar('SELECT COUNT(*) AS n FROM artists'),limits.artists),
      invitations:meter(scalar('SELECT COUNT(*) AS n FROM invites WHERE expires>?',now),limits.invitations),
      releases:meter(scalar('SELECT COUNT(*) AS n FROM tracks'),limits.releases),
      comments:meter(scalar('SELECT COUNT(*) AS n FROM comments'),limits.comments),
      reports:meter(scalar('SELECT COUNT(*) AS n FROM moderation_cases'),review.reports),
    }
    const daily={
      ordinary:meter(used,limits.normal),
      total:meter(used,limits.daily),
      connections:meter(requests('connect'),limits.access),
      reports:meter(reviewed,review.daily-review.reviewReserve),
      moderation:meter(reviewed,review.daily),
    }
    // Aggregate only. Never emit recovery or session secrets, identities, links,
    // report reasons or user content. No request is charged to the room.
    return {version:1,dayUTC:new Date(now).toISOString().slice(0,10),capacity,daily,
      moderation:{moderators,pending,overdue,needsIndependentReviewer},appeals,
      postingHolds:[
        ...(!moderators?['no-moderator']:[]),
        ...(overdue?['overdue-review']:[]),
        ...(appeals.overdue?['overdue-appeal']:[]),
        ...(used>=limits.normal?['daily-request-limit']:[]),
        ...(!daily.reports.remaining?['daily-report-limit']:[]),
        ...(!capacity.reports.remaining?['report-storage-limit']:[]),
      ]}
  } finally {db.close()}
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  try {
    if(process.argv.length!==3) throw Error()
    console.log(JSON.stringify(roomStatus(process.argv[2]),null,2))
  } catch(error) {
    console.error(error instanceof RetiredRoom ? error.message :
      'Cannot inspect room. Supply the absolute path of a readable existing Studio room .sqlite file.')
    process.exitCode=1
  }
}
