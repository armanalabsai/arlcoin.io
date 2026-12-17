# ARL's agent check on Incentiv, paid with x402

A seller for [Incentiv](https://incentiv.net) Mainnet (`eip155:24101`): the same agent check ARL
sells on Base at `arlcoin.io/api/x402`, offered for USDC through Incentiv's x402 facilitator
(`https://x402.incentiv.io`).

Incentiv does not use x402's `exact` scheme. A buyer pays with a plain transaction
(`incentiv-eoa-tx`) or a smart-account operation (`incentiv-userop`), so the seller offers both.

| File             | What it is                                                              |
| ---------------- | ----------------------------------------------------------------------- |
| `seller.mjs`     | The Hono app: a 402 offer with both schemes, then the agent's record    |
| `seller.test.mjs` | The offer checked: network, both schemes, USDC contract, amount, payTo  |

```sh
npm install --ignore-scripts
node --test
```

## Status

A sandbox, not a deployed service. It lives outside the workspace on purpose, so the Incentiv
package is not a dependency of anything that is deployed.

- The 402 offer is tested against a stub facilitator and against Incentiv's live `/supported`.
- No payment has been settled yet. The receiving address on Incentiv Mainnet is not set.
- Listing in Incentiv's discovery needs a signature by the key of the receiving address and a
  document at `/.well-known/x402-incentiv`. Neither is done here.

The price of a paid verification follows the tariff in `packages/x402-seller/src/tariff.ts`.
