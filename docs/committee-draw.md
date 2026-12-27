# Committee draw (arl-committee-draw/2)

A verified job's committee can be drawn from every staked validator by a published rule instead of
being picked by the client. The provider checks the draw before it approves the committee, so
neither side chooses the validators. The evaluator contract is unchanged: the drawn committee is
configured and approved exactly like a hand-picked one.

## The rule

- **Seed:** `keccak256(abi.encode("arl-committee-draw/2", chainId, evaluator, jobId, blockHash))`.
  `blockHash` is the hash of the block 25 blocks (five seconds on Base) after the block that
  created the job. The job fixes the block: neither side names it, so neither can try blocks until
  the draw suits it. The escrow's `JobCreated` event proves the block the job was created in.
  The seed names the job and nothing that is chosen later: the spec hash reaches the chain at
  `configure`, after the seed block is public, so it is not part of the seed.
- **Eligible:** every validator whose free stake (stake minus locked bonds) on the evaluator, read
  at the seed block, is at least the job's bond, except the client, the provider and the arbiter.
  Each address counts once, and the list is sorted by address. Stake added or withdrawn after the
  seed block changes no committee.
- **Committee:** the first `size` entries of a Fisher–Yates shuffle of the eligible list. Swap `i`
  draws `keccak256(abi.encode(seed, i)) mod (n - i)`.

Anyone with the same inputs gets the same committee. The code is
[`packages/protocol/src/committee.ts`](../packages/protocol/src/committee.ts).

## In code

```ts
import { checkCommitteeDraw, drawVerifiedCommittee, openVerifiedJob } from "arl-protocol-sdk";

// Client: the job is created first; the committee is drawn from the block that created it and
// then configured. `job` is { jobId, createdBlock }.
const { jobId, createTx } = await openVerifiedJob(clients, {
  provider,
  specUri,
  specHash,
  threshold: 2,
  committee: async (job) =>
    (await drawVerifiedCommittee(client, { bond, exclude: [me, provider], job })).committee,
});

// Provider: approve only if the committee is the draw for this job. The created block is the
// block of the client's createJob transaction; the check refuses one the job was not created in.
const ok = await checkCommitteeDraw(client, committee, {
  bond,
  exclude: [jobClient, me],
  job: { jobId, createdBlock },
});
```

`drawVerifiedCommittee` waits for the seed block (five seconds after `createJob`, at most thirty);
`checkCommitteeDraw` does not wait and throws while that block is not mined. Both read stake at
the seed block, which needs an endpoint that still serves that block's state: a provider checks
before it approves, soon after the job is opened, and an archive endpoint answers at any later
time.

The bond, the committee size, the excluded addresses and, when the draw is limited to a list of
validators (`only`), that list are the provider's own inputs to the check: a provider passes the
values it agreed to before the job was created, never a list or a value the client names after
the job exists, and compares the job's configured spec hash and bond with them before it
approves. A list chosen after the seed block is public can be tried until the draw suits its
author, so `checkCommitteeDraw` with a list the provider did not agree to proves nothing.

A client that dislikes a draw can still abandon the job and open another. Each try costs a
`createJob` and its seed is unknown until the job exists, and the provider sees every job the
client opened.

## Next

A later evaluator version can run the draw on-chain and pay committee members a share of a job
fee. That is a new contract and a new deployment.
