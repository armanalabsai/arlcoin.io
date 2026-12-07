-- The open-queue list (packages/mcp/src/queue.ts listOpen) sorts by created_at and takes the
-- newest 50. Without this index every validator poll reads and sorts the whole requests table.
CREATE INDEX IF NOT EXISTS requests_created_at_idx ON requests (created_at);
