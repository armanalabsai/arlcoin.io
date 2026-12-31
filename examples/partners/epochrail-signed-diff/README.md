# An EpochRail signed diff, checked by ARL validators

A working template for the joint pilot with [EpochRail](https://epochrail.com): one signed
point-in-time response (`/x402/v1/trials/diffs`) pinned as the input of an ARL verified job. The
provider is paid only when staked validators confirm, offline, that the pinned bytes carry
EpochRail's signature.

## Why the response travels as a file

ARL validators run every job in a container with **no network** (`--network none`). The signed
response is therefore pinned in an evidence file, byte for byte, and the job verifies it from that
file alone.

```
provider:   one paid call to EpochRail ──► evidence.json ──► pinned as a job input
job:        check.mjs evidence.json result.json   (no network, no dependencies)
validator:  same container, same inputs ──► same result.json ──► approve
```

## Files

| File             | What it is                                                               |
| ---------------- | ------------------------------------------------------------------------ |
| `check.mjs`      | The check. Pure Node.js, no dependencies; Ed25519 through `node:crypto`  |
| `check.test.mjs` | Tests: a valid response, a changed body, a re-serialized body, wrong key |
| `evidence.json`  | The pilot's input: one paid response from 2026-12-05, exactly as signed  |
| `spec.json`      | The job spec: this folder at a pinned commit, run with no network        |

## The evidence file

```json
{
  "version": "pit-signed-response-evidence/1",
  "issuer": "https://epochrail.com",
  "key_id": "pit-ed25519-2026-01",
  "pathname": "/x402/v1/trials/diffs",
  "timestamp": "<X-PIT-Timestamp, ISO 8601 UTC>",
  "signature_base64": "<X-PIT-Signature>",
  "body_base64": "<the raw response body, exactly as received>",
  "claimed": { "body_sha256": "0x…", "events": 25 }
}
```

The body is stored as base64 so that no tool re-serializes it on the way. The signed bytes are the
UTF-8 encoding of `timestamp + "\n" + pathname + "\n" + raw body`, where the pathname has no query
string and no trailing slash.

## What the check does

1. Takes the public key from the list pinned in `check.mjs`, by `key_id`. A key carried in the
   evidence file is ignored, so a provider cannot sign with a key of its own.
2. Verifies the Ed25519 signature over the signed bytes.
3. Recomputes the SHA-256 of the body and the number of `events`, and compares them with
   `claimed`.

It exits 0 only when all three hold, so the spec's `expected_exit_code: 0` turns a changed body, a
wrong timestamp or another route into a rejected job.

## What a validator does and does not confirm

A validator confirms that EpochRail signed exactly these bytes for this route at this timestamp. It
does not fetch EpochRail and does not judge the data inside the diff. The route and the timestamp are
the ones in the evidence file: the buyer pins that file, so the buyer checks that it is the route and
the day it wants before opening the job. The published key is at
<https://epochrail.com/.well-known/pit-public-key.json>; anyone can compare it with the pinned one
during the job's challenge window.

## Try it

```sh
node --test check.test.mjs
node check.mjs evidence.json result.json; echo $?
```
