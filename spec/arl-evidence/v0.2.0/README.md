# arl-evidence/2 (v0.2.0)

Status: **v0.2.0**, 14 November 2026. Phase 5 of the
[master architecture and roadmap](../../../docs/architecture/MASTER-ARCHITECTURE-ROADMAP.md).
Reference implementation: [`@arl/protocol`](../../../packages/protocol/src/evidence.ts)
(`checkEvidence`). Test vectors: [`vectors.json`](vectors.json).

One JSON file that lets anyone check, with only that file and a Base RPC, what was asked, what was
delivered, how it was judged and how the money moved.

```json
{
  "version": "arl-evidence/2",
  "settlement": { "version": "arl-evidence/1", "…": "on-chain record from arl-verifier bundle" },
  "task": { "version": "arl-task/1", "…": "…" },
  "proof": { "version": "arl-proof/1", "…": "…" },
  "policy": { "version": "arl-policy/1", "…": "…" },
  "policy_hash": "0x…"
}
```

## Checking a bundle

1. **On chain** (unchanged, existing tool): `arl-verifier verify-bundle <rpc> settlement.json
   <fromBlock>` re-reads every record of `settlement` (job, configuration, submission, votes,
   decision, finalization, escrow settlement) and exits 1 on any mismatch.
2. **Offline** (`checkEvidence`), that the four documents agree:
   - the task, proof and policy each parse under their spec; `policy_hash` matches the policy;
   - the task follows its policy (`checkTaskAgainstPolicy`) and the proof fits the task
     (`checkProofAgainstTask`);
   - the proof names this chain, escrow and job id;
   - the job's on-chain description is `arl-task:<task hash> <uri>`, its budget is the task's, and
     its `specHash`, tier, threshold and committee size are the task's;
   - the submitted deliverable is the proof's (`submittedDeliverable`);
   - the committee lists each address once;
   - votes come only from the committee, once each, and every approval names the submitted
     deliverable; a committee approval has at least the threshold of approvals, and a committee
     rejection happens only once the threshold can no longer be reached;
   - finalization and escrow settlement agree;
   - a settlement that pays the provider against a rejected decision carries the arbiter's ruling
     (`settlement.resolved`, from the evaluator's `Resolved` event) with `approved` and
     `overturned` set, and a ruling's `overturned` flag matches the decision it ruled on.

A rejecting vote is not bound to a deliverable: it may name `bytes32(0)` or the submitted
deliverable, and a checker must accept either. Only approvals are compared with the submission.

The result is the outcome (`completed`, `rejected` or `pending`), the number of approvals and
rejections, and `overturned`: whether the arbiter's ruling on a dispute overturned the committee's
decision. A settlement may also refund the client against an approval without any ruling when the
job was settled after its deadline, when the escrow can only go back to the client.

The vectors in [vectors.json](vectors.json) hold two valid bundles, `reexec-completed` (the
committee approves and the provider is paid) and `reexec-rejected` (two of three members reject,
the threshold can no longer be reached and the client is refunded), `reexec-overturned` (the
same rejection, overturned by the arbiter's ruling, and the provider paid), and invalid bundles
that a checker must refuse, among them a payout against a rejection with no ruling, a ruling whose
`overturned` flag contradicts the decision, a committee that lists one address twice and a
rejection decided while the threshold was still reachable.

Every vote is a call to the evaluator contract for one job id, by a committee member as
`msg.sender`. A checker therefore binds a decision to `(chain id, escrow, job id, specHash,
deliverable)` from chain state, not from a signed message that could be replayed on another job,
and the settlement must agree with the committee's decision unless a ruled dispute overturned it.
Distinct validator, client and provider addresses prove distinct keys, not distinct parties:
independence rests on stake, slashing and the challenge window.

## What a valid bundle shows

That a funded job was opened for exactly this task, the provider submitted exactly this proof, the
committee judged it under exactly this policy, and the escrow paid or refunded accordingly. For a
`reexec` task the approvals are re-executions of a pinned spec; for other classes they are bonded
judgments under the policy's rules. It does not prove that a non-deterministic result is
semantically correct; that is what the policy, bonds and the challenge window are for.

## Independent checker

The vectors are also pinned and re-checked outside this repository: a zero-dependency Python
checker with its own Keccak-256 and none of this repository's code reproduces all 18 vectors, in
[babyblueviper1/preaction-governance-conformance](https://github.com/babyblueviper1/preaction-governance-conformance/tree/ef53f3ae64e341f24096cfa45a9d3aa6bfd2740b/examples/arl-evidence-v020).
It covers the offline bindings and invariants of `arl-evidence/2`; it does not evaluate the on-chain
check (`arl-verifier verify-bundle`).

## Storage

Bundles are content: store them where tasks and proofs live (IPFS or HTTPS) and reference them by
SHA-256. The storage service itself is decision D-7 of the roadmap.
