-- arlcoin.io log index, Cloudflare D1 database `arl-index`. The Agent API's stored log scans
-- (packages/mcp/src/cachedLogs.ts keys and values), kept across data centres and restarts so a
-- cold location starts from the last scan instead of the chain. Public chain data only.
CREATE TABLE IF NOT EXISTS log_cache (
  key TEXT PRIMARY KEY CHECK (length(key) <= 512),
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
