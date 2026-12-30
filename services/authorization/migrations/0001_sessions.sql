-- Store only hashes of browser and device capabilities. Payloads are sealed by the Worker.
CREATE TABLE IF NOT EXISTS sessions (
    device    TEXT PRIMARY KEY NOT NULL,
    provider  TEXT NOT NULL CHECK (provider IN ('google', 'huggingface')),
    origin    TEXT NOT NULL,
    stage     TEXT NOT NULL CHECK (stage IN ('new', 'pending', 'exchanging', 'live', 'denied')),
    pairing   TEXT UNIQUE,
    state     TEXT UNIQUE,
    browser   TEXT,
    envelope  TEXT,
    expires   INTEGER NOT NULL,
    attempts  INTEGER NOT NULL DEFAULT 0,
    revision  INTEGER NOT NULL DEFAULT 0,
    lease     INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);
