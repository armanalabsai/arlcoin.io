-- The fee transaction that paid for a request (packages/mcp/src/queue.ts); each one pays once.
ALTER TABLE requests ADD COLUMN payment_tx TEXT CHECK (payment_tx IS NULL OR (payment_tx GLOB '0x[0-9a-f]*' AND length(payment_tx) = 66));
CREATE UNIQUE INDEX IF NOT EXISTS requests_payment_tx_idx ON requests (payment_tx) WHERE payment_tx IS NOT NULL;
