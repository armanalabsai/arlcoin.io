-- The ERC-8004 id of the agent a request names, when the platform names one (packages/mcp/src/queue.ts).
ALTER TABLE requests ADD COLUMN agent_id TEXT CHECK (agent_id IS NULL OR (agent_id GLOB '[0-9]*' AND length(agent_id) <= 78));
CREATE INDEX IF NOT EXISTS requests_agent_id_idx ON requests (agent_id, created_at) WHERE agent_id IS NOT NULL;
