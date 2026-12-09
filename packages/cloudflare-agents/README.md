# @arl/cloudflare-agents

Check an x402 seller's verified ARL record before your Cloudflare agent pays it.

The Cloudflare Agents SDK pays x402 sellers through `withX402Client`, and asks a
`confirmationCallback` before each payment. `arlPaymentGuard()` is that callback. It looks the
seller (`payTo`) up on ARL Protocol, where staked validators re-ran the seller's past work on Base
and signed public proofs, and approves the payment only when the seller's verified score is high
enough. A seller with no ARL record can still be paid up to a small amount you set.

```ts
import { withX402Client } from "agents/x402";
import { arlPaymentGuard } from "@arl/cloudflare-agents";

const paid = withX402Client(mcpClient, {
  account,
  network: "eip155:8453",
  confirmationCallback: arlPaymentGuard({
    minScoreBps: 8000, // pay sellers whose verified jobs pass at least 80% of the time
    maxUnknownAmount: 10_000n, // 0.01 USDC to sellers with no ARL record yet
    onDecision: (d) => console.log(d.approve, d.reason, d.proof),
  }),
});
```

Every decision carries `proof`: the seller's public ARL record, which anyone can open.

- Read-only: no key, no transaction. It calls the public Agent API at `https://arlcoin.io/api/v1`.
- Every offered payment requirement must pass, since the client may pick any of them.
- Sellers off Base have no ARL record and fall under the small-amount limit.

Checked against `agents` 0.35.1 (`X402ClientConfig["confirmationCallback"]`) and live against
Base Mainnet.
