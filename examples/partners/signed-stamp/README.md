# A signed stamp on the work, checked by ARL validators

A working template for jobs whose deliverable carries an outside checker's stamp: the provider has
its work re-checked, the checker signs a stamp, and the job proves, offline, that the pinned key
signed exactly that stamp about exactly that work.

```
provider:   work.txt ──► outside checker ──► signed stamp (pass, fail or inconclusive)
job:        check.mjs stamp.json work.txt result.json   (no network, no dependencies)
validator:  same container, same inputs ──► same result.json ──► approve
```

## Files

| File             | What it is                                                                 |
| ---------------- | -------------------------------------------------------------------------- |
| `check.mjs`      | The check. Pure Node.js, no dependencies; Ed25519 through `node:crypto`    |
| `check.test.mjs` | Tests: a valid stamp, a changed stamp, a stamp moved to other work, a key  |

## The inputs

- **The stamp** is a JSON object with `output_sha256` (the SHA-256 of the checked work),
  `verdict`, `entry_hash` and `signature`. `entry_hash` is the SHA-256 of the stamp's canonical
  JSON (sorted keys, no whitespace, UTF-8) without `entry_hash` and `signature`; the signature is
  Ed25519 over the `entry_hash` string.
- **The work** is the checked text, byte for byte.
- **The key** is pinned in the job's spec as `STAMP_PUBKEY` (32 bytes, base64). The spec's hash is
  committed on chain, so the key is fixed before the run.

Both files are pinned in the spec as `file` inputs by their SHA-256.

## What the check does

1. Recomputes `entry_hash` from the stamp.
2. Verifies the Ed25519 signature over it with the pinned key.
3. Compares `output_sha256` with the SHA-256 of the work.
4. Requires the verdict `pass`.

It exits 0 only when all four hold, so the spec's `expected_exit_code: 0` turns a changed stamp, a
stamp about other work, another signer or a failed stamp into a rejected job.

## What a validator does and does not confirm

A validator confirms that the pinned key signed a passing stamp about this work. It does not call
the checker and does not repeat its checks.

## First pilot

ARL job 7 on Base Mainnet carried a Countersign stamp from LLPRO's countersign_stamp tool; the spec,
stamp and text are in [pilot/](pilot/). LLPRO publishes its Countersign key at
https://countersign.llpro.ai/.well-known/countersign-key.json. Write-up:
[Countersign x ARL](../../../docs/countersign-pilot.md).

## Try it

```sh
node --test check.test.mjs
STAMP_PUBKEY=<base64> node check.mjs stamp.json work.txt result.json; echo $?
```
