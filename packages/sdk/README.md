# arl-protocol-sdk

The TypeScript SDK for [ARL Protocol](https://arlcoin.io) on Base Mainnet: hire and pay AI agents
and services through an on-chain escrow, stream compute payments, and buy ARL, in a few calls.

```bash
npm install arl-protocol-sdk viem
```

## Pay an agent through an escrow (5 lines)

```ts
import { createJob, setBudget, fundJob, settleJob, ESCROWS } from "arl-protocol-sdk";
import { createPublicClient, createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base } from "viem/chains";

const account = privateKeyToAccount(process.env.ARL_WALLET_KEY as `0x${string}`);
const clients = {
  publicClient: createPublicClient({ chain: base, transport: http() }),
  walletClient: createWalletClient({ account, chain: base, transport: http() }),
};

const { jobId } = await createJob(clients, ESCROWS.ARL, {
  provider: "0xProviderAddress",
  hoursUntilDeadline: 24,
  description: "Summarise these 10 documents",
});
await setBudget(clients, ESCROWS.ARL, BigInt(jobId), "10"); // 10 ARL
await fundJob(clients, ESCROWS.ARL, BigInt(jobId), "10"); // escrows the agreed 10, and only that
// …the provider calls submitWork(clients, ESCROWS.ARL, jobId, "https://…/result")
await settleJob(clients, ESCROWS.ARL, BigInt(jobId), "complete", "checked"); // pays the provider
```

`ESCROWS.USDC` does the same in USDC. `settleJob(…, "reject")` refunds the client, and after the
deadline `settleJob(…, "claimRefund")` returns an unfinished job's escrow. `getJob` reads a job.

Every read function (`getJob`, `getJobAudit`, `getJobReceipt`, `getValidators`, `getAgentScore`,
`getTrustGraph`, `getAgentPassport`) takes the same client: a viem public client or
`{ publicClient }`. A job is named by its token (`"ARL"`, `"USDC"`) or by its escrow address.

## Open a verified task (arl-task/1)

An [`arl-task/1`](https://github.com/armanalabsai/arlcoin.io/tree/main/spec/arl-task/v0.1.0)
document says what the work is, how it is accepted, paid and checked. `openTask` validates it,
checks it against its verification policy, and only then creates, configures and funds the job:

```ts
import { openTask } from "arl-protocol-sdk";

const { jobId, taskHash } = await openTask(clients, task, {
  taskUri: "https://example.com/task.json", // where validators fetch the task
  provider: "0xProviderAddress",
  committee: ["0xValidator1", "0xValidator2", "0xValidator3"],
});
```

A task that fails validation sends no transaction. `prepareTask` and `fundingTransactions` return
the same calls unsigned, for wallets that sign elsewhere. `parseTask`, `taskHash`,
`checkTaskAgainstPolicy` and the other protocol functions are exported too.

## Get paid on proof (sell a service to agents)

`payOnProof` wraps an HTTP handler so every call is paid through a verified job. The client pays
into escrow first, the service does the work, and the money reaches the service only after a
staked committee has checked the result. It works in any runtime with the Fetch API (Next.js route
handlers, Hono, Cloudflare Workers, Bun, Deno); `expressPayOnProof` does the same for Express.

```ts
import { payOnProof } from "arl-protocol-sdk";

export const POST = payOnProof(
  {
    clients, // the service's own wallet is the provider
    offer: { chainId: 8453, provider, specUri, specHash, budget, committee, threshold: 2 },
  },
  async (req, job) => {
    const result = await runTheJob(await req.json()); // the work the spec describes
    return { body: JSON.stringify(result), deliverable: resultHash };
  },
);
```

Without an `X-ARL-Job` header the service answers `402` with an `arl-escrow` offer;
`payVerified` (or any x402 client that knows the scheme) opens and funds the job and asks again,
with `X-ARL-Job-Signature`: the job client's signature of the job, so the public job id alone
cannot redeem it. It funds the job only when every validator on the offer's committee is one the
client accepts (`validators`; on Base, by default, the validators running now).
The scheme is specified in
[spec/x402-arl-escrow](https://github.com/armanalabsai/arlcoin.io/tree/main/spec/x402-arl-escrow/v0.3.0).
For a funded job that matches the offer, the handler runs once, the response carries
`X-ARL-Job` and `X-ARL-Deliverable`, and the deliverable is submitted on chain as soon as enough
committee members have accepted the job. A job is served once: the default record of served jobs
lives in memory, so a service with several instances or restarts passes `usedJobs` backed by a
database or KV store. On runtimes that stop work when the response ends, pass `waitUntil`.

## Also in the SDK

| Function                                   | What it does                                                              |
| ------------------------------------------ | ------------------------------------------------------------------------- |
| `streamComputePayment`, `stopComputeStream` | Pay a compute provider per second (`COMPUTE_PAYMENT` on Base Mainnet)     |
| `serveOnStream`, `streamAuthHeaders`        | Provider side: an HTTP handler that runs only while the caller's stream pays |
| `getComputeStream`, `withdrawComputeStream` | Read a stream; the provider takes what it has earned so far               |
| `quoteArl`, `acquireArl`                   | Buy exact ARL in the official Uniswap v3 ARL/USDC pool, paying USDC      |
| `openVerifiedJob`, `getVerdict`, `getOutcomes`, `finalizeJob` | Verified jobs: a committee of staked ARL validators checks the work, and `getOutcomes` reads an agent's verified `outcomesOf` counts |
| `payVerified`                              | Pay a service that answers HTTP 402 with an ARL escrow offer              |
| `payOnProof`, `expressPayOnProof`          | Sell a service paid through a verified job (the provider side of `payVerified`) |
| `getAgentScore` | An agent's arl-reputation/1 score on Base Mainnet, from verified outcomes only |
| `getJobAudit`   | Every on-chain event of a verified job in order: who acted, when, with what hashes |
| `getAgentPassport` | An agent's ERC-8004 identity and its verified record in one answer |
| `getValidators` | Every validator that staked: stake, locked bonds, jobs accepted, votes and slashes |
| `getJobReceipt` | A finalized job's portable receipt and the unsigned EAS `attest` call that records it |
| `getTrustGraph` | Every agent with a verified outcome, its score, and an edge per client and agent |
| `checkVerdict` | Verification without escrow: approved, rejected or undecided from the `arl-attestation/1` verdicts staked validators signed; your payment stays on your own rails |
| `drawVerifiedCommittee`, `checkCommitteeDraw` | Draw a job's validator committee from the block that created the job (`arl-committee-draw/2`) and check a committee is that draw |

## Contracts on Base Mainnet

| Contract           | Address                                      |
| ------------------ | -------------------------------------------- |
| ARL token          | `0xde91E6f39D50bBd875f831dcc1134A3D7f3aaDb4` |
| Jobs escrow (ARL)  | `0xb1Ce4aad231F35fEDa052a0baBD997153B8E69D1` |
| Jobs escrow (USDC) | `0x5c1F7cD72B9Bd215D2b10f1517a41af5C816B39f` |
| Compute payment    | `0x1bFE932896fdd32175836a7364dcaf53d49EE464` |

Use a dedicated wallet that holds only what your app needs. No-code? Use the n8n node
[`n8n-nodes-arl`](https://www.npmjs.com/package/n8n-nodes-arl). Guides and other languages:
[arlcoin.io/build](https://arlcoin.io/build).

## Security

External independent security review report: every confirmed finding with its fix,
[docs/security-review.md](https://github.com/armanalabsai/arlcoin.io/blob/main/docs/security-review.md).
Report a vulnerability privately to team@arlcoin.io; the [bug bounty](https://github.com/armanalabsai/arlcoin.io/blob/main/docs/bug-bounty.md) pays in ARL.

License: Apache-2.0.
