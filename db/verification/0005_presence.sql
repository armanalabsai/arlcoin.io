-- Which validators are running now: the time of each validator's last signed "online" note
-- (packages/mcp/src/presence.ts). One row per validator and evaluator, overwritten on every note.
CREATE TABLE presence (
  evaluator TEXT NOT NULL CHECK (length(evaluator) = 42),
  validator TEXT NOT NULL CHECK (length(validator) = 42),
  seen_at INTEGER NOT NULL,
  PRIMARY KEY (evaluator, validator)
);
CREATE INDEX presence_seen_at ON presence (seen_at);
