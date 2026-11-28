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

Binding the signature to the evaluator means a stake elsewhere never counts, and the stake behind a
signature is the same stake that can be slashed in ARL's escrowed jobs.

## What is live and what comes next

Live in this repository: the format and rule (`packages/protocol/src/attestation.ts`), the
validator command, the API route and MCP tool, and the SDK function. Next: a request queue so a
platform can post a request once and collect the validators' signatures without running anything,
and reputation updates from these verdicts.
