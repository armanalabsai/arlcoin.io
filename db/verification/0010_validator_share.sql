-- What each paid check brought in (packages/mcp/src/paidChecks.ts), for the validators' 5% share
-- of fee income (packages/mcp/src/validatorRewards.ts): the token and its value in USDC base units.
ALTER TABLE paid_checks ADD COLUMN token TEXT CHECK (token IS NULL OR token IN ('USDC', 'ARL'));
ALTER TABLE paid_checks ADD COLUMN value_usdc INTEGER NOT NULL DEFAULT 0 CHECK (value_usdc >= 0);
CREATE INDEX IF NOT EXISTS paid_checks_paid_at_idx ON paid_checks (paid_at);
CREATE INDEX IF NOT EXISTS signatures_posted_at_idx ON signatures (posted_at);
