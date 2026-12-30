// Operator-only, single-authority move. The destination stays unavailable
// to the room service until the same transaction retires the source.
import {randomUUID} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {closeSync,lstatSync,openSync} from 'node:fs'
import {dirname,isAbsolute} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createRoom} from './room.mjs'

const copy=[
  'artists','tracks','link_terms','showcase','entries','entry_reviews','banned',
  'edges','marks','comments','reply_receipts','seen_replies','budget',
  'moderation_cases','moderation_budget','appeals','bands','band_seats',
]
const expected=[...copy,'room_host','sessions','invites','submission_intents'].sort()

function check(ok) {
  if(!ok) throw Error('Choose an active, current room and a new private SQLite file on the same local volume.')
}
function privateFolder(file){
  check(typeof file==='string' && isAbsolute(file) && file.endsWith('.sqlite'))
  const dir=lstatSync(dirname(file))
  check(dir.isDirectory() && dir.uid===process.getuid?.() && !(dir.mode&0o077))
  return dir.dev
}
function validate(db,name){
  const tables=db.prepare("SELECT name FROM "+name+".sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*' ORDER BY name").all()
  check(tables.length===expected.length && tables.every(({name},i)=>name===expected[i]))
  check(db.prepare('PRAGMA '+name+'.journal_mode').get().journal_mode==='delete')
  check(db.prepare('PRAGMA '+name+'.integrity_check').get().integrity_check==='ok')
  check(!db.prepare('PRAGMA '+name+'.foreign_key_check').get())
}

export function handoff(source,target){
  const volume=privateFolder(source)
  const file=lstatSync(source)
  check(file.isFile() && file.nlink===1 && file.uid===process.getuid?.() && file.size>0 &&
    file.size<=4096*4096 && volume===file.dev && privateFolder(target)===volume)
  const db=new DatabaseSync(source)
  try{
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL; PRAGMA fullfsync=ON')
    validate(db,'main')
    const active=()=>db.prepare('SELECT active FROM main.room_host WHERE slot=1').get()?.active===1
    check(active())
    // Exclusive creation protects existing rooms. Never delete a file after
    // an ambiguous I/O error. SQLite may still need its journal for recovery.
    closeSync(openSync(target,'wx',0o600))
    // Build the disabled schema in memory. A stop during preparation must
    // never leave a valid, active destination alongside the source.
    const next=new DatabaseSync(':memory:')
    try{
      createRoom({enabled:true,db:next})
      next.exec('UPDATE room_host SET active=0')
      next.prepare('VACUUM INTO ?').run(target)
    }finally{next.close()}
    db.prepare('ATTACH DATABASE ? AS next').run(target)
    db.exec('PRAGMA next.synchronous=FULL; PRAGMA next.max_page_count=4096')
    db.exec('BEGIN IMMEDIATE')
    try {
      // SQLite coordinates these two on-disk rollback journals. Reject WAL
      // and other modes where the files could commit independently.
      validate(db,'main')
      validate(db,'next')
      check(active() && db.prepare('SELECT active FROM next.room_host WHERE slot=1').get()?.active===0)
      db.exec('DELETE FROM next.moderation_budget')
      for(const table of copy){
        // Keep reply chronology and high water marks after deleted rows.
        const columns=table==='comments'?'(rowid,id,author,track,body)':''
        const columnsFrom=table==='comments'?'rowid,*':'*'
        const accepted=table==='band_seats'?' WHERE expires IS NULL':''
        db.exec('INSERT INTO next.'+table+columns+' SELECT '+columnsFrom+' FROM main.'+table+accepted+' ORDER BY rowid')
      }
      // A curator must fetch the migrated state before making a decision.
      // Keep review history and selections, retire pre-move action receipts.
      const renew=db.prepare('UPDATE next.entry_reviews SET receipt=? WHERE track=?')
      for(const {track} of db.prepare('SELECT track FROM next.entry_reviews').all())
        renew.run(randomUUID(),track)
      db.exec(`
        DELETE FROM next.sqlite_sequence WHERE name='tracks';
        INSERT INTO next.sqlite_sequence SELECT * FROM main.sqlite_sequence WHERE name='tracks';
        UPDATE next.bands SET offer=NULL, revision=revision+1;
        DELETE FROM main.sessions;
        DELETE FROM main.invites;
        UPDATE main.room_host SET active=0;
        UPDATE next.room_host SET active=1;
      `)
      validate(db,'next')
      db.exec('COMMIT')
    }catch(error){
      if(db.isTransaction)db.exec('ROLLBACK')
      throw error
    }
  } finally {db.close()}
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url){
  process.umask(0o077)
  try{
    check(process.argv.length===5 && process.argv[2]==='--move-private-room')
    handoff(process.argv[3],process.argv[4])
    console.log('Room moved. Start the new local host. Each member must sign in again.')
  }catch{
    console.error('Room move not confirmed. Inspect both paths with status.mjs before retrying. Keep the databases and any recovery journals together.')
    process.exitCode=1
  }
}
