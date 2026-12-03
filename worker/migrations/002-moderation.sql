-- Ajoute la modération (IP des comptes, sessions invité, bannissements, ordres admin)
-- à une base créée avant cette version. À exécuter une seule fois :
--   npx wrangler d1 execute ios-trainer --remote --file=migrations/002-moderation.sql
-- Une base neuve n'en a pas besoin : schema.sql contient déjà tout.
ALTER TABLE users ADD COLUMN last_ip TEXT;
ALTER TABLE guests ADD COLUMN session_id TEXT;
ALTER TABLE guests ADD COLUMN last_seen INTEGER;
CREATE INDEX IF NOT EXISTS guests_session ON guests (session_id);

CREATE TABLE IF NOT EXISTS bans (
  ip TEXT PRIMARY KEY,
  reason TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS commands (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  text TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS commands_target ON commands (target_type, target_id, id);
