-- Paid record checks (packages/mcp/src/paidChecks.ts): each fee transaction pays for one check.
CREATE TABLE IF NOT EXISTS paid_checks (
  payment_tx TEXT PRIMARY KEY CHECK (payment_tx GLOB '0x[0-9a-f]*' AND length(payment_tx) = 66),
  kind TEXT NOT NULL CHECK (kind IN ('order-proof', 'handover')),
  records INTEGER NOT NULL CHECK (records > 0),
  paid_at INTEGER NOT NULL
);
-- Accounts that check with a key (x-arl-key): stored as SHA-256 of the key, never the key itself.
CREATE TABLE IF NOT EXISTS check_accounts (
  key_hash TEXT PRIMARY KEY CHECK (length(key_hash) = 64),
  name TEXT NOT NULL CHECK (length(name) <= 80),
  plan TEXT NOT NULL DEFAULT 'pay' CHECK (plan IN ('pay', 'invoice')),
  free_until INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
-- Records each account checked per calendar month (UTC), and how many of them are billable.
CREATE TABLE IF NOT EXISTS check_usage (
  key_hash TEXT NOT NULL REFERENCES check_accounts (key_hash),
  month TEXT NOT NULL CHECK (length(month) = 7),
  records INTEGER NOT NULL DEFAULT 0,
  billable INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (key_hash, month)
);
