// Local, invitation-only metadata service. The host owns the database and
// invitation command. Neither the app nor HTTP callers can choose roles.
import { createHash,createHmac,randomBytes,randomUUID,timingSafeEqual } from 'node:crypto'
import { parseKit } from '../../frontend/web/creator/releases.ts'
import { createBands } from './bands.mjs'
import { createAppeals } from './appeals.mjs'
import { createModeration, limits as review } from './moderation.mjs'

export const limits=Object.freeze({artists:25,invitations:50,releases:500,comments:2000,
  perTrack:20,perViewer:350,normal:2000,daily:2500,access:128,page:10})
const day=86400000
const viewLimit=300000
const key=()=>randomBytes(32).toString('base64url')
const hash=value=>createHash('sha256').update(value).digest('hex')
const credential=value=>typeof value==='string' && /^[a-zA-Z0-9_-]{43}$/.test(value)
const safety=new Set(['reviewWithdrawal','confirmWithdrawal','retractEntry','closeCall','review','queue','report','block','withdraw','erase','export','leave','me','removeComment'])
const fail=status=>{throw new Rejected(status)}
class Rejected extends Error { constructor(status){super('Request refused');this.status=status} }
function check(condition,status=400){if(!condition) fail(status)}
function fields(data,expected) {
  const names=expected.split(' ')
  check(data && typeof data==='object' && !Array.isArray(data) && Object.keys(data).length===names.length &&
    names.every(name=>Object.hasOwn(data,name)))
}
function text(value,max,optional=false) {
  check(typeof value==='string' && value.length<=max && !/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(value))
  const result=value.normalize('NFC').trim()
  check(result.length<=max && (optional || result))
  return result
}
const validId=value=>typeof value==='string' && /^[a-f0-9-]{36}$/.test(value)
const profile='id,handle,artist,bio'
const owner='id,handle,artist,bio,role'
const linkKey=link=>{
  const url=new URL(link)
  return hash(url.hostname.endsWith('soundcloud.com')?'soundcloud/'+url.pathname.toLowerCase().replace(/\/$/,''):
    'youtube/'+(url.searchParams.get('v')??url.pathname.slice(1)))
}

export function independentReviewer(db) {
  const subjects=db.prepare('SELECT owner FROM tracks WHERE id=? UNION ALL SELECT author FROM comments WHERE id=?')
  return (actor,release)=>{
    const owner=subjects.get(release,release)?.owner
    return !!owner && owner!==actor
  }
}

export function createRoom({enabled,db,now=Date.now}={}) {
  if (enabled!==true || !db) return {handle:()=>({status:503})}
  db.exec(`
    PRAGMA foreign_keys=ON;
    PRAGMA secure_delete=ON;
    PRAGMA max_page_count=4096;
    CREATE TABLE IF NOT EXISTS room_host(
      slot INTEGER PRIMARY KEY CHECK(slot=1), active INTEGER NOT NULL CHECK(active IN(0,1))
    );
    INSERT OR IGNORE INTO room_host VALUES(1,1);
    CREATE TABLE IF NOT EXISTS artists(
      id TEXT PRIMARY KEY, handle TEXT UNIQUE NOT NULL, artist TEXT NOT NULL, bio TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN('member','moderator')), recovery TEXT UNIQUE NOT NULL
    );
    CREATE TABLE IF NOT EXISTS invites(key TEXT PRIMARY KEY,role TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(key TEXT PRIMARY KEY, artist TEXT NOT NULL UNIQUE REFERENCES artists ON DELETE CASCADE, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS tracks(
      seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT UNIQUE NOT NULL, owner TEXT REFERENCES artists ON DELETE CASCADE,
      title TEXT NOT NULL,link TEXT NOT NULL,credits TEXT NOT NULL,tags TEXT NOT NULL,digest TEXT NOT NULL UNIQUE
    );
    CREATE INDEX IF NOT EXISTS author_tracks ON tracks(owner,seq);
    CREATE TABLE IF NOT EXISTS showcase(
      slot INTEGER PRIMARY KEY CHECK(slot=1), id TEXT UNIQUE NOT NULL,
      curator TEXT NOT NULL REFERENCES artists ON DELETE CASCADE, theme TEXT NOT NULL, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS entries(
      showcase TEXT NOT NULL REFERENCES showcase(id) ON DELETE CASCADE,
      artist TEXT NOT NULL PRIMARY KEY REFERENCES artists ON DELETE CASCADE,
      track TEXT UNIQUE NOT NULL REFERENCES tracks(id) ON DELETE CASCADE, chosen INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS submission_intents(
      artist TEXT PRIMARY KEY REFERENCES sessions(artist) ON DELETE CASCADE,
      showcase TEXT NOT NULL REFERENCES showcase(id) ON DELETE CASCADE,
      receipt TEXT NOT NULL UNIQUE
    );
    CREATE TABLE IF NOT EXISTS entry_reviews(
      track TEXT PRIMARY KEY REFERENCES entries(track) ON DELETE CASCADE,
      receipt TEXT NOT NULL UNIQUE, decided INTEGER
    );
    CREATE TABLE IF NOT EXISTS link_terms(
      track TEXT PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
      days INTEGER NOT NULL CHECK(days IN (1,7,30)), expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS banned(digest TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS edges(
      actor TEXT REFERENCES artists ON DELETE CASCADE, peer TEXT REFERENCES artists ON DELETE CASCADE,
      kind TEXT CHECK(kind IN('follow','block')), PRIMARY KEY(actor,peer,kind)
    );
    CREATE TABLE IF NOT EXISTS marks(
      actor TEXT REFERENCES artists ON DELETE CASCADE, track TEXT REFERENCES tracks(id) ON DELETE CASCADE,
      kind TEXT CHECK(kind IN('like','save')),PRIMARY KEY(actor,track,kind)
    );
    CREATE INDEX IF NOT EXISTS track_marks ON marks(track,kind);
    CREATE TABLE IF NOT EXISTS comments(
      id TEXT PRIMARY KEY, author TEXT REFERENCES artists ON DELETE CASCADE,
      track TEXT REFERENCES tracks(id) ON DELETE CASCADE,body TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS track_comments ON comments(track);
    CREATE TABLE IF NOT EXISTS reply_receipts(
      comment TEXT PRIMARY KEY REFERENCES comments(id) ON DELETE CASCADE,
      receipt TEXT UNIQUE NOT NULL
    );
    CREATE TABLE IF NOT EXISTS seen_replies(
      comment TEXT PRIMARY KEY REFERENCES comments(id) ON DELETE CASCADE,
      recipient TEXT NOT NULL REFERENCES artists(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS budget(key TEXT PRIMARY KEY,day INTEGER NOT NULL, n INTEGER NOT NULL);
  `)
  const one=(sql,...args)=>db.prepare(sql).get(...args)
  const all=(sql,...args)=>db.prepare(sql).all(...args)
  const write=(sql,...args)=>db.prepare(sql).run(...args)
  const transaction=fn=>{
    db.exec('BEGIN IMMEDIATE')
    try {
      // Check under the same write lock as the operation. Another process
      // can retire this database while a browser or a host is still open.
      check(one('SELECT active FROM room_host WHERE slot=1')?.active===1,503)
      const result=fn()
      db.exec('COMMIT')
      return result
    }
    catch(e) {db.exec('ROLLBACK');throw e}
  }
  // Comment requests are supplied by clients and can be reused after deletion.
  // A stale reader must never acknowledge a different reply with the same id.
  transaction(()=>{
    for(const row of all('SELECT track FROM entries WHERE NOT EXISTS (SELECT 1 FROM entry_reviews r WHERE r.track=entries.track)'))
      write('INSERT INTO entry_reviews(track,receipt) VALUES(?,?)',row.track,randomUUID())
    for(const row of all('SELECT id FROM comments WHERE NOT EXISTS (SELECT 1 FROM reply_receipts r WHERE r.comment=comments.id)'))
      write('INSERT INTO reply_receipts VALUES(?,?)',row.id,randomUUID())
  })
  function verifySession(token){
    if(credential(token)) return one('SELECT '+owner+' FROM artists WHERE id=(SELECT artist FROM sessions WHERE key=? AND expires>?)',
      hash(token),now())
  }
  const moderation=createModeration({enabled:true,db,now,verifySession,independent:independentReviewer(db),
    hasRelease:id=>!!one('SELECT id FROM tracks WHERE id=? UNION SELECT id FROM comments WHERE id=?',id,id)})
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS block_removed AFTER UPDATE OF decision ON moderation_cases
      WHEN NEW.decision='remove' BEGIN
      INSERT OR IGNORE INTO banned SELECT digest FROM tracks WHERE id=NEW.release;
    END;
    CREATE TRIGGER IF NOT EXISTS retire_submission AFTER DELETE ON entries BEGIN
      DELETE FROM submission_intents WHERE artist=OLD.artist;
    END;
    CREATE TRIGGER IF NOT EXISTS retire_report AFTER DELETE ON tracks BEGIN
      UPDATE moderation_cases SET decision='dismiss' WHERE release=OLD.id AND decision IS NULL;
    END;
    CREATE TRIGGER IF NOT EXISTS retire_comment AFTER DELETE ON comments BEGIN
      UPDATE moderation_cases SET decision='dismiss' WHERE release=OLD.id AND decision IS NULL;
    END;
  `)
  const appeals=createAppeals({db,independent:independentReviewer(db),check,text,fields,now})
  const blocked=(viewer,artist)=>!!one("SELECT 1 FROM edges WHERE kind='block' AND ((actor=? AND peer=?) OR (actor=? AND peer=?))",viewer,artist,artist,viewer)
  function checkVisible(viewer,id) {
    check(validId(id))
    const row=one('SELECT * FROM tracks WHERE id=?',id)
    check(row && !blocked(viewer,row.owner) && moderation.mayList(id),404)
    return row
  }
  function allowance(name,max) {
    const today=Math.floor(now()/day)
    check(Number.isSafeInteger(today) && today>=0,503)
    const usage=one('SELECT * FROM budget WHERE key=?',name)
    check(!usage || today>usage.day || today===usage.day && usage.n<max,429)
    write('INSERT OR REPLACE INTO budget VALUES (?,?,?)',name,today,today===usage?.day?usage.n+1:1)
  }
  function issue(role='member') {
    check(['member','moderator'].includes(role))
    return transaction(()=>{
      write('DELETE FROM invites WHERE expires<=?',now())
      check(one('SELECT COUNT(*) AS n FROM invites').n<limits.invitations,507)
      const token=key()
      write('INSERT INTO invites VALUES(?,?,?)',hash(token),role,now()+day)
      return token
    })
  }
  function connect(c) {
    const id=randomUUID(), token=key()
    // The client saves a fresh single-use code before submitting. Losing
    // the response cannot leave the new account without a recovery path.
    const recovery=c.next
    check(credential(recovery) && recovery!==c.code)
    let actor
    if (c.type==='join') {
      fields(c,'type code next handle artist bio accepted')
      check(c.accepted===true && typeof c.handle==='string' && /^[a-z][a-z0-9_]{2,23}$/.test(c.handle))
      const invite=credential(c.code) && one('SELECT role FROM invites WHERE key=? AND expires>?',hash(c.code),now())
      check(invite,401)
      check(!one('SELECT id FROM artists WHERE handle=?',c.handle),409)
      check(one('SELECT COUNT(*) AS n FROM artists').n<limits.artists,507)
      write('INSERT INTO artists VALUES(?,?,?,?,?,?)',id,c.handle,text(c.artist,60),text(c.bio,200,true),invite.role,hash(recovery))
      write('DELETE FROM invites WHERE key=?',hash(c.code))
      actor=one('SELECT '+owner+' FROM artists WHERE id=?',id)
    } else {
      fields(c,'type code next')
      actor=credential(c.code) && one('SELECT '+owner+' FROM artists WHERE recovery=?',hash(c.code))
      check(actor,401)
      write('UPDATE artists SET recovery=? WHERE id=?',hash(recovery),actor.id)
      bands.recovered(actor.id)
    }
    write('INSERT OR REPLACE INTO sessions VALUES(?,?,?)',hash(token),actor.id,now()+day)
    return {actor,token}
  }
  function linked(actor,peer,kind) {
    return !!one('SELECT 1 FROM edges WHERE actor=? AND peer=? AND kind=?',actor,peer,kind)
  }
  function activeCall(actor){
    const current=one('SELECT id,curator,theme,expires FROM showcase WHERE slot=1')
    if(current&&!blocked(actor.id,current.curator)) return current
  }
  // Resolve from the signed-in artist, never a track supplied by a caller.
  // A moderated link still occupies the artist's slot until withdrawn, but
  // its title, address and decision must stay hidden.
  function myEntry(artist,showcase){
    const entry=one(`SELECT t.id,e.chosen,l.expires FROM entries e
      JOIN tracks t ON t.id=e.track AND t.owner=e.artist
      LEFT JOIN link_terms l ON l.track=t.id
      WHERE e.artist=? AND e.showcase=?`,artist,showcase)
    if(entry)return {id:entry.id,expires:entry.expires,
      state:!moderation.mayList(entry.id)?'hidden':entry.chosen?'featured':'pending'}
  }
  // Ordinary reads may be exhausted. The reserved safety path reveals
  // no title, artist, address, track ID, discussion or curator details.
  // Keep its short-lived receipts host-local. A restart requires review.
  const withdrawalKey=randomBytes(32)
  function withdrawal(actor,c){
    const confirm=c.type==='confirmWithdrawal'
    fields(c,confirm?'type receipt':'type')
    const current=activeCall(actor)
    const entry=current&&myEntry(actor.id,current.id)
    if(!entry){
      check(!confirm,409)
      return {state:'none'}
    }
    const session=one('SELECT key,expires FROM sessions WHERE artist=?',actor.id)
    const decision=one('SELECT receipt FROM entry_reviews WHERE track=?',entry.id)
    const clock=now(),limit=Math.min(clock+30000,session.expires,current.expires,entry.expires??Infinity)
    check(decision&&limit>clock,409)
    const sign=expires=>createHmac('sha256',withdrawalKey).update(JSON.stringify([
      session.key,actor.id,current.id,entry.id,entry.state,decision.receipt,expires,
    ])).digest()
    if(!confirm)return {state:entry.state,validFor:limit-clock,receipt:limit+'.'+sign(limit).toString('hex')}
    check(typeof c.receipt==='string'&&/^[1-9][0-9]{0,15}\.[a-f0-9]{64}$/.test(c.receipt),409)
    const [until,signature]=c.receipt.split('.'),expires=Number(until)
    check(Number.isSafeInteger(expires)&&expires>clock&&expires<=limit&&
      timingSafeEqual(sign(expires),Buffer.from(signature,'hex')),409)
    // Same write transaction as session and entry revalidation. The delete
    // trigger also revokes ordinary feed intents. Shared tracks are untouched.
    check(write('DELETE FROM entries WHERE artist=? AND showcase=? AND track=?',
      actor.id,current.id,entry.id).changes===1,409)
    return {}
  }
  function curate(actor,c){
    const current=activeCall(actor)
    if(c.type==='openCall'){
      fields(c,'type theme')
      check(actor.role==='moderator',403)
      check(['Original tracks','Instrumentals','Works in progress'].includes(c.theme))
      check(!one('SELECT 1 FROM showcase'),409)
      checkPosting()
      const id=randomUUID()
      write('INSERT INTO showcase VALUES(1,?,?,?,?)',id,actor.id,c.theme,now()+14*day)
      return {id}
    }
    check(current&&current.id===c.call,404)
    if(c.type==='closeCall'){
      fields(c,'type call')
      check(actor.role==='moderator',403)
      write('DELETE FROM showcase WHERE id=?',c.call)
      return {}
    }
    // A room allows one entry per artist. Consume the same one-shot
    // permission across their tracks in the mutation's transaction.
    function consume(){
      check(validId(c.intent)&&write(
        'DELETE FROM submission_intents WHERE artist=? AND showcase=? AND receipt=?',
        actor.id,current.id,c.intent).changes===1,409)
    }
    if(c.type==='reviewEntry'){
      fields(c,'type call review')
      const entry=myEntry(actor.id,current.id)
      const intent=one('SELECT receipt FROM submission_intents WHERE artist=? AND showcase=?',actor.id,current.id)?.receipt
      check(entry&&intent&&hash(intent)===c.review,409)
      const session=one('SELECT expires FROM sessions WHERE artist=?',actor.id)
      const validFor=Math.min(viewLimit,Math.min(current.expires,session.expires,entry.expires??Infinity)-now())
      check(validFor>0,404)
      const result={id:entry.id,owner:actor.id,call:current.id,state:entry.state,validFor,intent}
      if(entry.state==='hidden')return result
      const {title,link}=checkVisible(actor.id,entry.id)
      return {...result,title,link}
    }
    if(c.type==='retractEntry'){
      fields(c,'type call id intent')
      check(validId(c.id))
      consume()
      check(write('DELETE FROM entries WHERE artist=? AND track=?',actor.id,c.id).changes===1,409)
      return {}
    }
    fields(c,c.type==='feature'?'type call id on receipt':'type call id on intent')
    check(typeof c.on==='boolean')
    const track=checkVisible(actor.id,c.id)
    if(c.type==='enterCall'){
      check(actor.id===track.owner && actor.id!==current.curator && c.on,403)
      checkPosting()
      const prior=one('SELECT track FROM entries WHERE artist=?',actor.id)
      check(!prior,409)
      consume()
      write('INSERT INTO entries(showcase,artist,track) VALUES(?,?,?)',current.id,actor.id,c.id)
      write('INSERT INTO entry_reviews(track,receipt) VALUES(?,?)',c.id,randomUUID())
    }else{
      check(actor.role==='moderator' && current.curator===actor.id && track.owner!==actor.id,403)
      check(one('SELECT 1 FROM entries WHERE track=?',c.id),404)
      check(validId(c.receipt),409)
      if(c.on) checkPosting()
      check(write('UPDATE entry_reviews SET receipt=?,decided=? WHERE track=? AND receipt=?',
        randomUUID(),now(),c.id,c.receipt).changes===1,409)
      write('UPDATE entries SET chosen=? WHERE track=?',Number(c.on),c.id)
    }
    return {}
  }
  // Project activity from visible rows at read time. No copy of removed
  // comments, identity history, playlist choices or external playback logs.
  const available=`WITH own AS (
      SELECT id,title FROM tracks t WHERE owner=? AND NOT EXISTS
        (SELECT 1 FROM moderation_cases WHERE release=t.id AND decision='remove')
    ), peers AS (
      SELECT id,handle FROM artists a WHERE id<>? AND NOT EXISTS
        (SELECT 1 FROM edges WHERE kind='block' AND ((actor=? AND peer=a.id) OR (actor=a.id AND peer=?)))
    ), replies AS (
      SELECT c.rowid AS n, c.id,c.track,r.receipt,c.body,p.handle,t.title,
        NOT EXISTS (SELECT 1 FROM seen_replies r WHERE r.comment=c.id) AS unread FROM comments c
        JOIN reply_receipts r ON r.comment=c.id JOIN peers p ON p.id=c.author JOIN own t ON t.id=c.track
        WHERE NOT EXISTS (SELECT 1 FROM moderation_cases WHERE release=c.id AND decision='remove')
    ) `
  function markRead(id,c) {
    fields(c,'type ids')
    check(Array.isArray(c.ids) && c.ids.length>0 && c.ids.length<=limits.page && c.ids.every(validId))
    const ids=[...new Set(c.ids)]
    // Use the identical visibility projection as the inbox, even when the
    // viewer responds from a stale tab. Never mark unshown arrivals as read.
    const visible=all(available+'SELECT id FROM replies WHERE receipt IN ('+ids.map(()=>'?').join(',')+')',
      id,id,id,id,...ids)
    check(visible.length===ids.length,404)
    for(const row of visible) write('INSERT OR IGNORE INTO seen_replies VALUES(?,?)',row.id,id)
    return {}
  }
  function activity(id,countsOnly=false) {
    const totals=one(available+`SELECT (SELECT COUNT(*) FROM own) AS links,
      (SELECT COUNT(*) FROM replies) AS comments,
      (SELECT COUNT(*) FROM replies WHERE unread) AS unread,
      (SELECT COUNT(*) FROM edges e JOIN peers p ON p.id=e.actor WHERE e.peer=? AND e.kind='follow') AS followers,
      (SELECT COUNT(*) FROM marks m JOIN peers p ON p.id=m.actor JOIN own t ON t.id=m.track WHERE m.kind='like') AS likes`,
      id,id,id,id,id)
    if (countsOnly) return totals
    const recent=all(available+'SELECT receipt,title,handle,body,unread FROM replies ORDER BY unread DESC,n DESC LIMIT ?',id,id,id,id,limits.page)
    return {...totals,recent}
  }

  // Aggregate only visible comments and likes. A save, block or external
  // listening URL must never become a per-listener analytics record.
  function byRelease(id) {
    return all(available+`, responses AS (
        SELECT track,COUNT(*) AS comments,SUM(unread) AS unread FROM replies GROUP BY track
      ), reactions AS (
        SELECT track,COUNT(*) AS likes FROM marks m JOIN peers p ON p.id=m.actor
        WHERE kind='like' GROUP BY track
      )
      SELECT t.id AS track, COALESCE(r.comments,0) AS comments,COALESCE(r.unread,0) AS unread,
        COALESCE(m.likes,0) AS likes, terms.expires FROM own t
      LEFT JOIN responses r ON r.track=t.id LEFT JOIN reactions m ON m.track=t.id
      LEFT JOIN link_terms terms ON terms.track=t.id ORDER BY t.id`,id,id,id,id)
  }

  function feed(actor,c){
    fields(c,'type filter search before')
    const current=activeCall(actor)
    const search=text(c.search,60,true)
    check(Number.isSafeInteger(c.before) && c.before>=0 && ['all','following','saved','mine','showcase','submitted'].includes(c.filter))
    if(c.filter==='submitted'&&current) check(current.curator===actor.id,403)
    // An explicit handle resolves only that artist. Keep visibility checks
    // and pagination in the same query as ordinary discovery.
    const handle=search.startsWith('@')?search.slice(1).toLowerCase():null
    const rows=all(`SELECT id,title,credits,tags,link,seq,owner,(SELECT expires FROM link_terms WHERE track=t.id) AS expires FROM tracks t
      WHERE seq<? AND CASE WHEN ? IS NOT NULL THEN owner=(SELECT id FROM artists WHERE handle=?)
        ELSE instr(lower(title||' '||tags||' '||credits),lower(?)) OR owner IN
          (SELECT id FROM artists WHERE instr(lower(handle||' '||artist),lower(?))) END
      AND NOT EXISTS (SELECT 1 FROM moderation_cases WHERE release=t.id AND decision='remove')
      AND NOT EXISTS (SELECT 1 FROM edges WHERE kind='block' AND ((actor=? AND peer=t.owner) OR (actor=t.owner AND peer=?)))
      AND (?='all' OR (?='mine' AND owner=?) OR
        (?='showcase' AND id IN (SELECT track FROM entries WHERE showcase=? AND chosen=1)) OR
        (?='submitted' AND id IN (SELECT track FROM entries WHERE showcase=?)) OR
        (?='following' AND owner IN (SELECT peer FROM edges WHERE actor=? AND kind='follow')) OR
        (?='saved' AND id IN (SELECT track FROM marks WHERE actor=? AND kind='save')))
      ORDER BY seq DESC LIMIT ?`,c.before||Number.MAX_SAFE_INTEGER,handle,handle,search,search,actor.id,actor.id,
      c.filter,c.filter,actor.id,c.filter,current?.id??'',c.filter,current?.id??'',c.filter,actor.id,c.filter,actor.id,limits.page+1)
    const more=rows.length>limits.page
    if(more) rows.pop()
    const own=c.filter==='mine'?byRelease(actor.id):[]
    const counts=new Map(own.map(({track,comments,unread,likes})=>[track,{comments,unread,likes}]))
    // Only disclose expiry of the viewer's own session and visible rows.
    // Use a relative duration so incorrect device clocks do not extend access.
    let expires=one('SELECT expires FROM sessions WHERE artist=?',actor.id).expires
    if(current)expires=Math.min(expires,current.expires)
    if(current && current.curator!==actor.id){
      const entry=myEntry(actor.id,current.id)
      current.myEntry=null
      if(entry?.expires)expires=Math.min(expires,entry.expires)
      const offer=rows.some(row=>row.owner===actor.id&&(!entry||entry.id===row.id))
      if(entry||offer){
        const saved=one('SELECT receipt FROM submission_intents WHERE artist=? AND showcase=?',actor.id,current.id)
        const intent=saved?.receipt??randomUUID()
        if(!saved)write('INSERT INTO submission_intents VALUES(?,?,?)',actor.id,current.id,intent)
        // Filtered pages get only the artist's status and a read-only reference.
        // Rechecking it cannot open a different submission after re-entry.
        if(entry)current.myEntry={state:entry.state,review:hash(intent)}
        if(offer)current.intent=intent
      }
    }
    for(const row of own)if(row.expires)expires=Math.min(expires,row.expires)
    for (const row of rows) {
      if(row.expires)expires=Math.min(expires,row.expires)
      if(counts.has(row.id))row.activity=counts.get(row.id)
      const entry=current && one('SELECT chosen FROM entries WHERE track=?',row.id)
      if(entry && (entry.chosen || current.curator===actor.id || row.owner===actor.id))
        row.entry=entry.chosen?'featured':'pending'
      if(entry && (current.curator===actor.id || row.owner===actor.id)){
        const review=one('SELECT receipt,decided FROM entry_reviews WHERE track=?',row.id)
        if(current.curator===actor.id) row.receipt=review.receipt
        if(review.decided) row.decided=review.decided
      }
      row.profile=one('SELECT '+profile+' FROM artists WHERE id=?',row.owner)
      row.following=linked(actor.id,row.owner,'follow')
      row.marks=all('SELECT kind FROM marks WHERE actor=? AND track=?',actor.id,row.id).map(item=>item.kind)
      row.likes=one(`SELECT COUNT(*) AS n FROM marks m WHERE track=? AND kind='like'
        AND NOT EXISTS(SELECT 1 FROM edges WHERE kind='block' AND ((actor=? AND peer=m.actor) OR (actor=m.actor AND peer=?)))`,
        row.id,actor.id,actor.id).n
      row.comments=all(`SELECT c.id, c.author, c.body, a.handle FROM comments c JOIN artists a ON c.author=a.id
        WHERE c.track=? AND NOT EXISTS(SELECT 1 FROM moderation_cases WHERE release=c.id AND decision='remove')
        AND NOT EXISTS(SELECT 1 FROM edges WHERE kind='block' AND ((actor=? AND peer=c.author) OR (actor=c.author AND peer=?)))
        ORDER BY c.rowid LIMIT ?`,row.id,actor.id,actor.id,limits.perTrack)
    }
    return {rows,validFor:Math.max(0,Math.min(viewLimit,expires-now())),...(c.filter==='mine'&&{activity:activity(actor.id)}),...(current&&{call:current}),next:more?rows.at(-1).seq:0,blocked:all('SELECT id,handle FROM artists WHERE id IN (SELECT peer FROM edges WHERE actor=? AND kind=?)',actor.id,'block')}
  }

  // Run inside the same write transaction as the new post. Retries of an
  // existing post do not consume space and safety commands remain available.
  function checkPosting() {
    const today=Math.floor(now()/day)
    check(one("SELECT 1 FROM artists WHERE role='moderator'") &&
      !one("SELECT 1 FROM moderation_cases WHERE decision IS NULL AND opened_day<?",today-1) &&
      !one("SELECT 1 FROM appeals WHERE decision IS NULL AND opened_day<?",today-1),503)
    check(one('SELECT COUNT(*) AS n FROM moderation_cases').n<review.reports,507)
    const quota=one('SELECT day, requests FROM moderation_budget WHERE singleton=1')
    check(quota && (quota.day<today || (quota.day===today && quota.requests<review.daily-review.reviewReserve)),429)
  }

  const bands=createBands({db,one,all,write,check,fields,blocked,checkPosting,now})

  function member(actor,c,token) {
    const id=actor.id
    switch(c.type) {
      case 'me': fields(c,'type');return {actor}
      case 'bands': return bands.command(id,c)
      case 'profile':
        fields(c,'type artist bio')
        write('UPDATE artists SET artist=?,bio=? WHERE id=?',text(c.artist,60),text(c.bio,200,true),id)
        return {actor:verifySession(token)}
      case 'decisions':case 'appeal':case 'appealQueue':case 'decideAppeal':return appeals(actor,c)
      case 'reviewWithdrawal':case 'confirmWithdrawal':return withdrawal(actor,c)
      case 'openCall':case 'closeCall':case 'enterCall':case 'feature':case 'reviewEntry':case 'retractEntry':return curate(actor,c)
      case 'readReplies':return markRead(id,c)
      case 'feed':return feed(actor,c)
      case 'verifyLink':{
        fields(c,'type id')
        // A copy is a fresh read of the same listing, never a cached
        // entitlement. No URL is visited by the host or the client.
        const track=checkVisible(id,c.id)
        const session=one('SELECT expires FROM sessions WHERE artist=?',id)
        const expiry=one('SELECT expires FROM link_terms WHERE track=?',track.id)?.expires
        const remaining=Math.min(session.expires,expiry??Infinity)-now()
        check(remaining>0,404)
        return {link:track.link,validFor:Math.min(30000,remaining)}
      }
      case 'share':{
        fields(c,Object.hasOwn(c,'days')?'type release approved days':'type release approved')
        const days=c.days===undefined?0:c.days
        check([0,1,7,30].includes(days))
        check(c.approved===true)
        let r
        try {r=parseKit(JSON.stringify({format:'openstudio-release',version:1,release:c.release}))}
        catch {fail(400)}
        check(r.artist===actor.artist,409)
        const digest=linkKey(r.link)
        check(!one('SELECT 1 FROM banned WHERE digest=?',digest),403)
        const prior=one('SELECT * FROM tracks WHERE digest=?',digest)
        if (prior) {
          check(prior.owner===id && prior.title===r.title && prior.link===r.link &&
            prior.tags===(r.tags??'') && prior.credits===(r.credits??''),409)
          check((one('SELECT days FROM link_terms WHERE track=?',prior.id)?.days??0)===days,409)
          return {id:prior.id}
        }
        checkPosting()
        check(one('SELECT COUNT(*) AS n FROM tracks').n<limits.releases,507)
        const track=randomUUID()
        write('INSERT INTO tracks (id,owner,title,link,credits,tags,digest) VALUES (?,?,?,?,?,?,?)',
          track,id,r.title,r.link,r.credits??'',r.tags??'',digest)
        if(days) write('INSERT INTO link_terms VALUES(?,?,?)',track,days,now()+days*day)
        return {id:track}
      }
      case 'withdraw':
      case 'removeComment':{
        fields(c,'type id')
        check(validId(c.id))
        const row=c.type==='withdraw'?write('DELETE FROM tracks WHERE id=? AND owner=?',c.id,id):
          write('DELETE FROM comments WHERE id=? AND author=?',c.id,id)
        check(row.changes===1,404)
        return {}
      }
      case 'follow':
      case 'block':{
        fields(c,'type id on')
        check(validId(c.id) && c.id!==id && typeof c.on==='boolean')
        check(one('SELECT 1 FROM artists WHERE id=?',c.id),404)
        if(c.type==='follow' && c.on) check(!blocked(id,c.id),404)
        if(c.on) write('INSERT OR IGNORE INTO edges VALUES(?,?,?)',id,c.id,c.type)
        else write('DELETE FROM edges WHERE actor=? AND peer=? AND kind=?',id,c.id,c.type)
        if(c.type==='block' && c.on) {
          bands.block(id,c.id)
          write('DELETE FROM submission_intents WHERE (artist=? AND showcase IN (SELECT id FROM showcase WHERE curator=?)) OR (artist=? AND showcase IN (SELECT id FROM showcase WHERE curator=?))',id,c.id,c.id,id)
          write('DELETE FROM entries WHERE (artist=? AND showcase IN (SELECT id FROM showcase WHERE curator=?)) OR (artist=? AND showcase IN (SELECT id FROM showcase WHERE curator=?))',id,c.id,c.id,id)
          write("DELETE FROM edges WHERE kind='follow' AND ((actor=? AND peer=?) OR (actor=? AND peer=?))",id,c.id,c.id,id)
          write('DELETE FROM marks WHERE (actor=? AND track IN (SELECT id FROM tracks WHERE owner=?)) OR (actor=? AND track IN (SELECT id FROM tracks WHERE owner=?))',id,c.id,c.id,id)
        }
        return {}
      }
      case 'like':
      case 'save':{
        fields(c,'type id on')
        checkVisible(id,c.id)
        check(typeof c.on==='boolean')
        if(c.on) write('INSERT OR IGNORE INTO marks VALUES(?,?,?)',id,c.id,c.type)
        else write('DELETE FROM marks WHERE actor=? AND track=? AND kind=?',id,c.id,c.type)
        return {}
      }
      case 'comment':{
        fields(c,'type id body request')
        checkVisible(id,c.id)
        const body=text(c.body,280)
        check(validId(c.request))
        const existing=one('SELECT * FROM comments WHERE id=?',c.request)
        if(existing) {
          check(existing.track===c.id && existing.author===id && existing.body===body,409)
          return {}
        }
        checkPosting()
        check(!one('SELECT 1 FROM tracks WHERE id=?',c.request))
        // An erased comment with retained reports must not lend its case
        // history to a later comment that reuses the same request ID.
        check(!one('SELECT 1 FROM moderation_cases WHERE release=?',c.request),409)
        check(one('SELECT COUNT(*) AS n FROM comments WHERE track=?',c.id).n<limits.perTrack &&
          one('SELECT COUNT(*) AS n FROM comments').n<limits.comments,507)
        write('INSERT INTO comments VALUES(?,?,?,?)',c.request,id,c.id,body)
        write('INSERT INTO reply_receipts VALUES(?,?)',c.request,randomUUID())
        return {}
      }
      case 'export':
        fields(c,'type')
        return {data:{profile:actor,activity:activity(id,true),releaseActivity:byRelease(id),entries:all('SELECT e.track,e.chosen,r.decided FROM entries e LEFT JOIN entry_reviews r ON e.track=r.track WHERE artist=?',id),
          showcase:all('SELECT id,theme,expires FROM showcase WHERE curator=?',id),releases:all('SELECT id,title,credits,tags,link,(SELECT expires FROM link_terms WHERE track=tracks.id) AS expires FROM tracks WHERE owner=?',id),
          bands:bands.memberships(id),
          comments:all('SELECT * FROM comments WHERE author=?',id),
          connections:all('SELECT peer,kind FROM edges WHERE actor=?',id),
          marks:all('SELECT track,kind FROM marks WHERE actor=?',id),
          appeals:all('SELECT id,release,message,opened_day,decision FROM appeals WHERE owner=?',id),
          reports:all('SELECT release,reason,decision FROM moderation_cases WHERE reporter=?',id)}}
      case 'leave':
        fields(c,'type')
        write('DELETE FROM sessions WHERE artist=?',id)
        return {}
      case 'erase':
        fields(c,'type confirm')
        check(c.confirm===actor.handle)
        write('UPDATE moderation_cases SET reporter=? WHERE reporter=?',randomUUID(),id)
        write('UPDATE moderation_cases SET reviewer=NULL WHERE reviewer=?',id)
        write('DELETE FROM budget WHERE key=?',id)
        write('DELETE FROM artists WHERE id=?',id)
        return {}
      default:fail(400)
    }
  }

  function moderate(token,actor,c){
    const object=id=>one('SELECT id,author AS owner,track,body FROM comments WHERE id=?',id)
      ??one('SELECT id,owner,title,link,credits,tags FROM tracks WHERE id=?',id)
    if(c.type==='report') {
      check(validId(c.release))
      const item=object(c.release)
      check(item && item.owner!==actor.id && !blocked(actor.id,item.owner),404)
      checkVisible(actor.id,item.track??item.id)
    } else {
      check(actor.role==='moderator',403)
    }
    const result=moderation.handle(token,c)
    check(result.status!==503,503) // Roll back all case updates if a later write failed.
    if(result.rows) for(const row of result.rows) row.subject=object(row.release)
    return result
  }

  // Evaluate expiry only after reauthorizing under the command's write lock.
  // A separate cleanup transaction leaves a gap where a link can expire
  // before My links, export or a showcase decision acquires that lock.
  function withCurrentLinks(command){
    const time=now()
    const expired=write('DELETE FROM tracks WHERE id IN (SELECT track FROM link_terms WHERE expires<=?)',time)
    // A call belongs to one moderator. Retire its grants and selections
    // before any read or decision, even if another moderator is still active.
    const closed=write(`DELETE FROM showcase WHERE expires<=? OR NOT EXISTS
      (SELECT 1 FROM artists WHERE id=showcase.curator AND role='moderator')`,time)
    if(!expired.changes&&!closed.changes)return command()
    // Keep cleanup when rejecting a stale request, but roll back every
    // partial command write (including consumed submission permissions).
    db.exec('SAVEPOINT room_command')
    try{
      const result=command()
      db.exec('RELEASE room_command')
      return result
    }catch(e){
      if(!(e instanceof Rejected))throw e
      db.exec('ROLLBACK TO room_command; RELEASE room_command')
      return {status:e.status}
    }
  }

  function handle(token,c) {
    try {
      check(c && typeof c==='object' && !Array.isArray(c) && typeof c.type==='string')
      const auth=c.type==='join' || c.type==='recover'
      const actor=auth?undefined:verifySession(token)
      transaction(()=>{
        allowance('all',actor && (safety.has(c.type) || actor.role==='moderator' && ['appealQueue','decideAppeal'].includes(c.type))?limits.daily:limits.normal)
        if(!actor) allowance('connect',limits.access)
        else if(!safety.has(c.type)) allowance(actor.id,limits.perViewer)
      })
      if(auth) return {status:200,...transaction(()=>connect(c))}
      check(actor,401)
      return transaction(()=>{
        // A recovery, sign-out or erasure can win the race after metering.
        // Recheck the actual session before publishing or changing any rows.
        const live=verifySession(token)
        check(live && live.id===actor.id,401)
        return withCurrentLinks(()=>{
          const response=['report','queue','review'].includes(c.type)?moderate(token,live,c):{status:200,...member(live,c,token)}
          if(['queue','decisions','appealQueue','bands'].includes(c.type)){
            let until=one('SELECT expires FROM sessions WHERE artist=?',actor.id).expires
            // Bound a roster by the invitations the actor can actually see.
            // A pending guest must not learn another seat's expiry.
            if(c.type==='bands')for(const band of response.bands){
              if(band.expires!=null)until=Math.min(until,band.expires)
              for(const seat of band.members??[])if(seat.expires!=null)until=Math.min(until,seat.expires)
            }
            return {...response,validFor:Math.max(0,Math.min(viewLimit,until-now()))}
          }
          return response
        })
      })
    } catch(e){return {status:e instanceof Rejected?e.status:503}}
  }
  return {issue,handle}
}
