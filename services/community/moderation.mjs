// Local moderation store. No listener or credentials. The host supplies a private
// SQLite connection and synchronous, trusted session and release lookups.
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value)
const reasons = new Set(['spam', 'harassment', 'rights', 'misleading', 'other'])
const unavailable = () => ({ status: 503 })
const statusOnly = status => ({ status })
export const limits = Object.freeze({ reports: 500, daily: 1000, reviewReserve: 50, perReporter: 5, page: 20 })

function matches(command, fields) {
  return Object.keys(command).length === fields.length && fields.every(name => Object.hasOwn(command, name))
}

// Removal settles every pending report for one subject. Never let a reporter
// decide a second case about the same subject, even after an earlier dismissal.
export function reviewAccess(db, independent = () => true) {
  const prior = db.prepare('SELECT 1 FROM moderation_cases WHERE reporter=? AND release=?')
  return (actor, release) => !prior.get(actor, release) && independent(actor, release)
}

export function createModeration({ enabled, db, verifySession, hasRelease, independent, now = Date.now } = {}) {
  if (enabled !== true || !db || typeof verifySession !== 'function' || typeof hasRelease !== 'function')
    return { handle: unavailable, mayList: () => false }

  db.exec(`
    CREATE TABLE IF NOT EXISTS moderation_cases (
      id INTEGER PRIMARY KEY,
      release TEXT NOT NULL, reporter TEXT NOT NULL, reason TEXT NOT NULL,
      opened_day INTEGER NOT NULL,
      decision TEXT CHECK (decision IN ('remove', 'dismiss')),
      reviewer TEXT,
      UNIQUE (reporter, release)
    );
    CREATE INDEX IF NOT EXISTS moderation_by_release ON moderation_cases(release,decision);
    CREATE INDEX IF NOT EXISTS moderation_by_reporter ON moderation_cases(reporter,opened_day);
    CREATE TABLE IF NOT EXISTS moderation_budget (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      day INTEGER NOT NULL, requests INTEGER NOT NULL
    );
    INSERT OR IGNORE INTO moderation_budget VALUES (1, 0, 0);
  `)
  const mayReview = reviewAccess(db, independent)
  const hidden = db.prepare("SELECT 1 FROM moderation_cases WHERE release=? AND decision='remove' LIMIT 1")
  function mayList(id) {
    try { return validId(id) && hasRelease(id) === true && !hidden.get(id) }
    catch { return false }
  }

  function execute(actor, command, day) {
    const quota = db.prepare('SELECT day, requests FROM moderation_budget WHERE singleton=1').get()
    const ceiling = actor.role === 'moderator' && ['queue', 'review'].includes(command.type)
      ? limits.daily : limits.daily - limits.reviewReserve
    if (day < quota.day || (day === quota.day && quota.requests >= ceiling)) return statusOnly(429)
    db.prepare('UPDATE moderation_budget SET day=?, requests=? WHERE singleton=1')
      .run(day, day === quota.day ? quota.requests + 1 : 1)

    if (command.type === 'report') {
      const { release, reason } = command
      if (!matches(command, ['type', 'release', 'reason']) || !validId(release) || !reasons.has(reason)) return statusOnly(400)
      if (!mayList(release)) return statusOnly(404)
      const existing = db.prepare('SELECT id FROM moderation_cases WHERE reporter=? AND release=?').get(actor.id, release)
      if (existing) return { status: 200, id: existing.id }
      const count = db.prepare('SELECT COUNT(*) AS n FROM moderation_cases WHERE reporter=? AND opened_day=?').get(actor.id, day)
      if (count.n >= limits.perReporter) return statusOnly(429)
      if (db.prepare('SELECT COUNT(*) AS n FROM moderation_cases').get().n >= limits.reports) return statusOnly(507)
      const row = db.prepare('INSERT INTO moderation_cases (release,reporter,reason,opened_day) VALUES (?,?,?,?)')
        .run(release, actor.id, reason, day)
      return { status: 201, id: row.lastInsertRowid }
    }

    if (actor.role !== 'moderator') return statusOnly(403)
    if (command.type === 'queue') {
      if (!matches(command, ['type', 'after']) || !Number.isSafeInteger(command.after) || command.after < 0)
        return statusOnly(400)
      // Filter before pagination so a page of conflicts cannot hide later work.
      const rows = []
      const candidates = db.prepare('SELECT id,release,reason FROM moderation_cases WHERE decision IS NULL AND id>? ORDER BY id LIMIT ?')
      for (const row of candidates.iterate(command.after, limits.reports)) {
        if (!mayReview(actor.id, row.release)) continue
        rows.push(row)
        if (rows.length === limits.page) break
      }
      return { status: 200, rows }
    }
    if (command.type !== 'review' || !matches(command, ['type', 'id', 'decision']) ||
        !Number.isSafeInteger(command.id) || !['remove', 'dismiss'].includes(command.decision)) return statusOnly(400)
    const item = db.prepare('SELECT release,decision FROM moderation_cases WHERE id=?').get(command.id)
    if (!item) return statusOnly(404)
    if (!mayReview(actor.id, item.release)) return statusOnly(403)
    if (item.decision) return statusOnly(item.decision === command.decision ? 200 : 409)
    db.prepare('UPDATE moderation_cases SET reviewer=?,decision=? WHERE id=?').run(actor.id, command.decision, command.id)
    if (command.decision === 'remove')
      db.prepare("UPDATE moderation_cases SET reviewer=?,decision='remove' WHERE release=? AND decision IS NULL")
        .run(actor.id, item.release)
    return { status: 200 }
  }

  function handle(session, command) {
    if (!session || typeof session !== 'string' || session.length > 512) return statusOnly(401)
    if (!command || typeof command !== 'object' || Array.isArray(command)) return statusOnly(400)
    try {
      const actor = verifySession(session)
      if (!actor || !validId(actor.id) || !['member', 'moderator'].includes(actor.role)) return statusOnly(401)
      const day = Math.floor(now() / 86400000)
      if (!Number.isSafeInteger(day) || day < 0) return unavailable()
      // Room commands already hold the session + visibility write lock.
      // A standalone moderation store still owns its whole transaction.
      if (db.isTransaction) return execute(actor,command,day)
      db.exec('BEGIN IMMEDIATE')
      try {
        const result = execute(actor, command, day)
        db.exec('COMMIT')
        return result
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    } catch { return unavailable() }
  }
  return { handle, mayList }
}
