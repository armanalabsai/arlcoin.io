-- Who runs each validator: the validator's own signed statement of its operator and network
-- (packages/mcp/src/operators.ts). One row per validator, overwritten by a newer statement.
CREATE TABLE operators (
  validator TEXT PRIMARY KEY CHECK (validator GLOB '0x[0-9a-f]*' AND length(validator) = 42),
  operator TEXT NOT NULL CHECK (length(operator) BETWEEN 2 AND 60),
  network TEXT NOT NULL CHECK (length(network) BETWEEN 2 AND 60),
  url TEXT CHECK (url IS NULL OR length(url) <= 200),
  declared_at INTEGER NOT NULL
);
-- The independence report counts each signer's signatures in a window.
CREATE INDEX IF NOT EXISTS signatures_posted_at_idx ON signatures (posted_at);
