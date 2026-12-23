-- Public count of payment checks per seller (packages/mcp/src/x402Count.ts): how many times
-- arl_check_x402_payment was asked about a payTo address each day, and how it answered. No payer
-- address, amount or other detail of the request is kept.
CREATE TABLE x402_checks (
  pay_to TEXT NOT NULL CHECK (length(pay_to) = 42),
  day TEXT NOT NULL CHECK (length(day) = 10),
  allowed INTEGER NOT NULL DEFAULT 0,
  denied INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (pay_to, day)
);
