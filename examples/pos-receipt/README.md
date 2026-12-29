# Verified in-store receipts

Payment terminals in shops are starting to take stablecoins: Android POS terminals can accept
USDC on Base at the counter. Every such payment leaves two records, the receipt the terminal
prints and the transfer on Base. This example checks that they agree, so a receipt can be
trusted by someone who was not in the shop.

Who needs that:

- a company that reimburses expenses only for purchases that really happened,
- a loyalty or cashback program that pays rewards only for real, settled sales,
- the owner of an AI agent that buys in the physical world, who wants proof of each purchase.

For each receipt, ARL validators check:

| Check     | Rejects                                                                                         |
| --------- | ----------------------------------------------------------------------------------------------- |
| Signature | a receipt not signed (EIP-191) by the key the registry lists for that terminal, or changed after signing |
| Payment   | a transaction that failed, or that did not move exactly that much USDC to the terminal's merchant wallet |
| Time      | a receipt time more than ten minutes away from the block that settled the payment              |
| Reuse     | a second receipt backed by a transaction that already backs another                            |
| Payer     | a payment that came from the merchant's own wallet or from the terminal's key                  |

The terminal signs the canonical JSON of
`{amount, asset, chain_id, merchant, receipt_id, terminal_id, ts, tx_hash}` with its own key.

## Run it

```sh
node fetch-transactions.mjs demo/receipts.json demo/transactions.json   # reads Base, optional
node check.mjs demo/registry.json demo/receipts.json demo/transactions.json result.json
node --test check.test.mjs
```

`demo/` holds three receipts from a demo terminal, signed with a public test key that must
never hold value. Each one points at a real USDC payment on Base Mainnet (0.01 USDC to the ARL
Treasury Safe), and `demo/transactions.json` is what Base returned for those transactions, so
the check runs offline and gives the same result on every machine. The check reads the payment
from that file and nowhere else, so the file is part of the evidence: the party that relies on
the result writes it with `fetch-transactions.mjs` from a Base RPC it trusts, and never takes it
from the party whose receipts are being checked. The result carries the file's SHA-256. It exits 0 when every
receipt checks out, 1 when one does not and 2 on malformed input.

The tests cover the demo receipts, an amount changed after signing, a payment to another wallet,
a reused transaction, a failed and a missing transaction, a receipt time far from the block and
a malformed registry. Signature recovery is shared with `examples/partners/fizzl-guard`.
