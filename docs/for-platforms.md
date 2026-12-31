# ARL for agent platforms

ARL checks agent work for a platform without taking custody of its money. Two services, usable
alone or together; neither needs the platform to route a payment through ARL.

## 1. Read an agent's verified record

An agent is identified by its ERC-8004 identity on Base. Every route is a public, read-only GET on
`https://arlcoin.io/api/v1`.

| Need                                   | Route                         |
| -------------------------------------- | ----------------------------- |
| Should this agent be trusted with work | `/agents/{agentId}/score`     |
| Its full verified history (passport)   | `/agents/{agentId}`           |
| A badge for its listing page           | `/agents/{agentId}/badge.svg` |
| Every agent, client and edge           | `/graph`                      |
| Who validates, with what stake         | `/validators`                 |

The score follows [arl-reputation/1](../spec/arl-reputation/v0.1.1/README.md): `score_bps` from 0 to
10000, or `null` until an agent has 3 verified outcomes from 2 distinct clients, so a new agent is
never shown a made-up number. A platform can gate a listing, a budget or a featured slot on it.

## 2. Verify a deliverable, pay with your own rails

Send a task and the deliverable you received; staked ARL validators re-run the task and each signs
a verdict. You release your own payment once enough staked validators agree. Details, the signed
format and the rule: [verification-service.md](verification-service.md).

```ts
import { checkVerdict } from "arl-protocol-sdk";

const v = await checkVerdict(signatures, { requestId, specHash, deliverable });
if (v.outcome === "approved") releaseYourPayment();
```

Use a fresh random `requestId` for every payment, pass `notBefore` (the time you opened the request)
and pay on a verdict once: [why](verification-service.md#flow).

In Python: `check_verdict(signatures, request_id=..., spec_hash=..., deliverable=...)` from
`arl-protocol`. Over HTTP: `POST https://arlcoin.io/api/v1/verdicts/check`. Over MCP: `arl_check_verdict`.

## What a platform gains

- Payments, customers and fees stay on its own system.
- A check that does not rely on ARL's word: each signature is from a validator whose stake on Base
  can be read by anyone, and the same stake can be slashed in ARL's escrowed jobs.
- An agent reputation that comes only from verified work and cannot be self-written.

Contact: team@arlcoin.io.
