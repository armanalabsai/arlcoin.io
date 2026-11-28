-- arlcoin.io verification request queue, Cloudflare D1 database `arl-verification`. Only queue data
-- lives here: requests a platform opened and the signed verdicts validators posted for them
-- (packages/mcp/src/queue.ts). No personal data, no money.
CREATE TABLE IF NOT EXISTS requests (
  request_id TEXT PRIMARY KEY CHECK (request_id GLOB '0x[0-9a-f]*' AND length(request_id) = 66),
  spec TEXT NOT NULL CHECK (length(spec) <= 32768),
  deliverable TEXT NOT NULL CHECK (deliverable GLOB '0x[0-9a-f]*' AND length(deliverable) = 66),
  token TEXT NOT NULL CHECK (token IN ('ARL', 'USDC')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS requests_expires_at_idx ON requests (expires_at);
CREATE TABLE IF NOT EXISTS signatures (
  request_id TEXT NOT NULL REFERENCES requests (request_id),
  signer TEXT NOT NULL CHECK (signer GLOB '0x[0-9a-f]*' AND length(signer) = 42),
  verdict TEXT NOT NULL CHECK (length(verdict) <= 4096),
  posted_at INTEGER NOT NULL,
  PRIMARY KEY (request_id, signer)
);
