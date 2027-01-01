import {randomUUID} from 'node:crypto'

// Private roster and shared session status only. No role is consulted for
// media, tracks, posting, account recovery or moderation. Run all commands
// inside createRoom's authenticated write transaction.
export function createBands({db,one,all,write,check,fields,blocked,checkPosting,now}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS bands(
      id TEXT PRIMARY KEY, owner TEXT NOT NULL UNIQUE REFERENCES artists(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL DEFAULT 1, phase TEXT NOT NULL DEFAULT 'Planning',
      offer TEXT REFERENCES artists(id) ON DELETE SET NULL
    );
    CREATE TABLE IF NOT EXISTS band_seats(
      band TEXT NOT NULL REFERENCES bands(id) ON DELETE CASCADE,
      artist TEXT NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN('viewer','editor')), expires INTEGER,
      PRIMARY KEY(band,artist)
    );
    CREATE INDEX IF NOT EXISTS band_artist ON band_seats(artist);
    CREATE TRIGGER IF NOT EXISTS remove_seat AFTER DELETE ON band_seats BEGIN
      UPDATE bands SET revision=revision+1,offer=CASE WHEN offer=OLD.artist THEN NULL ELSE offer END WHERE id=OLD.band;
    END;
  `)
  const seats=band=>all('SELECT s.artist,a.handle,s.role,s.expires FROM band_seats s JOIN artists a ON a.id=s.artist WHERE band=?',band)
  const remove=(band,artist)=>write('DELETE FROM band_seats WHERE band=? AND artist=?',band,artist)
  function block(actor,peer) {
    // A pending invitation must never cause an active member to lose access.
    for(const band of all('SELECT id,owner FROM bands')) {
      const people=seats(band.id)
      const a=people.find(p=>p.artist===actor), b=people.find(p=>p.artist===peer)
      if(actor===band.owner && b) remove(band.id,peer)
      else if(peer===band.owner && a) remove(band.id,actor)
      else if(a && b) remove(band.id,b.expires!==null?peer:actor)
    }
  }

  function list(id) {
    const bands=all(`SELECT b.id,b.owner,a.handle,b.phase,b.revision,b.offer,s.role,s.expires FROM bands b
      JOIN artists a ON a.id=b.owner LEFT JOIN band_seats s ON s.band=b.id AND s.artist=?
      WHERE b.owner=? OR s.artist IS NOT NULL ORDER BY a.handle`,id,id)
    return bands.map(({owner,id:band,revision,handle,phase,role,expires,offer})=>{
      const base={band,revision,handle,role:owner===id?'owner':role}
      if(expires!==null) return {...base,expires}
      return {...base,phase,offer:owner===id||offer===id?offer:null,
        members:seats(band).filter(p=>p.expires===null || owner===id)}
    })
  }

  function command(id,c) {
    write('DELETE FROM band_seats WHERE expires<=?',now())
    const owns=artist=>one('SELECT 1 FROM bands WHERE owner=?',artist)
    if(c.action==='list' || c.action==='create') {
      fields(c,'type action')
      if(c.action==='create') {
        checkPosting()
        check(!owns(id),409)
        write('INSERT INTO bands(id,owner) VALUES(?,?)',randomUUID(),id)
      }
      return {bands:list(id)}
    }
    const action=c.action
    const extra=action==='invite'?' handle role':action==='phase'?' phase':
      ['remove','offer'].includes(action)?' artist':''
    fields(c,'type action band revision'+extra)
    check(typeof c.band==='string' && c.band.length===36 && Number.isSafeInteger(c.revision))
    const current=one('SELECT owner,revision,offer FROM bands WHERE id=?',c.band)
    const people=seats(c.band)
    const seat=people.find(s=>s.artist===id)
    const owner=current?.owner===id
    check(current && (owner || seat),404)
    check(c.revision===current.revision,409)
    const bump=()=>write('UPDATE bands SET revision=revision+1 WHERE id=?',c.band)
    if(action==='leave') {
      check(!owner,403)
      remove(c.band,id)
    } else if(action==='join') {
      check(seat && seat.expires!==null,403)
      write('UPDATE band_seats SET expires=NULL WHERE artist=? AND band=?',id,c.band)
      bump()
    } else if(action==='phase') {
      check(owner || seat?.expires===null && seat.role==='editor',403)
      check(['Planning','Rehearsing','Recording','Mixing'].includes(c.phase))
      write('UPDATE bands SET phase=?,revision=revision+1 WHERE id=?',c.phase,c.band)
    } else if(action==='take') {
      check(current.offer===id && seat?.expires===null,403)
      check(!owns(id),409)
      // New owner explicitly opts in. Old invitations do not carry over.
      write('DELETE FROM band_seats WHERE band=? AND (artist=? OR expires IS NOT NULL)',c.band,id)
      write('UPDATE bands SET owner=?,offer=NULL,revision=revision+1 WHERE id=?',id,c.band)
      write("INSERT INTO band_seats VALUES(?,?,'editor',NULL)",c.band,current.owner)
    } else {
      check(owner,403)
      if(action==='invite') {
        checkPosting()
        check(typeof c.handle==='string' && /^[a-z][a-z0-9_]{2,23}$/.test(c.handle) && ['viewer','editor'].includes(c.role))
        const target=one('SELECT id FROM artists WHERE handle=?',c.handle)?.id
        check(target && target!==id && !blocked(id,target) && !people.some(p=>blocked(p.artist,target)),404)
        check(people.length<7 && !people.some(p=>p.artist===target),409)
        write('INSERT INTO band_seats VALUES(?,?,?,?)',c.band,target,c.role,now()+86400000)
        bump()
      } else if(action==='remove' || action==='offer') {
        const member=people.find(p=>p.artist===c.artist)
        check(member,404)
        if(action==='remove') remove(c.band,member.artist)
        else {
          check(member.expires===null && !owns(member.artist),409)
          write('UPDATE bands SET offer=?,revision=revision+1 WHERE id=?',member.artist,c.band)
        }
      } else if(action==='cancel') {
        write('UPDATE bands SET offer=NULL,revision=revision+1 WHERE id=?',c.band)
      } else {
        check(action==='dissolve')
        write('DELETE FROM bands WHERE id=?',c.band)
      }
    }
    return {bands:list(id)}
  }
  function memberships(id) {
    return all(`SELECT id AS band,'owner' AS role,NULL AS expires FROM bands WHERE owner=?
      UNION ALL SELECT band,role,expires FROM band_seats WHERE artist=? AND (expires IS NULL OR expires>?)`,id,id,now())
  }
  function recovered(id) {
    // Keep accepted membership and invitations. Retire approvals from
    // the previous session and force any open roster to refresh before use.
    write(`UPDATE bands SET revision=revision+1,
      offer=CASE WHEN owner=? OR offer=? THEN NULL ELSE offer END
      WHERE owner=? OR id IN (SELECT band FROM band_seats WHERE artist=?)`,id,id,id,id)
  }
  return {command,block,memberships,recovered}
}
