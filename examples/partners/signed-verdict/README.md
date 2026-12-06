# A signed review verdict, checked by ARL validators

A working template for jobs that carry an outside reviewer's verdict: before a job is funded, a
reviewer signs its verdict on the job's terms, and the job itself proves, offline, that the pinned
key signed exactly that verdict about exactly those terms.

```
client:     job terms (chain, contract, job id, commit) ──► reviewer ──► signed verdict
job:        check.mjs verdict.json terms.txt result.json   (no network, no dependencies)
validator:  same container, same inputs ──► same result.json ──► approve
```

## Files

| File             | What it is                                                                  |
| ---------------- | --------------------------------------------------------------------------- |
| `check.mjs`      | The check. Pure Node.js, no dependencies; BIP-340 and NIP-01 in ~100 lines  |
| `check.test.mjs` | Tests: BIP-340 vectors, NIP-01 escaping, a reject, a replay, a wrong key    |

## The inputs

- **The verdict** is a Nostr event (NIP-01) signed with BIP-340, either bare or inside the
  reviewer's response as `signed_event`. Its `content` is JSON with `artifact_hash` (the SHA-256
  of the reviewed text) and `verdict`.
- **The terms** are the reviewed text, byte for byte. They name the chain, the escrow contract,
  the job id and the commit under test, so a verdict cannot be moved to another job.
- **The key** is pinned in the job's spec as `VERDICT_PUBKEY`. The spec's hash is committed on
  chain, so the key is fixed before the run. A key carried in the verdict file is not trusted.

Both files are pinned in the spec as `file` inputs by their SHA-256.

## What the check does

1. The event's key is the pinned key.
2. The event id is the SHA-256 of the event's NIP-01 serialization: no whitespace, and in strings
   only line feed, double quote, backslash, carriage return, tab, backspace and form feed are
   escaped; every other character is written as itself in UTF-8.
3. The BIP-340 signature over that id is valid for that key.
4. `artifact_hash` in the signed content equals the SHA-256 of the terms.
5. The signed verdict is `approve` or `approve_with_concerns`.

It exits 0 only when all of them hold, so the spec's `expected_exit_code: 0` turns a changed
verdict, a verdict about other terms, another signer or a `reject` into a rejected job. The
verdict's value is written to `result.json` as the reviewer gave it.

## What a validator does and does not confirm

A validator confirms that the pinned key signed this verdict about these terms. It does not call
the reviewer and does not repeat the review.

## Try it

```sh
node --test check.test.mjs
VERDICT_PUBKEY=<64 hex> node check.mjs verdict.json terms.txt result.json; echo $?
```
