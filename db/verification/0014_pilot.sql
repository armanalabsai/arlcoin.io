-- Customers of the record checks (packages/mcp/src/pilot.ts): who a key belongs to, how many
-- records the customer may check in a month, and what each check found. No order content and no
-- personal data is stored here: a check is kept as counts, hashes and amounts per currency.
CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 2 AND 40 AND id NOT GLOB '*[^a-z0-9-]*'),
  name TEXT NOT NULL CHECK (length(name) <= 80),
  -- Records the customer may check in one calendar month (UTC); NULL for no limit.
  monthly_quota INTEGER CHECK (monthly_quota IS NULL OR monthly_quota > 0),
  created_at INTEGER NOT NULL
);
-- A key belongs to at most one customer; a customer can hold several keys.
ALTER TABLE check_accounts ADD COLUMN customer TEXT REFERENCES customers (id);
-- Unix seconds at which the key was revoked; NULL while it is valid.
ALTER TABLE check_accounts ADD COLUMN revoked_at INTEGER;
CREATE INDEX IF NOT EXISTS check_accounts_customer_idx ON check_accounts (customer);
-- Records each customer checked per calendar month, over all its keys: what the quota counts.
CREATE TABLE IF NOT EXISTS customer_usage (
  customer TEXT NOT NULL REFERENCES customers (id),
  month TEXT NOT NULL CHECK (length(month) = 7),
  records INTEGER NOT NULL DEFAULT 0 CHECK (records >= 0),
  PRIMARY KEY (customer, month)
);
-- One row per check a customer's key made.
CREATE TABLE IF NOT EXISTS check_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer TEXT NOT NULL REFERENCES customers (id),
  at INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('order-proof', 'handover')),
  records INTEGER NOT NULL CHECK (records >= 0),
  -- Records with no finding, and records with at least one.
  clean INTEGER NOT NULL DEFAULT 0,
  flagged INTEGER NOT NULL DEFAULT 0,
  -- Events refused because their signature or content did not pass.
  missing_signatures INTEGER NOT NULL DEFAULT 0,
  -- Returns held: what came back does not match what was sent, or came late.
  suspicious_returns INTEGER NOT NULL DEFAULT 0,
  -- Not-received claims, and how many of them the carrier's signed delivery contradicts.
  not_received_claims INTEGER NOT NULL DEFAULT 0,
  claims_contradicted INTEGER NOT NULL DEFAULT 0,
  -- JSON object, currency -> sum of the order prices (as the customer sent them) of the records
  -- whose refund was held or whose claim was contradicted; '{}' when there is none.
  held_value TEXT NOT NULL DEFAULT '{}' CHECK (length(held_value) <= 1024),
  -- Such records that carried no price, so their value is not in held_value.
  held_without_price INTEGER NOT NULL DEFAULT 0,
  -- SHA-256 of the checked file, as the result names it: ties the row to the customer's own copy.
  records_sha256 TEXT NOT NULL CHECK (length(records_sha256) = 64)
);
CREATE INDEX IF NOT EXISTS check_log_customer_at_idx ON check_log (customer, at);
