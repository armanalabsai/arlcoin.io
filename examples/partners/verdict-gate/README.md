# Release an outside escrow on ARL's verdict

For escrows and marketplaces that keep their own contract (for example
[Liquid Logic X](https://liquidlogicx.com)'s LLX Escrow): before paying out for agent-delivered
work, ask whether ARL's staked validators approved it and whether that decision is final.

```sh
node gate.mjs https://base-rpc.publicnode.com ARL 1
```

```json
{
  "decision": "release",
  "reason": "approved by 2 validators, final, provider paid",
  "token": "ARL",
  "jobId": "1"
}
```

`gate.mjs` has no dependencies and does not call ARL's API. It reads two views on Base with
`eth_call`: the escrow's `getJob(jobId)` and the evaluator's `getVerdict(jobId)`.

| Decision  | When                                                                         | Exit |
| --------- | ---------------------------------------------------------------------------- | ---- |
| `release` | The validators approved, the challenge window passed, ARL paid the provider  | 0    |
| `refund`  | The work was rejected, the job expired, or the decision failed               | 1    |
| `wait`    | Not decided yet: voting, challenge window open, or a dispute with the arbiter | 2    |
| `hold`    | Decided, but for a different deliverable hash than the one you passed        | 3    |

One rule to keep: the phase `Finalized` alone does not mean approved. A rejected job also becomes
`Finalized` once its challenge window has passed. The gate releases only when the phase is
`Finalized` **and** the escrow job is `Completed`, which is the state ARL reaches after paying the
provider. Pass the deliverable hash you expect as a fourth argument to bind the release to one
specific piece of work.

Use it in shadow mode first: log the decision next to your own release logic for a few jobs, and
switch it on once the two agree. The same decision is available over HTTP at
`https://arlcoin.io/api/v1/jobs/ARL/{jobId}` (`status` and `verdict`), and a finalized job's
receipt at `/receipt`.

```sh
node --test gate.test.mjs
```
