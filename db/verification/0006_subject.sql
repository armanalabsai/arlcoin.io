-- The account on another platform of the agent a request names, when it has no ERC-8004 id
-- (packages/mcp/src/queue.ts): a Virtuals ACP wallet, a Fetch.ai agent address, ...
ALTER TABLE requests ADD COLUMN subject_platform TEXT CHECK (subject_platform IS NULL OR length(subject_platform) <= 32);
ALTER TABLE requests ADD COLUMN subject_account TEXT CHECK (subject_account IS NULL OR length(subject_account) <= 128);
CREATE INDEX IF NOT EXISTS requests_subject_idx ON requests (subject_platform, subject_account, created_at) WHERE subject_platform IS NOT NULL;
