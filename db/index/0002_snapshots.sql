-- The Agent API history snapshot (packages/mcp/seed.ts output), published by the operator's
-- machine every ten minutes so the API does not depend on GitHub for it.
CREATE TABLE IF NOT EXISTS snapshots (
  name TEXT PRIMARY KEY CHECK (length(name) <= 64),
  body TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
