// Only used by the opt-in loopback room. Every operation runs inside the
// room's existing BEGIN IMMEDIATE transaction, including eligibility checks.
import {limits, reviewAccess} from './moderation.mjs'

export function appealAccess(db,independent) {
  const access=reviewAccess(db,independent)
  const prior=db.prepare('SELECT 1 FROM moderation_cases WHERE release=? AND reviewer=?')
  return (actor,id)=>access(actor,id) && !prior.get(id,actor)
}

export function createAppeals({db,independent,check,text,fields,now}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS appeals(
      id INTEGER PRIMARY KEY REFERENCES moderation_cases(id),
      release TEXT NOT NULL, owner TEXT NOT NULL REFERENCES artists ON DELETE CASCADE,
      message TEXT NOT NULL, opened_day INTEGER NOT NULL,
      decision TEXT CHECK(decision IN('restore','uphold')),
      reviewer TEXT REFERENCES artists ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS appeal_owner ON appeals(owner);
    CREATE INDEX IF NOT EXISTS appeal_release ON appeals(release);
    CREATE TRIGGER IF NOT EXISTS erase_track_appeals AFTER DELETE ON tracks BEGIN
      DELETE FROM appeals WHERE release=OLD.id;
    END;
    CREATE TRIGGER IF NOT EXISTS erase_comment_appeals AFTER DELETE ON comments BEGIN
      DELETE FROM appeals WHERE release=OLD.id;
    END;
  `)
  const allowed=appealAccess(db,independent)
  // One removal can settle several reports. Present just one action per item
  // and bind it to the current removal so stale requests cannot reverse a later one.
  const removals=`WITH removed AS (
    SELECT MIN(id) AS id,release FROM moderation_cases WHERE decision='remove' GROUP BY release
  )
  SELECT r.id,r.release,coalesce(t.owner,c.author) AS owner,t.title,t.link,c.body,
    a.message,a.decision,
    (SELECT group_concat(DISTINCT reason) FROM moderation_cases m
       WHERE m.release=r.release AND m.decision='remove') AS reasons
  FROM removed r LEFT JOIN tracks t ON t.id=r.release LEFT JOIN comments c ON c.id=r.release
    LEFT JOIN appeals a ON a.id=r.id`
  const statement=db.prepare(removals+' WHERE r.id=?')
  const decisions=db.prepare(removals+' WHERE r.id>? AND a.id IS NOT NULL AND a.decision IS NULL ORDER BY r.id')
  const mine=db.prepare(removals+' WHERE r.id>? AND coalesce(t.owner,c.author)=? ORDER BY r.id LIMIT ?')
  const saved=db.prepare('SELECT owner,message,decision FROM appeals WHERE id=?')
  const add=db.prepare('INSERT INTO appeals(id,release,owner,message,opened_day) VALUES(?,?,?,?,?)')
  const finish=db.prepare('UPDATE appeals SET reviewer=?,decision=? WHERE id=? AND decision IS NULL')
  const restore=db.prepare("UPDATE moderation_cases SET decision='dismiss' WHERE release=? AND decision='remove'")
  const unban=db.prepare('DELETE FROM banned WHERE digest IN (SELECT digest FROM tracks WHERE id=?)')
  return (actor,c)=>{
    if(c.type==='decisions' || c.type==='appealQueue') {
      fields(c,'type after')
      check(Number.isSafeInteger(c.after) && c.after>=0)
      if(c.type==='decisions') {
        const rows=mine.all(c.after,actor.id,limits.page)
        const restored=db.prepare("SELECT COUNT(*) AS n FROM appeals WHERE owner=? AND decision='restore'").get(actor.id).n
        return {rows,restored}
      }
      check(actor.role==='moderator',403)
      const rows=[]
      for(const row of decisions.iterate(c.after)) {
        if(!allowed(actor.id,row.release)) continue
        rows.push(row)
        if(rows.length===limits.page) break
      }
      return {rows}
    }
    check(Number.isSafeInteger(c.id) && c.id>0)
    const row=statement.get(c.id)
    const existing=saved.get(c.id)
    if(c.type==='appeal') {
      fields(c,'type id message')
      check(row?.owner===actor.id,404)
      const message=text(c.message,500)
      if(existing) {
        check(existing.message===message,409)
        return {}
      }
      add.run(c.id,row.release,actor.id,message,Math.floor(now()/86400000))
      return {}
    }
    fields(c,'type id decision')
    check(c.type==='decideAppeal' && ['restore','uphold'].includes(c.decision))
    check(actor.role==='moderator',403)
    check(row && existing && existing.owner===row.owner && !existing.decision,409)
    check(allowed(actor.id,row.release),403)
    check(finish.run(actor.id,c.decision,c.id).changes===1,409)
    if(c.decision==='restore') {
      check(restore.run(row.release).changes>0,409)
      unban.run(row.release)
    }
    return {}
  }
}
