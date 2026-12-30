-- Drawing proofs: the SHA-256 digest of a file, when it was first recorded and the name the
-- sender wrote (packages/mcp/src/drawings.ts). The file itself is never stored. `source` is a
-- short digest of the caller's address, kept only for the daily limit.
CREATE TABLE drawings (
  digest TEXT PRIMARY KEY CHECK (digest GLOB '0x[0-9a-f]*' AND length(digest) = 66),
  label TEXT NOT NULL CHECK (length(label) <= 80),
  recorded_at INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (length(source) <= 32)
);
CREATE INDEX drawings_source ON drawings (source, recorded_at);
