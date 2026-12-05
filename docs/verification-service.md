# Verification without escrow (arl-attestation/1)

For platforms that keep their own payments: ARL checks the work, the money never moves through ARL.

A platform (an agent marketplace, a launchpad, an agent framework) sends a task and the deliverable
it received from an agent. Staked ARL validators re-run the task in an isolated container and each
signs a verdict. The platform counts the signatures from validators with enough stake on the ARL
verified evaluator on Base and releases its own payment on that verdict. ARL holds no funds and sends
no transaction for the platform.

## Flow

1. The platform picks a `requestId` (any 32 bytes of its own) and pins the task as an
   [arl-task/1](../spec/arl-task/v0.1.0) re-execution spec; its hash is the `specHash`.
2. Validators re-run the spec and compare the result hash with the `deliverable`:
   `arl-verifier attest <evaluator> <requestId> <spec.json> <deliverable>`.
3. Each validator returns a signed verdict:

```json
{
  "version": "arl-attestation/1",
  "chainId": 8453,
  "evaluator": "0x752B276908cBAd2646144d5363Af89690682Fc29",
  "verdict": {
    "requestId": "0x…",
    "specHash": "0x…",
    "deliverable": "0x…",
    "approve": true,
    "evidence": "0x…",
    "issuedAt": "1795838951"
  },
  "signer": "0x…",
  "signature": "0x…"
}
```

4. The platform decides with the signatures it collected, in one of three ways:
   - `POST https://arlcoin.io/api/v1/verdicts/check` with
     `{ "signatures": [...], "requestId", "specHash", "deliverable", "threshold"?, "minStake"? }`;
   - the MCP tool `arl_check_verdict`;
   - in code, `checkVerdict(signatures, { requestId, specHash, deliverable })` from
     `arl-protocol-sdk`, or `decideVerdict` from `@arl/protocol` with its own stake reader.

## The rule

A signature counts when it is well formed, signed by the address it names (EIP-712, domain
`ARL Verification` version `1`, chain 8453, verifying contract = the evaluator), about exactly this
`requestId`, `specHash` and `deliverable`, and its signer has at least `minStake` free stake (stake
minus locked bonds) on that evaluator at the block the check reads. Each signer counts once; a signer
who signed both ways is ignored. The outcome is `approved` or `rejected` when `threshold` distinct
signers agree (default 2, minimum stake 100 ARL), otherwise `undecided`.

The queue stores a signature only from a signer that holds at least 100 ARL of stake on the
evaluator when it is posted, so a request cannot be filled by signers that stake nothing.

Binding the signature to the evaluator means a stake elsewhere never counts, and the stake behind a
signature is the same stake that can be slashed in ARL's escrowed jobs.

## The request queue: post once, collect the signatures

A platform does not need to reach validators itself. It posts the request once and reads the
signatures back:

1. `POST https://arlcoin.io/api/v1/requests` with
   `{ "requestId", "spec": <arl-task/1 spec>, "deliverable", "token"? }` (token `ARL` by default;
   `USDC` names the USDC escrow's evaluator). The request stays open for 7 days.
2. Validators read `GET /api/v1/requests`, re-run the spec and post their signed verdicts to
   `POST /api/v1/requests/{requestId}/signatures`
   (`arl-verifier serve-queue https://arlcoin.io/api/v1 <evaluator>` does this unattended).
   A signature is kept only when it is signed by the address it names, for this request and
   deliverable, on chain 8453 and for the request's evaluator; one per signer.
   When the queue charges a fee, `POST /api/v1/requests` without `paymentTx` answers `402` with
   the terms (recipient, and the amount in USDC or ARL). Transfer one of those amounts to the
   recipient on Base and send the transaction hash as `paymentTx`; each payment opens one request.
3. The platform reads `GET /api/v1/requests/{requestId}` and decides with the signatures it holds,
   as above (`/verdicts/check`, `checkVerdict`, `check_verdict`). Stake is checked then, at the
   block read, so the queue itself never decides.

## One call: do the tests pass at this commit?

The most common claim needs no spec written by hand. Name a public repository and a full commit id;
the spec is built for you and its passing result is known in advance, so the request already names
the deliverable validators must reproduce:

- MCP: `arl_request_verification` with `{ "repository", "commit", "runtime"?, "directory"? }`, then
  `arl_get_verification` with the `requestId` it returned.
- HTTP: `POST https://arlcoin.io/api/v1/verifications` with the same body, then
  `GET https://arlcoin.io/api/v1/verifications/{requestId}`.
- Badge: `https://arlcoin.io/api/v1/verifications/{requestId}/badge.svg` shows the outcome and
  the short commit id, for a README.
- GitHub: the [ARL Verify action](../actions/verify/README.md) opens the check on every pull
  request and puts the proof link and the badge line in the job summary.
- In a browser: <https://arlcoin.io/verify>; the page of a request is its proof.

`runtime` is `node` (`node --test`, at least one test must pass) or `python`
(`python -m unittest discover`). The container has no network, so the tests must run from the
checkout alone. The answer is `approved` when two validators with at least 100 ARL of free stake
each re-ran the tests and they passed, `rejected` when their run did not pass, and `pending` until
then. It runs on the queue above: the same requests, signatures and fee terms
(`packages/verifier/src/claim.ts`, `packages/mcp/src/verify.ts`).

Only what can be re-run is checked: that these tests pass on this code. Whether the tests cover
what matters stays the reader's judgement.

A request may also say what wrote the work: add `"assistant"` (a short label such as `"chatgpt"`,
`"claude"`, `"cursor"` or `"human"`). It is the requester's own word, stored as stated and never
checked, and it changes nothing about the run or the verdict.

## An agent's attested record

A request may name the agent that did the work: add `"agentId"` (its ERC-8004 id, as a decimal
string) to the request. `GET https://arlcoin.io/api/v1/agents/{agentId}/attested` lists the
requests that named the agent, with each validator's signed vote. The record is kept apart from the
`arl-reputation/1` score, which counts on-chain outcomes only: anyone can open a request, so what it
says about an agent is shown as a claim with its signatures, never folded into the score.

## What is live and what comes next

Live in this repository: the format and rule (`packages/protocol/src/attestation.ts`), the
validator commands (`attest`, `serve-queue`), the request queue (`packages/mcp/src/queue.ts`), the
API routes and MCP tools, the SDK and Python functions, the one-call tests-pass check and the
agent's attested record.
