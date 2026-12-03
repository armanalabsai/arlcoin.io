# Contract-guard evidence, re-checked by ARL validators

A working template for the joint pilot with [Tereno](https://tereno.xyz): a contract check at a
pinned Base block, turned into an ARL verified job. The provider is paid only when staked
validators reproduce the result from the same pinned data.

## Why the evidence travels as a file

ARL validators run every job in a container with **no network** (`--network none`). A check that
reads the chain cannot call an RPC during the re-run, so the chain data it depends on is pinned in
an evidence file, and the job recomputes the answer from that file alone.

```
provider:   fetch-evidence.mjs (needs an RPC) ──► evidence.json ──► pinned as a job input
job:        check.mjs evidence.json result.json   (no network, no dependencies)
validator:  same container, same inputs ──► same result.json ──► approve
```

## Files

| File                   | What it is                                                                       |
| ---------------------- | -------------------------------------------------------------------------------- |
| `check.mjs`            | The check. Pure Node.js, no dependencies; its own keccak256                      |
| `check.test.mjs`       | Tests: hash vectors, the sample, a wrong claim, proxy slot, selector scan        |
| `fetch-evidence.mjs`   | Builds an evidence file from a Base RPC (run outside the job)                    |
| `evidence.sample.json` | A real example: the ARL token contract on Base at block 65631587                 |
| `spec.json`            | The `arl-reexec/1` job spec that runs the check on the sample                    |

## The evidence file

```json
{
  "version": "contract-guard-evidence/1",
  "chain_id": 8453,
  "block_number": 65631587,
  "block_hash": "0x…",
  "address": "0x…",
  "runtime_code": "0x…",
  "storage": { "<EIP-1967 implementation slot>": "0x…" },
  "claimed": { "code_keccak256": "0x…", "code_size": 3775, "is_eip1967_proxy": false }
}
```

`claimed` holds what the provider asserts. The check recomputes each claimed field and exits 0
only when every one of them is reproduced, so the spec's `expected_exit_code: 0` turns a wrong
claim into a rejected job.

What is recomputed today: the code's keccak256 and size, whether the EIP-1967 implementation slot
is set and to which address, and whether the dispatcher pushes the selectors of `pause()`,
`unpause()`, `paused()`, `owner()`, `upgradeTo(address)`, `upgradeToAndCall(address,bytes)` and
`mint(address,uint256)`. This is a starting set for the pilot, not Tereno's full `contract_guard`
logic: the pinned capability version replaces or extends `check.mjs` once the evidence package is
agreed.

## What a validator does and does not confirm

A validator confirms that the result follows from the pinned evidence. It does not fetch the
chain, so it does not confirm by itself that `runtime_code` is the code at `block_hash`. That link
is public and cheap to test: anyone can compare `code_keccak256` with the account's `codeHash` at
that block (`eth_getProof`) during the job's challenge window and dispute a job built on false
evidence. For the sample, the two match.

## Try it

```sh
node --test check.test.mjs
node fetch-evidence.mjs https://base-rpc.publicnode.com 0x<contract> <block> > evidence.json
node check.mjs evidence.json result.json; echo $?
```

As a verified job, from the repository root (needs Docker):

```sh
node packages/verifier/src/cli.ts hash examples/partners/tereno-contract-guard/spec.json
node packages/verifier/src/cli.ts run  examples/partners/tereno-contract-guard/spec.json
```

`run` prints the result and the deliverable a provider submits; validators that re-run the spec
arrive at the same deliverable. The spec format is described in
[docs/reexecution-spec.md](../../../docs/reexecution-spec.md).
